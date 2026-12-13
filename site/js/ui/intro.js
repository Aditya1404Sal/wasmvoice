// The first visit (spec 6.4, 6.11): a short introduction and the device test, and the device line in the top bar.
import { measureGpuScore } from "../device/gpu-score.js";
import { loadDeviceResult, saveDeviceResult } from "../device/device-result.js";
import { recommend, deviceLabel } from "../device/recommend.js";

const TESTING = (word) => `Testing this ${word}…`;
const FAILED = "The speed test did not work on this computer. Speeds are estimates.";
const LABEL_LANGUAGE = "en";

/**
 * @param {{
 *   catalogue: { models: any[] }, deviceClass: "computer" | "phone",
 *   device: { key: string, score: number | null, measured: () => Record<string, number> },
 *   storage: Storage, jobRuns: () => boolean, runExclusive: <T>(fn: () => Promise<T>) => Promise<T>,
 * }} options `device.score` is set here, from the stored result or from the test
 */
export function createIntro({ catalogue, deviceClass, device, storage, jobRuns, runExclusive }) {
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

  /** @returns {Promise<string>} the plain note, empty when the test worked */
  async function runTest() {
    testing = true;
    $("device").textContent = TESTING(word);
    $("device-note").textContent = "";
    refresh();
    try {
      // Inside the engine lock: no job of this tab or another tab shares the GPU with the test.
      device.score = await runExclusive(() => measureGpuScore());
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
    $("intro").hidden = false;
    $("intro-start").disabled = true;
    $("intro-start").onclick = () => { $("intro").hidden = true; };
    $("intro-status").textContent = TESTING(word);
    return runTest().then((note) => {
      $("intro-status").textContent = note || $("device").textContent;
      $("device-note").textContent = note;
      $("intro-start").disabled = false;
    });
  }

  return { start, showLine, refresh };
}
