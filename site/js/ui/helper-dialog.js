// The dialog that shows how to install the link helper, and waits until the helper answers.
import { abortError } from "../abort.js";
import { helperStatus } from "../transcribe/helper-client.js";

const $ = (id) => document.getElementById(id);
const WAITING = "Waiting for the helper.";
const REFUSED = "REFUSED";
const READY = "The helper is ready.";
const POLL_MS = 2000;

/**
 * Connects #helper-dialog in index.html.
 * @param {{ status?: typeof helperStatus, pollMs?: number }} [options] `status` asks the helper (tests replace it)
 */
export function createHelperDialog({ status = helperStatus, pollMs = POLL_MS } = {}) {
  const dialog = /** @type {HTMLDialogElement} */ ($("helper-dialog"));
  const line = $("helper-status");
  $("helper-copy").onclick = () => navigator.clipboard?.writeText($("helper-line").textContent).catch(() => {});
  $("helper-close").onclick = () => dialog.close();

  return {
    /**
     * Opens the dialog and asks the helper every 2 s until it answers; the dialog then says so and stays open.
     * @returns {Promise<{ ok: true, ytDlp: string }>} rejects with an AbortError when the dialog is closed first
     */
    waitForHelper() {
      return new Promise((resolve, reject) => {
        const stop = new AbortController();
        const closed = () => {
          stop.abort();
          reject(abortError());
        };
        dialog.addEventListener("close", closed, { once: true });
        line.textContent = WAITING;
        if (!dialog.open) dialog.showModal();
        const wait = () => new Promise((done) => {
          const timer = setTimeout(done, pollMs);
          stop.signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true });
        });
        (async () => {
          while (!stop.signal.aborted) {
            const answer = await status(stop.signal).catch(() => ({ ok: false }));
            if (stop.signal.aborted) return;
            if (answer.ok) {
              dialog.removeEventListener("close", closed);
              line.textContent = READY;
              resolve(answer);
              return;
            }
            line.textContent = answer.refused ? REFUSED : WAITING;
            await wait();
          }
        })();
      });
    },
  };
}
