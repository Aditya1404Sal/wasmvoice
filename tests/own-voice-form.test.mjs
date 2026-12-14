import { test } from "node:test";
import assert from "node:assert/strict";

// A minimal DOM: enough of the elements that createOwnVoiceForm reads and writes.
class El {
  constructor() {
    this.children = [];
    this.hidden = false;
    this.disabled = false;
    this.textContent = "";
    this.value = "";
    this.classList = { toggle() {} };
  }
  append(...c) { this.children.push(...c); }
}
const els = new Map();
globalThis.document = { getElementById: (id) => { if (!els.has(id)) els.set(id, new El()); return els.get(id); }, createElement: () => new El() };
globalThis.Option = class { constructor(label, value) { this.textContent = label; this.value = value; } };

const { createOwnVoiceForm } = await import("../site/js/ui/own-voice-form.js");
const $ = (id) => document.getElementById(id);

test("Cancel is off while a save runs, so a saved voice never comes back as a Cancel", async () => {
  let finish;
  const form = createOwnVoiceForm({ save: () => new Promise((resolve) => { finish = resolve; }) });
  const done = [];
  form.open({ onDone: (voice) => done.push(voice) });
  assert.equal($("own-cancel").disabled, false);
  const saving = $("own-save").onclick();
  assert.equal($("own-cancel").disabled, true);
  finish({ id: "v1", name: "My voice", kind: "description" });
  await saving;
  assert.deepEqual(done.map((v) => v?.id), ["v1"]);
  form.open({ onDone: () => {} });
  assert.equal($("own-cancel").disabled, false);
});

test("a save that fails turns Cancel on again", async () => {
  const form = createOwnVoiceForm({ save: async () => { throw new Error("no"); } });
  form.open({ onDone: () => {} });
  const error = console.error;
  console.error = () => {};
  try {
    await $("own-save").onclick();
  } finally {
    console.error = error;
  }
  assert.equal($("own-cancel").disabled, false);
  assert.equal($("own-status").textContent, "Something went wrong: no");
});
