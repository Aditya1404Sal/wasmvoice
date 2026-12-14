import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateSpeed, speedOf, createSpeedStore, conversionSeconds } from "../site/js/device/speeds.js";
import { REFERENCE_SCORE } from "../site/js/device/reference.js";

const entry = { id: "m", referenceSpeed: 32 };
const memory = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};

test("estimate scales the reference speed by the score", () => {
  assert.equal(estimateSpeed(entry, REFERENCE_SCORE), 32);
  assert.equal(estimateSpeed(entry, REFERENCE_SCORE / 10), 3.2);
});

test("a very weak device still gets a speed above zero, so the runs can be planned", () => {
  assert.equal(estimateSpeed({ id: "slow", referenceSpeed: 1.6 }, 20), 0.1);
});

test("speedOf: measured, then estimate, then unknown", () => {
  assert.deepEqual(speedOf(entry, { score: REFERENCE_SCORE, measured: { m: 25 } }), { speed: 25, kind: "measured" });
  assert.deepEqual(speedOf(entry, { score: REFERENCE_SCORE / 2 }), { speed: 16, kind: "estimate" });
  assert.deepEqual(speedOf(entry, {}), { speed: 32, kind: "unknown" });
  assert.deepEqual(speedOf(entry), { speed: 32, kind: "unknown" });
});

test("conversionSeconds uses 16 characters for each second of audio", () => {
  assert.equal(conversionSeconds({ textLength: 1600, speed: 10 }), 10);
});

test("record ignores 9 seconds of audio", () => {
  const storage = memory();
  const store = createSpeedStore(storage, "k");
  store.record("m", { audioSeconds: 9, workSeconds: 1 });
  assert.deepEqual(store.get(), {});
  assert.equal(storage.data["wasmvoice.speeds"], undefined);
});

test("record stores audio / work and reads back under the same key only", () => {
  const storage = memory();
  createSpeedStore(storage, "k").record("m", { audioSeconds: 30, workSeconds: 1.5 });
  const stored = JSON.parse(storage.data["wasmvoice.speeds"]);
  assert.equal(stored.key, "k");
  assert.equal(stored.models.m.speed, 20);
  assert.ok(stored.models.m.at);
  assert.deepEqual(createSpeedStore(storage, "k").get(), { m: 20 });
  assert.deepEqual(createSpeedStore(storage, "other").get(), {});
});

test("a damaged value reads empty", () => {
  assert.deepEqual(createSpeedStore(memory({ "wasmvoice.speeds": "{nope" }), "k").get(), {});
  assert.deepEqual(createSpeedStore(memory({ "wasmvoice.speeds": '{"key":"k","models":5}' }), "k").get(), {});
});

test("a storage that throws never throws to the caller", () => {
  const storage = { getItem() { throw new Error("no"); }, setItem() { throw new Error("full"); } };
  const store = createSpeedStore(storage, "k");
  store.record("m", { audioSeconds: 30, workSeconds: 1.5 });
  assert.deepEqual(store.get(), { m: 20 });
});
