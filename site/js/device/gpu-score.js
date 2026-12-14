// The device test: 512 x 512 matrix multiplies on the GPU for about two seconds. The score is in GFLOP/s.
// It downloads nothing and runs no engine.

const N = 512;
const TILE = 16;
const FLOP_PER_MULTIPLY = 2 * N ** 3;
/** The GPU time one batch aims at: well under 100 ms, so the time cap and a stop wait little. */
const BATCH_MS = 25;
const MAX_BATCH = 1024;

// Tiled: each 16 x 16 workgroup copies a tile of a and of b into shared memory, then multiplies from there.
const SHADER = /* wgsl */ `
const N = ${N}u;
const TILE = ${TILE}u;

@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<storage, read_write> c: array<f32>;

var<workgroup> tileA: array<f32, ${TILE * TILE}>;
var<workgroup> tileB: array<f32, ${TILE * TILE}>;

@compute @workgroup_size(${TILE}, ${TILE})
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  let cell = lid.y * TILE + lid.x;
  var sum = 0.0;
  for (var t = 0u; t < N; t += TILE) {
    tileA[cell] = a[gid.y * N + t + lid.x];
    tileB[cell] = b[(t + lid.y) * N + gid.x];
    workgroupBarrier();
    for (var k = 0u; k < TILE; k++) {
      sum += tileA[lid.y * TILE + k] * tileB[k * TILE + lid.x];
    }
    workgroupBarrier();
  }
  c[gid.y * N + gid.x] = sum;
}
`;

export class DeviceTestError extends Error {
  /** @param {"lost" | "gpu"} code */
  constructor(code, message, options) {
    super(message, options);
    this.name = "DeviceTestError";
    this.code = code;
  }
}

const CAP = Symbol("cap");

/**
 * Browser only. Submits batches of multiplies, two in flight so the GPU never waits for the page, until `seconds`
 * have passed. At `capSeconds` after the call it stops at once: the batch in flight is not counted, and
 * `device.destroy()` drops the GPU work that is left. A stop through `signal` rejects with the signal's reason.
 * @param {{ seconds?: number, capSeconds?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<number>} GFLOP/s, rounded to 0.1
 */
export async function measureGpuScore({ seconds = 2, capSeconds = 10, signal } = {}) {
  signal?.throwIfAborted();
  const capAt = performance.now() + capSeconds * 1000;
  let timer;
  const capped = new Promise((resolve) => { timer = setTimeout(() => resolve(CAP), capSeconds * 1000); });
  /** @type {Error | null} */
  let failure = null;
  let rejectFailed;
  const failed = new Promise((_, reject) => { rejectFailed = reject; });
  failed.catch(() => {});
  const fail = (error) => { failure ??= error; rejectFailed(failure); };
  const onAbort = () => fail(signal.reason);
  signal?.addEventListener("abort", onAbort);
  // Every wait ends early at a failure (lost device, GPU error, stop) or at the time cap.
  const wait = (promise) => Promise.race([promise, failed, capped]);
  const check = () => { if (failure) throw failure; };
  const step = async (promise) => {
    const value = await wait(promise);
    if (value === CAP) throw new DeviceTestError("gpu", `The GPU test did not start within ${capSeconds} s.`);
    return value;
  };

  /** @type {GPUDevice | null} */
  let device = null;
  let ended = false;
  try {
    if (!navigator.gpu) throw new DeviceTestError("gpu", "This browser has no WebGPU.");
    const adapter = await step(navigator.gpu.requestAdapter());
    if (!adapter) throw new DeviceTestError("gpu", "This browser gives no WebGPU adapter.");
    const requested = adapter.requestDevice();
    // A device that comes after a stop or the time cap ended the test is destroyed when it comes.
    requested.then((late) => { if (ended) late.destroy(); }, () => {});
    device = await step(requested);
    device.lost.then((info) => {
      if (info.reason !== "destroyed") fail(new DeviceTestError("lost", `The GPU device was lost: ${info.message}`));
    });
    device.addEventListener("uncapturederror", (event) => fail(new DeviceTestError("gpu", `GPU error: ${event.error.message}`)));

    const bytes = N * N * 4;
    const input = (seed) => {
      const buffer = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
      const values = new Float32Array(buffer.getMappedRange());
      for (let i = 0; i < values.length; i++) values[i] = ((i * seed) % 17) / 17;
      buffer.unmap();
      return buffer;
    };
    const output = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE });
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = await step(device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "main" } }));
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [input(3), input(5), output].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    /** Submits `multiplies` dispatches in one command buffer; resolves when the GPU has done them. */
    const submit = (multiplies) => {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      for (let i = 0; i < multiplies; i++) pass.dispatchWorkgroups(N / TILE, N / TILE);
      pass.end();
      device.queue.submit([encoder.finish()]);
      return device.queue.onSubmittedWorkDone();
    };

    // Warm-up: one untimed multiply. Its time (first use, so too long) sizes the first batches.
    const warmStart = performance.now();
    await step(submit(1));
    check();
    let msPerMultiply = performance.now() - warmStart;

    const start = performance.now();
    const endAt = Math.min(start + seconds * 1000, capAt);
    let last = start;
    let multiplies = 0;
    let size = MAX_BATCH;
    /** @type {{ multiplies: number, done: Promise<void> }[]} */
    const inFlight = [];
    const submitNext = () => {
      // At most double the last batch: a rate measured too high must not make a batch too long.
      size = Math.max(1, Math.min(MAX_BATCH, 2 * size, Math.floor(BATCH_MS / msPerMultiply)));
      inFlight.push({ multiplies: size, done: submit(size) });
    };
    submitNext();
    submitNext();
    while (inFlight.length) {
      const batch = inFlight.shift();
      if ((await wait(batch.done)) === CAP) break;
      check();
      last = performance.now();
      multiplies += batch.multiplies;
      msPerMultiply = (last - start) / multiplies;
      if (last < endAt) submitNext();
    }
    check();
    if (multiplies === 0) throw new DeviceTestError("gpu", `The GPU did not finish one batch within ${capSeconds} s.`);
    return Math.round((FLOP_PER_MULTIPLY * multiplies) / ((last - start) / 1000) / 1e8) / 10;
  } catch (e) {
    if (e instanceof DeviceTestError || (signal?.aborted && e === signal.reason)) throw e;
    throw new DeviceTestError("gpu", `The GPU test failed: ${e?.message ?? e}`, { cause: e });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    ended = true;
    device?.destroy();
  }
}
