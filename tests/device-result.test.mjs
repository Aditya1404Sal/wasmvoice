import test from "node:test";
import assert from "node:assert/strict";
import { browserVersion, deviceKey, loadDeviceResult, saveDeviceResult } from "../site/js/device/device-result.js";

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
  const key = deviceKey({ adapterInfo: MAC, browserVersion: "158.0.8127.109" });
  assert.equal(key, "apple|metal-3|||158.0.8127.109");
  assert.notEqual(deviceKey({ adapterInfo: { ...MAC, architecture: "metal-4" }, browserVersion: "158.0.8127.109" }), key);
  assert.notEqual(deviceKey({ adapterInfo: MAC, browserVersion: "159.0.8200.12" }), key);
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
  assert.equal(await browserVersion(withData), "158.0.8127.109");
  assert.equal(await browserVersion({ userAgent: ua }), "158.0.0.0");
  const refused = { userAgent: ua, userAgentData: { getHighEntropyValues: async () => { throw new Error("no"); } } };
  assert.equal(await browserVersion(refused), "158.0.0.0");
  const otherBrands = { userAgent: ua, userAgentData: { getHighEntropyValues: async () => ({ fullVersionList: [fullVersionList[0]] }) } };
  assert.equal(await browserVersion(otherBrands), "158.0.0.0");
  assert.equal(await browserVersion({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15.6; rv:150.0) Gecko/20100101 Firefox/150.0" }), "unknown");
});
