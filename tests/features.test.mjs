import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFeatures, deviceClass } from "../site/js/features.js";

test("all features present is ok", () =>
  assert.deepEqual(checkFeatures({ webgpu: true, "shader-f16": true, jspi: true, isolation: true, aac: true, opfs: true }), { ok: true, missing: [] }));
test("missing features are listed in the fixed order", () =>
  assert.deepEqual(checkFeatures({ webgpu: true, "shader-f16": false, jspi: true, isolation: true, aac: false, opfs: true }),
    { ok: false, missing: ["shader-f16", "aac"] }));
test("an absent key counts as missing", () => assert.equal(checkFeatures({}).missing.length, 6));
test("the device class follows the mobile hint, then the user agent", () => {
  assert.equal(deviceClass({ userAgentData: { mobile: true }, userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }), "phone");
  assert.equal(deviceClass({ userAgentData: { mobile: false }, userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)" }), "phone");
  assert.equal(deviceClass({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148" }), "phone");
  assert.equal(deviceClass({ userAgentData: { mobile: false }, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" }), "computer");
});
