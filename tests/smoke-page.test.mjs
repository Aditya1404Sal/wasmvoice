import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { checkPage } from "../deploy/smoke-page.mjs";

/**
 * A stand-in for the opened page. Like start(), it decides only after a moment (here: after the first poll of a
 * waitFor): it shows #app and the device line, or it replaces the body with the cannot-run page. `pdf`: whether
 * import("/vendor/pdfjs/pdf.mjs") loads pdf.js (vm has no module loader, so import() is answered here).
 */
function fakePage({ supported, pdf = true }) {
  let decided = false;
  const app = { hidden: true }, device = { textContent: "" };
  const document = {
    getElementById: (id) => (id === "app" ? (decided && !supported ? null : app) : id === "device" ? device : null),
    querySelector: (selector) => (selector === "main.unsupported" && decided && !supported ? {} : null),
    featurePolicy: { allowsFeature: () => false },
  };
  const navigator = { mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" })) } };
  const fakeImport = (url) => (pdf && url === "/vendor/pdfjs/pdf.mjs"
    ? Promise.resolve({ getDocument() {} })
    : Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${url}`)));
  const context = vm.createContext({ document, navigator, crossOriginIsolated: true, fakeImport });
  const decide = () => {
    decided = true;
    if (supported) { app.hidden = false; device.textContent = "This computer: fast"; }
  };
  return {
    eval: async (expression) => vm.runInContext(expression.replaceAll("import(", "fakeImport("), context),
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
  for (const what of ["the cannot-run message is hidden", "the page started", "the device test shows a result (This computer: fast)",
    "pdf.js loads as a module (loaded)"])
    assert.ok(lines.includes(`ok   ${what}`), what);
});

test("a page that cannot load pdf.js fails the smoke", async () => {
  const lines = await linesFor(fakePage({ supported: true, pdf: false }));
  assert.ok(lines.includes("FAIL pdf.js loads as a module (Failed to fetch dynamically imported module: /vendor/pdfjs/pdf.mjs)"), lines.join("\n"));
});
