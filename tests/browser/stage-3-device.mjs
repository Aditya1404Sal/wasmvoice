// Stage 3 browser checks of the device test (site/js/device/gpu-score.js).
import { closeIntro } from "./helpers.mjs";

/** A page expression: one run of measureGpuScore, timed in the page. */
const measureInPage =(options = {}) => `(async () => {
  const { measureGpuScore } = await import("/js/device/gpu-score.js");
  const started = performance.now();
  const score = await measureGpuScore(${JSON.stringify(options)});
  return { score, seconds: (performance.now() - started) / 1000 };
})()`;

/**
 * A page expression: one run of measureGpuScore on a real device whose loss and errors the check sends, through
 * `window.__gpu` = { lose(message), error(message), abort(reason) }. Gives the error's name, code and message.
 */
const failingRun = (send) => `(async () => {
  const { measureGpuScore } = await import("/js/device/gpu-score.js");
  const gpu = navigator.gpu;
  const realRequest = gpu.requestAdapter.bind(gpu);
  const stop = new AbortController();
  let deviceMade;
  const made = new Promise((resolve) => { deviceMade = resolve; });
  gpu.requestAdapter = async (...args) => {
    const adapter = await realRequest(...args);
    return {
      async requestDevice(...options) {
        const device = await adapter.requestDevice(...options);
        let lose;
        const lost = new Promise((resolve) => { lose = resolve; });
        const errors = [];
        deviceMade({
          lose: (message) => lose({ reason: "unknown", message }),
          error: (message) => errors.forEach((listen) => listen({ error: { message } })),
          abort: (reason) => stop.abort(reason),
        });
        return new Proxy(device, {
          get(target, key) {
            if (key === "lost") return lost;
            if (key === "addEventListener") return (type, listen) => { if (type === "uncapturederror") errors.push(listen); };
            const value = Reflect.get(target, key);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      },
    };
  };
  const started = performance.now();
  try {
    const running = measureGpuScore({ seconds: 30, capSeconds: 20, signal: stop.signal });
    const control = await made;
    // The check's event comes once the batches run.
    await new Promise((resolve) => setTimeout(resolve, 500));
    control.${send};
    await running;
    return { ended: "with a score" };
  } catch (e) {
    return { name: e.name, code: e.code, message: e.message, seconds: (performance.now() - started) / 1000 };
  } finally {
    delete gpu.requestAdapter;
  }
})()`;

export const deviceChecks = [
  {
    name: "the device test gives a score",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      const first = await page.eval(measureInPage());
      const second = await page.eval(measureInPage());
      log(`first ${first.score} GFLOP/s in ${first.seconds.toFixed(2)} s, second ${second.score} GFLOP/s in ${second.seconds.toFixed(2)} s`);
      assert.equal(typeof first.score, "number");
      assert.ok(first.score > 0, `score ${first.score}`);
      assert.ok(first.seconds >= 1.5 && first.seconds <= 4, `the test took ${first.seconds} s`);
      assert.ok(Math.abs(second.score - first.score) <= 0.3 * first.score, `${second.score} is not within 30 % of ${first.score}`);
    },
  },
  {
    name: "the time cap holds",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      const run = await page.eval(measureInPage({ seconds: 30, capSeconds: 3 }));
      log(`${run.score} GFLOP/s in ${run.seconds.toFixed(2)} s`);
      assert.ok(run.score > 0, `score ${run.score}`);
      assert.ok(run.seconds < 5, `the test took ${run.seconds} s`);
    },
  },
  {
    name: "a lost GPU device, a GPU error and a stop end the device test at once",
    timeout: 60_000,
    async run({ page, assert, log }) {
      const lost = await page.eval(failingRun(`lose("the driver was reset")`));
      const error = await page.eval(failingRun(`error("out of memory")`));
      const stopped = await page.eval(failingRun(`abort(new DOMException("Stopped", "AbortError"))`));
      log(JSON.stringify({ lost, error, stopped }));
      assert.deepEqual([lost.name, lost.code, lost.message], ["DeviceTestError", "lost", "The GPU device was lost: the driver was reset"]);
      assert.deepEqual([error.name, error.code, error.message], ["DeviceTestError", "gpu", "GPU error: out of memory"]);
      assert.deepEqual([stopped.name, stopped.message], ["AbortError", "Stopped"]);
      // Each ends within a batch of the event (sent at 0.5 s), long before the 30 s of the test.
      for (const run of [lost, error, stopped]) assert.ok(run.seconds < 2, `${run.message} after ${run.seconds} s`);
      // The real requestAdapter is back: a plain test gives a score again.
      assert.ok((await page.eval(measureInPage())).score > 0);
    },
  },
];
