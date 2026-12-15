// The first visit (spec 6.4, 6.11): a short introduction and the device test, and the device line in the top bar.
import { measureGpuScore } from "../device/gpu-score.js";
import { loadDeviceResult, saveDeviceResult } from "../device/device-result.js";
import { recommend, deviceLabel } from "../device/recommend.js";

const TESTING = (word) => `Testing this ${word}…`;
const FAILED = "The speed test did not work on this computer. Speeds are estimates.";
const WAITS = "The test waits for work in another tab. You can start now.";
const LABEL_LANGUAGE = "en";

/**
 * @param {{
 *   catalogue: { models: any[] }, deviceClass: "computer" | "phone",
 *   device: { key: string, score: number | null, measured: () => Record<string, number> },
 *   storage: Storage, jobRuns: () => boolean, runExclusive: <T>(fn: () => Promise<T>) => Promise<T>,
 *   lockHeld: () => Promise<boolean>,
 * }} options `device.score` is set here, from the stored result or from the test; `lockHeld`: a job holds the engine
 */
export function createIntro({ catalogue, deviceClass, device, storage, jobRuns, runExclusive, lockHeld }) {
  const $ = (id) => document.getElementById(id);
  const word = deviceClass === "phone" ? "phone" : "computer";
  let testing = false;

  /** The device line: the score gives the label; no score (a test that failed) gives "speed unknown". */
  function showLine() {
    const state = { deviceClass, score: device.score, measured: device.measured(), language: LABEL_LANGUAGE };
    const label = device.score === null
      ? "speed unknown"
      : deviceLabel({ book: recommend(catalogue, { ...state, purpose: "book" }), text: recommend(catalogue, { ...state, purpose: "text" }) });
    $("device").textContent = `This ${word}: ${label}`;
  }

  /** Test again is off while a test or a job runs: the engine and the test share the GPU. */
  function refresh() {
    $("device-again").disabled = testing || jobRuns();
  }

  /** @param {() => void} [onRun] called when the engine is free and the test begins @returns {Promise<string>} the plain note, empty when the test worked */
  async function runTest(onRun) {
    testing = true;
    $("device").textContent = TESTING(word);
    $("device-note").textContent = "";
    refresh();
    try {
      // Inside the engine lock: no job of this tab or another tab shares the GPU with the test.
      device.score = await runExclusive(() => {
        onRun?.();
        return measureGpuScore();
      });
      saveDeviceResult(storage, { key: device.key, score: device.score, at: new Date().toISOString() });
      return "";
    } catch (e) {
      console.error(e);
      // Stored for the key too: the introduction does not come back on every visit; Test again runs it again.
      device.score = null;
      saveDeviceResult(storage, { key: device.key, score: null, at: new Date().toISOString() });
      return FAILED;
    } finally {
      testing = false;
      showLine();
      refresh();
    }
  }

  async function testAgain() {
    if (testing || jobRuns()) return;
    $("device-note").textContent = await runTest();
  }

  /** Shows the introduction and runs the test when this device has no stored result; else only the device line. */
  function start() {
    $("device-again").onclick = () => { testAgain().catch((e) => console.error(e)); };
    const stored = loadDeviceResult(storage, device.key);
    if (stored) {
      device.score = stored.score;
      showLine();
      refresh();
      return Promise.resolve();
    }
    const dialog = $("intro");
    const startButton = $("intro-start");
    const status = $("intro-status");
    const enable = () => {
      startButton.disabled = false;
      if (dialog.open) startButton.focus();
    };
    startButton.disabled = true;
    startButton.onclick = () => dialog.close();
    // Escape closes the intro only when Start would.
    dialog.oncancel = (event) => { if (startButton.disabled) event.preventDefault(); };
    status.textContent = TESTING(word);
    // A modal dialog: the page behind it takes no focus and no clicks.
    dialog.showModal();
    let waiting = true;
    // Asked before the test asks for the lock, so a held lock is another tab's job: Start is on meanwhile.
    lockHeld().then((held) => {
      if (!held || !waiting) return;
      status.textContent = WAITS;
      enable();
    }, (e) => console.error(e));
    return runTest(() => {
      waiting = false;
      status.textContent = TESTING(word);
      startButton.disabled = true;
    }).then((note) => {
      status.textContent = note || $("device").textContent;
      $("device-note").textContent = note;
      enable();
    });
  }

  return { start, showLine, refresh };
}
