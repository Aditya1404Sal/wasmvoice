// The stored device test result, and the key that says when the test must run again.

const ITEM = "wasmvoice.device";
const BRANDS = ["Google Chrome", "Microsoft Edge", "Chromium"];

const major = (version) => version.split(".")[0];

/**
 * The browser's major version (a patch update keeps the device result and the measured speeds): from `userAgentData` when the browser has it, else `Chrome/<x>` in the user agent.
 * @param {{ userAgent?: string, userAgentData?: { getHighEntropyValues: (hints: string[]) => Promise<any> } }} [nav]
 * @returns {Promise<string>}
 */
export async function browserVersion(nav = globalThis.navigator) {
  try {
    const values = await nav.userAgentData?.getHighEntropyValues(["fullVersionList"]);
    const found = values?.fullVersionList?.find((entry) => BRANDS.includes(entry.brand));
    if (found) return major(found.version);
  } catch { /* the user agent below */ }
  const ua = /Chrome\/([\d.]+)/.exec(nav.userAgent ?? "")?.[1];
  return ua ? major(ua) : "unknown";
}

/**
 * @param {{ adapterInfo: { vendor?: string, architecture?: string, device?: string, description?: string }, browserVersion: string }} input
 * @returns {string}
 */
export function deviceKey({ adapterInfo, browserVersion }) {
  const { vendor = "", architecture = "", device = "", description = "" } = adapterInfo;
  return [vendor, architecture, device, description, browserVersion].join("|");
}

/**
 * The key of this GPU and browser. Without an adapter it is "unknown" (the speeds of all such devices share it),
 * and the console says why.
 * @param {{ gpu?: { requestAdapter: () => Promise<any> }, nav?: Parameters<typeof browserVersion>[0], warn?: (...data: any[]) => void }} [options]
 * @returns {Promise<string>}
 */
export async function currentDeviceKey({ gpu = globalThis.navigator?.gpu, nav = globalThis.navigator, warn = console.warn } = {}) {
  try {
    const adapter = await gpu.requestAdapter();
    if (adapter) return deviceKey({ adapterInfo: adapter.info, browserVersion: await browserVersion(nav) });
    warn("No WebGPU adapter: the measured speeds are kept under the key \"unknown\".");
  } catch (e) {
    warn("The WebGPU adapter could not be read: the measured speeds are kept under the key \"unknown\".", e);
  }
  return "unknown";
}

/**
 * @param {{ getItem: (name: string) => string | null }} storage localStorage
 * @param {string} key
 * @returns {{ score: number | null, at: string } | null} null when nothing is stored, the key differs or the value is
 *   damaged (a score that is neither a number above zero nor null, the result of a failed test)
 */
export function loadDeviceResult(storage, key) {
  try {
    const stored = JSON.parse(storage.getItem(ITEM));
    const valid = stored?.key === key && (stored.score === null || (Number.isFinite(stored.score) && stored.score > 0));
    return valid ? { score: stored.score, at: stored.at } : null;
  } catch {
    return null;
  }
}

/**
 * A storage that throws (a private window, a full quota) changes nothing.
 * @param {{ setItem: (name: string, value: string) => void }} storage localStorage
 * @param {{ key: string, score: number, at: string }} result
 */
export function saveDeviceResult(storage, { key, score, at }) {
  try {
    storage.setItem(ITEM, JSON.stringify({ key, score, at }));
  } catch { /* the caller keeps the result for this visit */ }
}
