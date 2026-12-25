// Stage 7: a cross-origin-isolated page reaches the local helper (CORS and the preflight), and what Chrome's local
// network access asks for. It needs WASMVOICE_HELPER=1 and a dev helper (WASMVOICE_HELPER_DEV=1) on port 47821.
import { js } from "./helpers.mjs";

export const HELPER = "http://127.0.0.1:47821";
// The names Chrome may give the permission: on the web (navigator.permissions) and over CDP (Browser.grantPermissions).
const WEB_NAMES = ["local-network-access", "local-network", "loopback-network"];
const CDP_NAMES = ["localNetworkAccess", "localNetwork", "loopbackNetwork"];

/** Page code: a fetch to the helper as { status, body }, or { error } when it does not answer. */
const call = (path, init = {}) => `fetch(${js(HELPER + path)}, ${js(init)}).then(
  async (r) => ({ status: r.status, body: await r.json() }), (e) => ({ error: String(e) }))`;

/** Page code: the state of each name, or that this Chrome does not know it. */
const permissionStates = `Promise.all(${js(WEB_NAMES)}.map((name) => navigator.permissions.query({ name })
  .then((p) => name + " " + p.state, () => name + " unknown")))`;

export const helperChecks = [
  {
    name: "a cross-origin-isolated page reaches the helper's status and its preflight",
    skip: process.env.WASMVOICE_HELPER === "1" ? null : "needs WASMVOICE_HELPER=1 and a dev helper on port 47821",
    timeout: 60_000,
    async run({ page, browser, site, assert, log }) {
      const origin = new URL(site).origin;
      await page.goto(site + "notices.html");
      assert.equal(await page.eval("crossOriginIsolated"), true, "the page is not cross-origin isolated");
      log(`permission states before the first call: ${(await page.eval(permissionStates)).join(", ")}`);

      let status = await page.eval(call("/status"));
      if (status.error) {
        // Chrome wanted the permission (headless Chrome shows no prompt): grant it and call again.
        log(`no answer without the permission: ${status.error}`);
        await browser.send("Browser.grantPermissions", { origin, permissions: ["localNetworkAccess"] });
        status = await page.eval(call("/status"));
        log(`after Browser.grantPermissions localNetworkAccess: ${JSON.stringify(status)}`);
      } else {
        log("Chrome asked for no permission");
      }
      assert.equal(status.status, 200, JSON.stringify(status));
      assert.equal(status.body.name, "wasmvoice-helper");
      assert.equal(status.body.version, 1);
      assert.match(status.body.ytDlp, /^\d{4}\.\d{2}\.\d{2}/);
      log(`status: ${JSON.stringify(status.body)}`);

      // JSON needs a preflight (OPTIONS); a file: link is refused before yt-dlp runs.
      const refused = await page.eval(call("/audio", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "file:///etc/passwd" }),
      }));
      assert.deepEqual(refused, { status: 400, body: { error: "link" } });

      const known = [];
      for (const name of CDP_NAMES) {
        try {
          await browser.send("Browser.grantPermissions", { origin, permissions: [name] });
          known.push(name);
        } catch { /* not a permission of this Chrome */ }
      }
      await browser.send("Browser.resetPermissions", {});
      log(`CDP permission names this Chrome knows: ${known.join(", ") || "none of " + CDP_NAMES.join(", ")}`);
    },
  },
];
