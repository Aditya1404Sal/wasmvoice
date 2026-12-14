// The "keep the screen on" setting and the screen wake lock: held only while enabled, a book converts and the tab shows.
export const WAKE_KEY = "wasmvoice.keepScreenOn";

/**
 * @param {{ nav?: Navigator, doc?: Document, storage?: Storage }} [options]
 */
export function createWakeLock({ nav = navigator, doc = document, storage = localStorage } = {}) {
  const supported = !!nav.wakeLock;
  let on = false;
  try { on = storage.getItem(WAKE_KEY) === "1"; } catch { /* storage blocked: off */ }
  let converting = false;
  let sentinel = null;
  let asking = false;
  let warned = false;

  const wanted = () => supported && on && converting && doc.visibilityState === "visible";

  async function sync() {
    if (!wanted()) {
      const held = sentinel;
      sentinel = null;
      if (held) await held.release().catch(() => {});
      return;
    }
    if (sentinel || asking) return;
    asking = true;
    try {
      const got = await nav.wakeLock.request("screen");
      got.addEventListener("release", () => { if (sentinel === got) sentinel = null; });
      sentinel = got;
      // The state changed while the request ran.
      if (!wanted()) await sync();
    } catch (error) {
      if (!warned) console.warn("The screen wake lock was refused.", error);
      warned = true;
    } finally {
      asking = false;
    }
  }

  if (supported) doc.addEventListener("visibilitychange", sync);

  return {
    supported,
    enabled: () => on,
    async setEnabled(value) {
      on = !!value;
      try { storage.setItem(WAKE_KEY, on ? "1" : "0"); } catch { /* kept for this visit */ }
      await sync();
    },
    async setConverting(value) {
      converting = !!value;
      await sync();
    },
  };
}
