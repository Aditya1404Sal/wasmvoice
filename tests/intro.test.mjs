import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A page with only the elements that createIntro reads and writes. Node has no WebGPU, so the device test fails here.
const els = new Map();
const element = () => ({
  hidden: true, disabled: false, textContent: "", open: false,
  showModal() { this.open = true; },
  close() { this.open = false; },
  focus() {},
});
globalThis.document = { getElementById: (id) => { if (!els.has(id)) els.set(id, element()); return els.get(id); } };
const { createIntro } = await import("../site/js/ui/intro.js");
const { loadDeviceResult } = await import("../site/js/device/device-result.js");
const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const WAITS = "The test waits for work in another tab. You can start now.";

function intro(storage, { lockHeld = async () => false, runExclusive = (fn) => fn() } = {}) {
  const device = { key: "k1", score: null, measured: () => ({}) };
  return { device, ...createIntro({ catalogue, deviceClass: "computer", device, storage, jobRuns: () => false, runExclusive, lockHeld }) };
}

const memoryStorage = () => {
  const store = new Map();
  return { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
};

/** An engine lock that another tab holds until `grant()`; `during` is the intro as the test begins. */
function heldLock() {
  const lock = { grant: () => {}, during: null };
  const granted = new Promise((resolve) => { lock.grant = resolve; });
  lock.runExclusive = async (fn) => {
    await granted;
    const run = fn();
    lock.during = { disabled: document.getElementById("intro-start").disabled, status: document.getElementById("intro-status").textContent };
    return run;
  };
  return lock;
}

const tick = () => new Promise((r) => setTimeout(r, 10));

test("a failed device test is stored for its key: the introduction does not come back, Test again still runs", async () => {
  els.clear();
  const storage = memoryStorage();
  const log = console.error;
  console.error = () => {};
  try {
    await intro(storage).start();
    assert.equal(document.getElementById("intro").open, true);
    assert.deepEqual({ ...loadDeviceResult(storage, "k1"), at: 0 }, { score: null, at: 0 });

    document.getElementById("intro").close();
    const again = intro(storage);
    await again.start();
    assert.equal(document.getElementById("intro").open, false, "the introduction came back");
    assert.equal(again.device.score, null);
    assert.match(document.getElementById("device").textContent, /speed unknown/);

    document.getElementById("device-note").textContent = "";
    await document.getElementById("device-again").onclick();
    await tick();
    assert.match(document.getElementById("device-note").textContent, /did not work/, "Test again did not run the test");
  } finally {
    console.error = log;
  }
});

test("while another tab's job holds the engine, Start is on and the intro says the test waits", async () => {
  els.clear();
  const lock = heldLock();
  const log = console.error;
  console.error = () => {};
  try {
    const ended = intro(memoryStorage(), { lockHeld: async () => true, runExclusive: lock.runExclusive }).start();
    await tick();
    assert.equal(document.getElementById("intro").open, true);
    assert.equal(document.getElementById("intro-start").disabled, false, "Start is off while the test waits for the engine");
    assert.equal(document.getElementById("intro-status").textContent, WAITS);
    // The engine is free: Start is off while the test runs, and on again after it.
    lock.grant();
    await ended;
    assert.deepEqual(lock.during, { disabled: true, status: "Testing this computer…" });
    assert.equal(document.getElementById("intro-start").disabled, false);
    assert.match(document.getElementById("intro-status").textContent, /did not work/);
  } finally {
    console.error = log;
  }
});

test("Start while the test waits closes the intro; the test runs when the engine is free", async () => {
  els.clear();
  const lock = heldLock();
  const log = console.error;
  console.error = () => {};
  try {
    const ended = intro(memoryStorage(), { lockHeld: async () => true, runExclusive: lock.runExclusive }).start();
    await tick();
    document.getElementById("intro-start").onclick();
    assert.equal(document.getElementById("intro").open, false);
    lock.grant();
    await ended;
    assert.equal(document.getElementById("intro").open, false, "the intro opened again");
    assert.match(document.getElementById("device-note").textContent, /did not work/);
  } finally {
    console.error = log;
  }
});

test("the introduction says that wasmvoice turns speech into text too", () => {
  const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
  assert.ok(html.includes("<p>wasmvoice turns text and books into speech, and speech into text, and it does the work inside this browser.</p>"));
});
