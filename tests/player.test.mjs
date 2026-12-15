import test from "node:test";
import assert from "node:assert/strict";

// A page with only the elements that createPlayer reads and writes; the audio element never loads.
const el = () => ({
  textContent: "", hidden: false, disabled: false, value: "", max: "", style: { setProperty() {} },
  classList: { add() {}, remove() {}, toggle() {} },
  setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => el(), add() {},
});
const els = new Map();
globalThis.document = {
  getElementById: (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); },
  addEventListener() {},
};
const audio = document.getElementById("audio");
Object.assign(audio, { paused: true, ended: false, currentTime: 0, duration: NaN, src: "", play: async () => {}, pause() {}, load() {} });
globalThis.Option = class { constructor(text, value) { Object.assign(this, { text, value }); } };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem() {} }, configurable: true });
const { createPlayer } = await import("../site/js/ui/player.js");

/** Calls `start`, lets the file read end, and answers playing() at each step until `start` settles. */
async function playingAtEachStep(start) {
  let finish = () => {};
  const read = new Promise((resolve) => { finish = resolve; });
  const started = start(() => read);
  const seen = [];
  let settled = false;
  started.then(() => { settled = true; });
  seen.push(playingNow());
  finish();
  while (!settled) {
    seen.push(playingNow());
    await Promise.resolve();
  }
  seen.push(playingNow());
  return seen;
}
let playingNow = () => null;

test("a Play counts as playing from the click until the audio is loaded, with no gap after the read", async () => {
  const player = createPlayer({ onPosition: () => {} });
  playingNow = () => player.playing();
  const item = { id: "b1", title: "Book", author: "", chapters: [{ title: "One", state: "ready", seconds: 1 }] };
  const blob = new Blob([new Uint8Array(4)]);
  const book = await playingAtEachStep((reader) => player.playBook({ item, chapter: 0, readChapter: reader, cover: null }).then(() => {}));
  assert.deepEqual(book.filter((p) => !p), [], `playing() at each step: ${book}`);
  player.clear();
  const narration = await playingAtEachStep((reader) => player.playNarration({
    title: "Text", readFiles: () => reader().then(() => ({ m4a: blob, wav: blob })),
  }));
  assert.deepEqual(narration.filter((p) => !p), [], `playing() at each step: ${narration}`);
  player.clear();
});

test("a read that fails is no Play any more", async () => {
  const player = createPlayer({ onPosition: () => {} });
  const item = { id: "b1", title: "Book", author: "", chapters: [{ title: "One", state: "ready", seconds: 1 }] };
  await assert.rejects(player.playBook({ item, chapter: 0, readChapter: () => Promise.reject(new Error("gone")), cover: null }));
  assert.equal(player.playing(), false);
});
