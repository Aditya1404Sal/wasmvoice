// Stage 6 browser checks of the voice chooser's look (site/css/app.css) in the voice pane and the Text tab: two cards a
// row on a computer, one on a phone, 44 px controls, text at 4.5:1 and the speed and licence colours in light and dark.
import { contrastRatio } from "../helpers/contrast.mjs";
import { closeIntro, js, sleep } from "./helpers.mjs";
import { clickBook, removeBook, shortBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { PANE, TEXT, pickCard, settled, visible } from "./stage-3-voices.mjs";
import { SCHEME, measure, screenshot } from "./stage-5-look.mjs";
import { PHONE, setWidth } from "./stage-5-phone.mjs";

const CHOOSING = "The Card Table";
const KOKORO = "kokoro-82m-q8";
const OMNI = "omnivoice-q8-16";
const COMPUTER = { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false };
const PLACES = [PANE, TEXT];
/** The body's background in each palette: the page has switched when it shows. */
const BACKGROUND = { light: "rgb(245, 239, 228)", dark: "rgb(28, 25, 23)" };
/** The values of --ok and --error in light and dark (spec 5.1). */
const TONES = { light: { ok: "#2F6B45", error: "#9A3B2E" }, dark: { ok: "#8FCB9F", error: "#E8917F" } };
/** The Text tab with its language row at the top: the arrangement of the layout B mockup. */
const TEXT_CHOOSER = `document.querySelector("#text-pane .choices").scrollIntoView({ block: "start" })`;

/** Switches the palette and waits until the page has it. */
async function scheme(page, value) {
  await page.send("Emulation.setEmulatedMedia", SCHEME(value));
  await page.waitFor(`getComputedStyle(document.body).backgroundColor === ${js(BACKGROUND[value])}`,
    { timeout: 5000, what: `the ${value} palette` });
}

/** Moves the mouse off the controls and waits until the colour transitions have ended. */
async function rest(page) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await sleep(600);
}

/** Shows the chooser of a place: the pane of the book that waits for a voice, or the Text tab in English. */
async function openPlace(page, scope) {
  const paneOpen = await page.eval(visible("voice-pane"));
  if (scope === PANE && !paneOpen) {
    await page.click("#tab-books");
    await clickBook(page, CHOOSING);
    await waitForBookView(page, CHOOSING);
    await page.click("#book-choose");
    await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
  }
  if (scope === TEXT) {
    if (paneOpen) {
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
    }
    await page.click("#tab-text");
    if ((await page.eval(`document.getElementById("language").value`)) !== "en") await page.choose("#language", "en");
  }
  await settled(page, scope);
}

/** Page code: the box of each card of a chooser. */
const cardBoxes = (scope) => `[...document.querySelectorAll(${js(`${scope} .model-card`)})].map((card) => {
  const { top, left, width } = card.getBoundingClientRect();
  return { top, left, width };
})`;

/** Page code: whether each of these parts shows in a chooser. */
const shown = (scope, selectors) => `Object.fromEntries(${js(selectors)}.map((s) =>
  [s, [...document.querySelectorAll(${js(scope)} + " " + s)].some((el) => el.getClientRects().length > 0)]))`;

/**
 * Page code: each shown element of a chooser with text of its own, with its colour and the background behind it (of
 * the nearest element whose background is not transparent), as #rrggbb.
 */
const textColours = (scope) => `(() => {
  const hex = (rgb) => "#" + rgb.match(/[\\d.]+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const backdrop = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const colour = getComputedStyle(e).backgroundColor;
      if (!/^rgba\\(.*,\\s*0\\)$/.test(colour) && colour !== "transparent") return colour;
    }
    return "rgb(255, 255, 255)";
  };
  return [...document.querySelectorAll(${js(`${scope} *`)})]
    .filter((el) => el.getClientRects().length > 0 && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()))
    .map((el) => ({
      what: el.tagName.toLowerCase() + [...el.classList].map((c) => "." + c).join("") + " " + JSON.stringify(el.textContent.trim().slice(0, 30)),
      colour: hex(getComputedStyle(el).color),
      background: hex(backdrop(el)),
    }));
})()`;

/** Page code: the colours of the speeds and of "Personal use only" in a chooser, and the values of --ok and --error. */
const toneColours = (scope) => `(() => {
  const colours = (selector) => [...document.querySelectorAll(${js(scope)} + " " + selector)].map((el) => getComputedStyle(el).color);
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim().toUpperCase();
  return {
    fast: colours(".voice-speed.fast"), slow: colours(".voice-speed.slow"), personal: colours(".voice-personal"),
    ok: token("--ok"), error: token("--error"),
  };
})()`;

/** "#2F6B45" -> "rgb(47, 107, 69)", as getComputedStyle gives it. */
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

export const lookChecks = [
  {
    name: "two cards a row on a computer",
    timeout: 120_000,
    async run({ page, site, tmp, assert, log }) {
      await setWidth(page, COMPUTER);
      await page.goto(site);
      await closeIntro(page);
      await scheme(page, "light");
      // A new book opens the pane of its voice.
      await page.setFiles("#book-file", [await tmpFile(tmp, "card-table.epub", shortBook(CHOOSING))]);
      await waitForBookView(page, CHOOSING);
      await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      for (const scope of PLACES) {
        await openPlace(page, scope);
        const boxes = await page.eval(cardBoxes(scope));
        log(`${scope}: ${boxes.map((b) => `${Math.round(b.left)},${Math.round(b.top)}`).join(" ")}`);
        assert.ok(boxes.length >= 2, `${scope}: ${boxes.length} cards`);
        const [a, b] = boxes;
        assert.ok(Math.abs(a.top - b.top) < 1, `${scope}: the second card is not beside the first (tops ${a.top}, ${b.top})`);
        assert.ok(b.left - a.left > 1, `${scope}: the first two cards have the left ${a.left}`);
        assert.ok(Math.abs(a.width - b.width) < 1, `${scope}: the columns are ${a.width} and ${b.width} px wide`);
      }
    },
  },
  {
    name: "44 px chooser controls",
    timeout: 120_000,
    async run({ page, assert, log }) {
      for (const metrics of [COMPUTER, PHONE]) {
        await setWidth(page, metrics);
        for (const scope of PLACES) {
          await openPlace(page, scope);
          // Kokoro has filters and "N more"; OmniVoice has Describe a voice.
          await pickCard(page, scope, KOKORO);
          assert.deepEqual(await page.eval(shown(scope, [".model-pick", ".voice-filter", ".voice-chip", ".voice-more"])),
            { ".model-pick": true, ".voice-filter": true, ".voice-chip": true, ".voice-more": true }, `${scope}: Kokoro's controls`);
          await measure(page, [scope.slice(1)], assert, log, `${metrics.width} px, ${scope}, Kokoro`);
          await pickCard(page, scope, OMNI);
          assert.deepEqual(await page.eval(shown(scope, [".voice-describe"])), { ".voice-describe": true }, `${scope}: Describe a voice`);
          await measure(page, [scope.slice(1)], assert, log, `${metrics.width} px, ${scope}, OmniVoice`);
        }
      }
      await setWidth(page, COMPUTER);
    },
  },
  {
    name: "chooser text reads at 4.5:1",
    timeout: 120_000,
    async run({ page, assert, log }) {
      for (const value of ["light", "dark"]) {
        await scheme(page, value);
        for (const scope of PLACES) {
          await openPlace(page, scope);
          for (const model of [KOKORO, OMNI]) {
            await pickCard(page, scope, model);
            await rest(page);
            const texts = await page.eval(textColours(scope));
            const low = texts.map((t) => ({ ...t, ratio: contrastRatio(t.colour, t.background) })).filter((t) => t.ratio < 4.5)
              .map((t) => `${t.what}: ${t.colour} on ${t.background} ${t.ratio.toFixed(2)}:1`);
            log(`${value}, ${scope}, ${model}: ${texts.length} texts, ${low.length} under 4.5:1`);
            assert.ok(texts.length > 0, `${value}, ${scope}: no text measured`);
            assert.deepEqual(low, [], `${value}, ${scope}, ${model}: text under 4.5:1`);
          }
        }
      }
    },
  },
  {
    name: "speed and licence colours",
    timeout: 60_000,
    async run({ page, assert, log }) {
      for (const value of ["light", "dark"]) {
        await scheme(page, value);
        const counts = { fast: 0, slow: 0, personal: 0 };
        for (const scope of PLACES) {
          await openPlace(page, scope);
          await rest(page);
          const found = await page.eval(toneColours(scope));
          assert.deepEqual({ ok: found.ok, error: found.error }, TONES[value], `${value}: the tokens`);
          const expected = { fast: rgb(found.ok), slow: rgb(found.error), personal: rgb(found.error) };
          for (const kind of ["fast", "slow", "personal"]) {
            counts[kind] += found[kind].length;
            for (const colour of found[kind]) assert.equal(colour, expected[kind], `${value}, ${scope}: a ${kind} text`);
          }
        }
        log(`${value}: ${counts.fast} fast, ${counts.slow} slow, ${counts.personal} personal use only`);
        for (const [kind, n] of Object.entries(counts)) assert.ok(n > 0, `${value}: no ${kind} text in either chooser`);
      }
    },
  },
  {
    name: "screenshot chooser-light-1280.png",
    timeout: 60_000,
    async run({ page, reportDir, log }) {
      await scheme(page, "light");
      await openPlace(page, TEXT);
      await pickCard(page, TEXT, KOKORO);
      await screenshot(page, reportDir, "chooser-light-1280.png", log, TEXT_CHOOSER);
    },
  },
  {
    name: "screenshot chooser-dark-1280.png",
    timeout: 60_000,
    async run({ page, reportDir, log }) {
      await scheme(page, "dark");
      await screenshot(page, reportDir, "chooser-dark-1280.png", log, TEXT_CHOOSER);
      await scheme(page, "light");
    },
  },
  {
    name: "one card a row on a phone",
    timeout: 120_000,
    async run({ page, assert, log }) {
      await setWidth(page, PHONE);
      for (const scope of PLACES) {
        await openPlace(page, scope);
        const boxes = await page.eval(cardBoxes(scope));
        log(`${scope}: ${boxes.map((b) => `${Math.round(b.left)},${Math.round(b.top)}`).join(" ")}`);
        assert.ok(boxes.length >= 2, `${scope}: ${boxes.length} cards`);
        boxes.slice(1).forEach((box, i) => {
          assert.ok(Math.abs(box.left - boxes[0].left) < 1, `${scope}: card ${i + 2} has the left ${box.left}, the first ${boxes[0].left}`);
          assert.ok(box.top > boxes[i].top, `${scope}: card ${i + 2} is not under card ${i + 1}`);
        });
        const { width, inner } = await page.eval(`({ width: document.documentElement.scrollWidth, inner: innerWidth })`);
        assert.ok(width <= inner, `${scope}: the page is ${width} px wide in a ${inner} px window`);
      }
    },
  },
  {
    name: "screenshot chooser-light-390.png",
    timeout: 120_000,
    async run({ page, reportDir, log }) {
      await openPlace(page, TEXT);
      await pickCard(page, TEXT, KOKORO);
      await screenshot(page, reportDir, "chooser-light-390.png", log, TEXT_CHOOSER);
      await setWidth(page, COMPUTER);
      await page.send("Emulation.setEmulatedMedia", { features: [] });
      await page.send("Emulation.clearDeviceMetricsOverride", {});
      await removeBook(page, CHOOSING);
    },
  },
];
