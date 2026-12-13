import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A page with only the elements that createIntro reads and writes. Node has no WebGPU, so the device test fails here.
const els = new Map();
globalThis.document = { getElementById: (id) => { if (!els.has(id)) els.set(id, { hidden: true, disabled: false, textContent: "" }); return els.get(id); } };
const { createIntro } = await import("../site/js/ui/intro.js");
const { loadDeviceResult } = await import("../site/js/device/device-result.js");
const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));

function intro(storage) {
  const device = { key: "k1", score: null, measured: () => ({}) };
  return { device, ...createIntro({ catalogue, deviceClass: "computer", device, storage, jobRuns: () => false, runExclusive: (fn) => fn() }) };
}

test("a failed device test is stored for its key: the introduction does not come back, Test again still runs", async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const log = console.error;
  console.error = () => {};
  try {
    await intro(storage).start();
    assert.equal(document.getElementById("intro").hidden, false);
    assert.deepEqual({ ...loadDeviceResult(storage, "k1"), at: 0 }, { score: null, at: 0 });

    document.getElementById("intro").hidden = true;
    const again = intro(storage);
    await again.start();
    assert.equal(document.getElementById("intro").hidden, true, "the introduction came back");
    assert.equal(again.device.score, null);
    assert.match(document.getElementById("device").textContent, /speed unknown/);

    document.getElementById("device-note").textContent = "";
    await document.getElementById("device-again").onclick();
    await new Promise((r) => setTimeout(r, 10));
    assert.match(document.getElementById("device-note").textContent, /did not work/, "Test again did not run the test");
  } finally {
    console.error = log;
  }
});
