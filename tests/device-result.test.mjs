import test from "node:test";
import assert from "node:assert/strict";
import * as deviceResult from "../site/js/device/device-result.js";

const { browserVersion, deviceKey, loadDeviceResult, saveDeviceResult } = deviceResult;

/** A localStorage stand-in. */
const memoryStorage = () => {
  const items = new Map();
  return {
    items,
    getItem: (name) => (items.has(name) ? items.get(name) : null),
    setItem: (name, value) => { items.set(name, String(value)); },
  };
};

const MAC = { vendor: "apple", architecture: "metal-3", device: "", description: "" };
const AT = "2026-12-13T10:00:00.000Z";

test("the key changes with the browser and the GPU", () => {
  const key = deviceKey({ adapterInfo: MAC, browserVersion: "158" });
  assert.equal(key, "apple|metal-3|||158");
  assert.notEqual(deviceKey({ adapterInfo: { ...MAC, architecture: "metal-4" }, browserVersion: "158" }), key);
  assert.notEqual(deviceKey({ adapterInfo: MAC, browserVersion: "159" }), key);
});

test("a stored result comes back for the same key", () => {
  const storage = memoryStorage();
  saveDeviceResult(storage, { key: "k1", score: 812.4, at: AT });
  assert.ok(storage.items.has("wasmvoice.device"));
  assert.deepEqual(loadDeviceResult(storage, "k1"), { score: 812.4, at: AT });
});

test("a result for another key is null", () => {
  const storage = memoryStorage();
  saveDeviceResult(storage, { key: "k1", score: 812.4, at: AT });
  assert.equal(loadDeviceResult(storage, "k2"), null);
});

test("nothing stored is null", () => assert.equal(loadDeviceResult(memoryStorage(), "k1"), null));

test("a damaged value is null", () => {
  const storage = memoryStorage();
  storage.setItem("wasmvoice.device", "{");
  assert.equal(loadDeviceResult(storage, "k1"), null);
});

test("storage that throws", () => {
  const storage = {
    getItem() { throw new DOMException("denied", "SecurityError"); },
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  };
  assert.equal(loadDeviceResult(storage, "k1"), null);
  assert.doesNotThrow(() => saveDeviceResult(storage, { key: "k1", score: 1, at: AT }));
});

test("browserVersion reads fullVersionList, then the user agent, then gives unknown", async () => {
  const fullVersionList = [
    { brand: "Not.A/Brand", version: "24.0.0.0" },
    { brand: "Chromium", version: "158.0.8127.109" },
    { brand: "Google Chrome", version: "158.0.8127.109" },
  ];
  const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36";
  const withData = { userAgent: ua, userAgentData: { getHighEntropyValues: async () => ({ fullVersionList }) } };
  assert.equal(await browserVersion(withData), "158");
  assert.equal(await browserVersion({ userAgent: ua }), "158");
  const refused = { userAgent: ua, userAgentData: { getHighEntropyValues: async () => { throw new Error("no"); } } };
  assert.equal(await browserVersion(refused), "158");
  const otherBrands = { userAgent: ua, userAgentData: { getHighEntropyValues: async () => ({ fullVersionList: [fullVersionList[0]] }) } };
  assert.equal(await browserVersion(otherBrands), "158");
  assert.equal(await browserVersion({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15.6; rv:150.0) Gecko/20100101 Firefox/150.0" }), "unknown");
});

test("a stored score that is not a number above zero is no result; a failed test (null) is one", () => {
  const stored = (score) => {
    const storage = memoryStorage();
    storage.setItem("wasmvoice.device", JSON.stringify({ key: "k1", score, at: AT }));
    return loadDeviceResult(storage, "k1");
  };
  for (const score of ["812.4", -3, 0, true, { n: 1 }]) assert.equal(stored(score), null, JSON.stringify(score));
  assert.deepEqual(stored(null), { score: null, at: AT });
});

test("the device key of a browser that gives no adapter is unknown, and says why in the console", async () => {
  const warned = [];
  const key = await deviceResult.currentDeviceKey?.({ gpu: { requestAdapter: async () => null }, warn: (m) => warned.push(m) });
  assert.equal(key, "unknown");
  assert.equal(warned.length, 1);
  const mac = { requestAdapter: async () => ({ info: MAC }) };
  assert.equal(await deviceResult.currentDeviceKey?.({ gpu: mac, nav: { userAgent: "Chrome/158.0.1.2" }, warn: (m) => warned.push(m) }), "apple|metal-3|||158");
  assert.equal(warned.length, 1);
});
