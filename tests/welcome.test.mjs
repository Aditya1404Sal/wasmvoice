import { test } from "node:test";
import assert from "node:assert/strict";
import { createWelcome, WELCOME_KEY } from "../site/js/ui/welcome.js";

const element = () => {
  const classes = new Set();
  return { hidden: true, onclick: null, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
};
const storage = (initial = {}, { read = true, write = true } = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => { if (!read) throw new Error("denied"); return data[k] ?? null; },
    setItem: (k, v) => { if (!write) throw new Error("denied"); data[k] = v; },
  };
};
const make = (store) => {
  const root = element();
  const panel = element();
  const close = element();
  return { root, panel, close, welcome: createWelcome({ storage: store, root, panel, close }) };
};

test("open by default", () => {
  const { welcome, root, panel } = make(storage());
  assert.equal(welcome.isOpen(), true);
  assert.equal(panel.hidden, false);
  assert.ok(root.classList.contains("welcome-open"));
});

test("stays closed after a close", () => {
  const { welcome, root, panel } = make(storage({ [WELCOME_KEY]: "closed" }));
  assert.equal(welcome.isOpen(), false);
  assert.equal(panel.hidden, true);
  assert.ok(!root.classList.contains("welcome-open"));
});

test("a close hides it and remembers it", () => {
  const store = storage();
  const { welcome, root, panel, close } = make(store);
  close.onclick();
  assert.equal(welcome.isOpen(), false);
  assert.equal(panel.hidden, true);
  assert.ok(!root.classList.contains("welcome-open"));
  assert.equal(store.data[WELCOME_KEY], "closed");
});

test("a storage that throws on write still closes it for this visit", () => {
  const { welcome, panel, close } = make(storage({}, { write: false }));
  close.onclick();
  assert.equal(welcome.isOpen(), false);
  assert.equal(panel.hidden, true);
});

test("a storage that throws on read shows it", () => {
  const { welcome, panel } = make(storage({}, { read: false }));
  assert.equal(welcome.isOpen(), true);
  assert.equal(panel.hidden, false);
});
