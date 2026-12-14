import { test } from "node:test";
import assert from "node:assert/strict";
import { createWakeLock, WAKE_KEY } from "../site/js/device/wake-lock.js";

function setup({ visible = true, stored = null, reject = false } = {}) {
  const sentinels = [];
  const nav = {
    wakeLock: {
      async request(type) {
        assert.equal(type, "screen");
        if (reject) throw new Error("refused");
        const s = new EventTarget();
        s.released = false;
        s.addEventListener("release", () => { s.released = true; });
        s.release = async () => { s.released = true; s.dispatchEvent(new Event("release")); };
        sentinels.push(s);
        return s;
      },
    },
  };
  const listeners = [];
  const doc = { visibilityState: visible ? "visible" : "hidden", addEventListener: (_, fn) => listeners.push(fn) };
  const data = new Map(stored === null ? [] : [[WAKE_KEY, stored]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data };
  const show = async (v) => { doc.visibilityState = v ? "visible" : "hidden"; for (const fn of listeners) await fn(); };
  return { nav, doc, storage, sentinels, show };
}
const live = (s) => s.sentinels.filter((x) => !x.released).length;

test("off by default: no request while converting", async () => {
  const s = setup();
  const lock = createWakeLock(s);
  assert.equal(lock.enabled(), false);
  await lock.setConverting(true);
  assert.equal(s.sentinels.length, 0);
});

test("holds while converting and visible", async () => {
  const s = setup({ stored: "1" });
  const lock = createWakeLock(s);
  assert.equal(lock.enabled(), true);
  await lock.setConverting(true);
  await lock.setConverting(true);
  assert.equal(s.sentinels.length, 1);
  assert.equal(live(s), 1);
});

test("releases when converting ends or the switch goes off", async () => {
  const s = setup({ stored: "1" });
  const lock = createWakeLock(s);
  await lock.setConverting(true);
  await lock.setConverting(false);
  assert.equal(live(s), 0);
  await lock.setConverting(true);
  assert.equal(live(s), 1);
  await lock.setEnabled(false);
  assert.equal(live(s), 0);
  assert.equal(s.storage.data.get(WAKE_KEY), "0");
});

test("asks again when the tab is visible again", async () => {
  const s = setup({ stored: "1" });
  const lock = createWakeLock(s);
  await lock.setConverting(true);
  s.sentinels[0].dispatchEvent(new Event("release"));
  await s.show(false);
  await s.show(true);
  assert.equal(s.sentinels.length, 2);
  assert.equal(live(s), 1);
});

test("no request while hidden", async () => {
  const s = setup({ stored: "1", visible: false });
  const lock = createWakeLock(s);
  await lock.setConverting(true);
  assert.equal(s.sentinels.length, 0);
  await s.show(true);
  assert.equal(s.sentinels.length, 1);
});

test("the setting survives: on writes 1", async () => {
  const s = setup();
  const lock = createWakeLock(s);
  await lock.setEnabled(true);
  assert.equal(s.storage.data.get(WAKE_KEY), "1");
  assert.equal(createWakeLock(s).enabled(), true);
});

test("switching on while converting takes the lock at once", async () => {
  const s = setup();
  const lock = createWakeLock(s);
  await lock.setConverting(true);
  await lock.setEnabled(true);
  assert.equal(live(s), 1);
});

test("a storage error keeps the setting for this visit", async () => {
  const s = setup();
  s.storage.setItem = () => { throw new Error("full"); };
  const lock = createWakeLock(s);
  await lock.setEnabled(true);
  assert.equal(lock.enabled(), true);
});

test("a refused request is swallowed with one warning", async () => {
  const s = setup({ stored: "1", reject: true });
  const warns = [];
  const orig = console.warn;
  console.warn = (...a) => warns.push(a);
  try {
    const lock = createWakeLock(s);
    await lock.setConverting(true);
    await lock.setConverting(true);
  } finally {
    console.warn = orig;
  }
  assert.equal(warns.length, 1);
});

test("unsupported: no wakeLock, calls do nothing", async () => {
  const s = setup({ stored: "1" });
  const lock = createWakeLock({ ...s, nav: {} });
  assert.equal(lock.supported, false);
  await lock.setConverting(true);
  await lock.setEnabled(true);
  assert.equal(s.sentinels.length, 0);
});
