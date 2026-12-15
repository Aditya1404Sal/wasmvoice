// Opens a deployed page in a throwaway headless Chrome and checks that it starts. It downloads no model.
//   node deploy/smoke-page.mjs <base URL>
import { fileURLToPath } from "node:url";
import { launchChrome } from "../tools/browser/cdp.mjs";

/**
 * The checks on an opened page. `report(ok, what)` gets one call for each check.
 * @param {{ eval: (expression: string) => Promise<unknown>, waitFor: (expression: string, options?: object) => Promise<unknown> }} page
 * @param {(ok: boolean, what: string) => void} report
 */
export async function checkPage(page, report) {
  report(await page.eval("crossOriginIsolated") === true, "crossOriginIsolated is true");
  // The site turns the microphone off (Permissions-Policy: microphone=()); this Chrome is given no permission, so the
  // rejection alone would also come without the header: the page's policy is checked as well.
  const microphone = await page.eval(`navigator.mediaDevices.getUserMedia({ audio: true })
    .then((stream) => { stream.getTracks().forEach((t) => t.stop()); return "allowed"; }, (e) => e.name)`);
  report(microphone === "NotAllowedError", `getUserMedia({ audio: true }) rejects with NotAllowedError (${microphone})`);
  report(await page.eval(`document.featurePolicy?.allowsFeature("microphone")`) === false, "the page's policy turns the microphone off");
  // PDF import loads pdf.js as a module (books/pdf.js): the host must serve it so that the page can import it.
  const pdf = await page.eval(`import("/vendor/pdfjs/pdf.mjs")
    .then((m) => (typeof m.getDocument === "function" ? "loaded" : "no getDocument"), (e) => e?.message ?? String(e))`);
  report(pdf === "loaded", `pdf.js loads as a module (${pdf})`);
  // start() shows #app or the cannot-run page only after probeFeatures(); wait for one of them first.
  await page.waitFor(`document.getElementById("app")?.hidden === false || !!document.querySelector("main.unsupported")`,
    { timeout: 30_000, what: "the page to start" });
  report(await page.eval(`!document.querySelector("main.unsupported")`), "the cannot-run message is hidden");
  const started = await page.eval(`document.getElementById("app")?.hidden === false`) === true;
  report(started, "the page started");
  if (!started) return;
  // The first visit runs the device test (about two seconds); the device line then reads "This computer: ...".
  const line = await page.waitFor(`(() => {
    const t = document.getElementById("device")?.textContent ?? "";
    return /^This (computer|phone): /.test(t) ? t : "";
  })()`, { timeout: 30_000, what: "the device test result" }).catch(() => "");
  report(Boolean(line), `the device test shows a result (${line})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base) { console.error("usage: node deploy/smoke-page.mjs <base URL>"); process.exit(2); }
  let failed = false;
  const report = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };
  const browser = await launchChrome({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(base);
    await checkPage(page, report);
  } catch (e) {
    report(false, e.message);
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
}
