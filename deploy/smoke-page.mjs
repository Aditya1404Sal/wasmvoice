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
