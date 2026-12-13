// Stage 3 browser checks of the device test (site/js/device/gpu-score.js).
import { closeIntro } from "./helpers.mjs";

/** A page expression: one run of measureGpuScore, timed in the page. */
const measureInPage =(options = {}) => `(async () => {
  const { measureGpuScore } = await import("/js/device/gpu-score.js");
  const started = performance.now();
  const score = await measureGpuScore(${JSON.stringify(options)});
  return { score, seconds: (performance.now() - started) / 1000 };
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
];
