// Opens a deployed page in a throwaway headless Chrome and checks that it starts. It downloads no model.
//   node deploy/smoke-page.mjs <base URL>
import { launchChrome } from "../tools/browser/cdp.mjs";

const base = process.argv[2];
if (!base) { console.error("usage: node deploy/smoke-page.mjs <base URL>"); process.exit(2); }
let failed = false;
const report = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };

const browser = await launchChrome({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(base);
  report(await page.eval("crossOriginIsolated") === true, "crossOriginIsolated is true");
  report(await page.eval(`!document.querySelector("main.unsupported")`), "the cannot-run message is hidden");
  // The site turns the microphone off (Permissions-Policy: microphone=()); this Chrome is given no permission, so the
  // rejection alone would also come without the header: the page's policy is checked as well.
  const microphone = await page.eval(`navigator.mediaDevices.getUserMedia({ audio: true })
    .then((stream) => { stream.getTracks().forEach((t) => t.stop()); return "allowed"; }, (e) => e.name)`);
  report(microphone === "NotAllowedError", `getUserMedia({ audio: true }) rejects with NotAllowedError (${microphone})`);
  report(await page.eval(`document.featurePolicy?.allowsFeature("microphone")`) === false, "the page's policy turns the microphone off");
  await page.waitFor(`document.getElementById("app")?.hidden === false`, { timeout: 30_000, what: "the page to start" });
  report(true, "the page started");
  // The first visit runs the device test (about two seconds); the device line then reads "This computer: ...".
  const line = await page.waitFor(`(() => {
    const t = document.getElementById("device")?.textContent ?? "";
    return /^This (computer|phone): /.test(t) ? t : "";
  })()`, { timeout: 30_000, what: "the device test result" }).catch(() => "");
  report(Boolean(line), `the device test shows a result (${line})`);
} catch (e) {
  report(false, e.message);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
