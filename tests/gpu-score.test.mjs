import test from "node:test";
import assert from "node:assert/strict";
import { measureGpuScore } from "../site/js/device/gpu-score.js";

/** A GPU whose device comes only when `give()` is called; counts the destroyed devices. */
function lateGpu() {
  const gpu = { destroyed: 0, asked: false, give: null };
  const device = { lost: new Promise(() => {}), addEventListener() {}, destroy() { gpu.destroyed++; } };
  const adapter = {
    requestDevice: () => new Promise((resolve) => {
      gpu.asked = true;
      gpu.give = () => resolve(device);
    }),
  };
  gpu.requestAdapter = async () => adapter;
  return gpu;
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

async function withGpu(gpu, fn) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { gpu }, configurable: true });
  try {
    await fn();
  } finally {
    Object.defineProperty(globalThis, "navigator", before);
  }
}

test("a device that comes after a stop is destroyed", async () => {
  const gpu = lateGpu();
  await withGpu(gpu, async () => {
    const stop = new AbortController();
    const run = measureGpuScore({ signal: stop.signal });
    while (!gpu.asked) await turn();
    stop.abort(new Error("stopped"));
    await assert.rejects(run, /stopped/);
    gpu.give();
    await turn();
    assert.equal(gpu.destroyed, 1);
  });
});

test("a device that comes after the time cap is destroyed", async () => {
  const gpu = lateGpu();
  await withGpu(gpu, async () => {
    await assert.rejects(measureGpuScore({ capSeconds: 0.01 }), { name: "DeviceTestError" });
    gpu.give();
    await turn();
    assert.equal(gpu.destroyed, 1);
  });
});
