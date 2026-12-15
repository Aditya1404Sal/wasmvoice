// The runner's own click (tools/browser/cdp.mjs): it clicks only where the element itself takes the click.
import { js } from "./helpers.mjs";

/** Page code: a fresh box with one button that counts its clicks in window.__clicks. */
const box = (buttonStyle) => `(() => {
  document.getElementById("check-box")?.remove();
  const box = document.createElement("div");
  box.id = "check-box";
  box.style.cssText = "position: fixed; top: 20px; left: 20px; padding: 20px; background: #eee; z-index: 1000";
  const button = document.createElement("button");
  button.id = "check-target";
  button.textContent = "Target";
  button.style.cssText = ${js(buttonStyle)};
  window.__clicks = 0;
  button.onclick = () => window.__clicks++;
  box.append(button);
  document.body.append(box);
})()`;

export const checks = [
  {
    // P2-T1-M1: a hit on an ancestor is not a hit on the element.
    name: "click refuses an element that takes no click where it is drawn",
    timeout: 30_000,
    async run({ page, site, assert }) {
      await page.goto(site + "notices.html");
      await page.eval(box(""));
      await page.click("#check-target");
      assert.equal(await page.eval("window.__clicks"), 1);

      // The point hits the box around the button, so a click there would do nothing.
      await page.eval(box("pointer-events: none"));
      await assert.rejects(page.click("#check-target"), /another element covers it: <div id="check-box"/);
      assert.equal(await page.eval("window.__clicks"), 0);
    },
  },
];
