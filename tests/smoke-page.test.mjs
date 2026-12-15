import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { checkPage } from "../deploy/smoke-page.mjs";

/**
 * A stand-in for the opened page. Like start(), it decides only after a moment (here: after the first poll of a
 * waitFor): it shows #app and the device line, or it replaces the body with the cannot-run page.
 */
function fakePage({ supported }) {
  let decided = false;
  const app = { hidden: true }, device = { textContent: "" };
  const document = {
    getElementById: (id) => (id === "app" ? (decided && !supported ? null : app) : id === "device" ? device : null),
    querySelector: (selector) => (selector === "main.unsupported" && decided && !supported ? {} : null),
    featurePolicy: { allowsFeature: () => false },
  };
  const navigator = { mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" })) } };
  const context = vm.createContext({ document, navigator, crossOriginIsolated: true });
  const decide = () => {
    decided = true;
    if (supported) { app.hidden = false; device.textContent = "This computer: fast"; }
  };
  return {
    eval: async (expression) => vm.runInContext(expression, context),
    async waitFor(expression, { what = expression } = {}) {
      for (let poll = 0; poll < 3; poll++) {
        const value = await vm.runInContext(expression, context);
        if (value) return value;
        decide();
      }
      throw new Error(`timed out waiting for ${what}`);
    },
  };
}

async function linesFor(page) {
  const lines = [];
  const report = (ok, what) => lines.push(`${ok ? "ok  " : "FAIL"} ${what}`);
  await checkPage(page, report).catch((e) => report(false, e.message));
  return lines;
}

test("on a page that cannot run, the cannot-run check fails once the page has decided", async () => {
  const lines = await linesFor(fakePage({ supported: false }));
  assert.ok(lines.includes("FAIL the cannot-run message is hidden"), lines.join("\n"));
  assert.ok(!lines.includes("ok   the cannot-run message is hidden"), lines.join("\n"));
});

test("on a page that runs, every check passes", async () => {
  const lines = await linesFor(fakePage({ supported: true }));
  assert.ok(!lines.some((l) => l.startsWith("FAIL")), lines.join("\n"));
  for (const what of ["the cannot-run message is hidden", "the page started", "the device test shows a result (This computer: fast)"])
    assert.ok(lines.includes(`ok   ${what}`), what);
});
