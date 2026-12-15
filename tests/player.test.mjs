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
// The audio element's listeners, so a check can fire an event; a new player starts with none.
const listeners = new Map();
let plays = 0;
Object.assign(audio, {
  paused: true, ended: false, currentTime: 0, duration: NaN, src: "", error: { code: 4 },
  play: async () => { plays++; }, pause() {}, load() {},
  getAttribute(name) { return name === "src" ? this.src || null : null; },
  addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
});
const fire = (type) => { for (const fn of listeners.get(type) ?? []) fn(); };
const newPlayer = () => {
  listeners.clear();
  return createPlayer({ onPosition: () => {} });
};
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

const CANNOT_READ_CHAPTER = "The chapter could not be read. Try again.";
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a chapter file that cannot be played stops the player: no Play is pending, and Play reads the chapter again", async () => {
  const player = newPlayer();
  const item = { id: "b1", title: "Book", author: "", chapters: [{ title: "One", state: "ready", seconds: 1 }] };
  let reads = 0;
  const readChapter = async () => { reads++; return new Blob([new Uint8Array(4)]); };
  await player.playBook({ item, chapter: 0, readChapter, cover: null });
  const log = console.error;
  console.error = () => {};
  try {
    fire("error");
  } finally {
    console.error = log;
  }
  const title = document.getElementById("player-title");
  assert.equal(title.textContent, CANNOT_READ_CHAPTER);
  assert.equal(player.playing(), false, "a Play still counts as pending after the error");
  // The bar's Play: the chapter is read and loaded again, not the failed audio played again.
  plays = 0;
  document.getElementById("play").onclick();
  await tick();
  assert.equal(reads, 2, "Play did not read the chapter again");
  assert.equal(plays, 0, "Play played the failed audio again");
  assert.equal(title.textContent, "I · One");
  assert.equal(player.playing(), true, "the new load is a Play");
  player.clear();
});

test("a narration that cannot be played stops the player, and Play reads its files again", async () => {
  const player = newPlayer();
  const blob = new Blob([new Uint8Array(4)]);
  let reads = 0;
  await player.playNarration({ title: "Text", readFiles: async () => { reads++; return { m4a: blob, wav: blob }; } });
  const log = console.error;
  console.error = () => {};
  try {
    fire("error");
  } finally {
    console.error = log;
  }
  assert.equal(document.getElementById("player-title").textContent, "The narration could not be read. Try again.");
  assert.equal(player.playing(), false);
  document.getElementById("play").onclick();
  await tick();
  assert.equal(reads, 2, "Play did not read the narration again");
  assert.equal(document.getElementById("player-title").textContent, "Text");
  player.clear();
});

test("pause() pauses, and a Play whose file still loads does not start", async () => {
  const player = newPlayer();
  const item = { id: "b1", title: "Book", author: "", chapters: [{ title: "One", state: "ready", seconds: 1 }] };
  let pauses = 0;
  audio.pause = () => { pauses++; };
  try {
    await player.playBook({ item, chapter: 0, readChapter: async () => new Blob([new Uint8Array(4)]), cover: null });
    assert.equal(player.playing(), true, "the load is a Play");
    player.pause();
    assert.equal(pauses, 1);
    assert.equal(player.playing(), false);
    plays = 0;
    audio.duration = 1;
    fire("loadedmetadata");
    assert.equal(plays, 0, "the loaded file played after pause()");
  } finally {
    audio.pause = () => {};
    audio.duration = NaN;
    player.clear();
  }
});

/** A read that waits until `finish(value)` is called. */
function heldRead() {
  let finish = () => {};
  const read = new Promise((resolve) => { finish = resolve; });
  return { read: () => read, finish };
}

test("pause() while a Play reads its chapter: it loads and does not play", async () => {
  const player = newPlayer();
  const item = { id: "b1", title: "Book", author: "", chapters: [{ title: "One", state: "ready", seconds: 1 }] };
  const { read, finish } = heldRead();
  try {
    const started = player.playBook({ item, chapter: 0, readChapter: read, cover: null });
    assert.equal(player.playing(), true, "the read is a Play");
    player.pause();
    assert.equal(player.playing(), false, "a Play still counts while its chapter is read");
    finish(new Blob([new Uint8Array(4)]));
    await started;
    plays = 0;
    audio.duration = 1;
    fire("loadedmetadata");
    assert.equal(plays, 0, "the chapter played after pause()");
    assert.equal(player.playing(), false);
    assert.deepEqual(player.current(), { kind: "book", id: "b1", chapter: 0 });
  } finally {
    audio.duration = NaN;
    player.clear();
  }
});

test("pause() while a Play reads its narration: it loads and does not play", async () => {
  const player = newPlayer();
  const blob = new Blob([new Uint8Array(4)]);
  const { read, finish } = heldRead();
  try {
    const started = player.playNarration({ title: "Text", readFiles: read });
    assert.equal(player.playing(), true, "the read is a Play");
    player.pause();
    assert.equal(player.playing(), false, "a Play still counts while its files are read");
    finish({ m4a: blob, wav: blob });
    assert.equal(await started, true, "the narration did not load");
    plays = 0;
    audio.duration = 1;
    fire("loadedmetadata");
    assert.equal(plays, 0, "the narration played after pause()");
    assert.equal(player.playing(), false);
    assert.deepEqual(player.current(), { kind: "narration" });
  } finally {
    audio.duration = NaN;
    player.clear();
  }
});
