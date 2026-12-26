import test from "node:test";
import assert from "node:assert/strict";
import { createPartWriter } from "../site/js/transcribe/parts.js";

const RATE = 16000;

// A tone with silent stretches [fromSec, toSec) cut out.
function tone(seconds, silences = []) {
  const pcm = new Int16Array(seconds * RATE);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin(i * 0.3));
  for (const [from, to] of silences) pcm.fill(0, Math.round(from * RATE), Math.round(to * RATE));
  return pcm;
}

async function run(pcm, pieceSeconds = 10, onPush) {
  const parts = [];
  const writer = createPartWriter({
    rate: RATE,
    writePart: async (index, part, startSample) => parts.push({ index, length: part.length, startSample }),
  });
  for (let at = 0; at < pcm.length; at += pieceSeconds * RATE) {
    await writer.push(pcm.subarray(at, at + pieceSeconds * RATE));
    onPush?.(parts, Math.min(at + pieceSeconds * RATE, pcm.length));
  }
  const count = await writer.end();
  return { parts, count };
}

test("a quiet place near 10 minutes is the cut", async () => {
  const total = 25 * 60;
  const { parts, count } = await run(tone(total, [[580, 580.3], [1190, 1190.3]]));
  assert.equal(count, 3);
  assert.deepEqual(parts.map((p) => p.index), [0, 1, 2]);
  assert.equal(parts[0].startSample, 0);
  assert.ok(Math.abs(parts[1].startSample / RATE - 580.15) <= 0.1);
  assert.ok(Math.abs(parts[2].startSample / RATE - 1190.15) <= 0.1);
  assert.equal(parts.reduce((n, p) => n + p.length, 0), total * RATE);
});

test("the part writer holds at most maxSeconds of audio", async () => {
  const pcm = new Int16Array(10 * RATE).fill(100);
  let pushed = 0;
  let written = 0;
  let worst = 0;
  const writer = createPartWriter({
    rate: RATE,
    writePart: async (_i, part) => { written += part.length; },
  });
  for (let n = 0; n < 3 * 360; n++) {
    await writer.push(pcm);
    pushed += pcm.length;
    worst = Math.max(worst, pushed - written);
  }
  await writer.end();
  assert.equal(written, pushed);
  assert.ok(worst <= (600 + 60 + 10) * RATE, `held ${worst / RATE} s`);
});

test("a file shorter than 9 minutes is one part", async () => {
  const { parts, count } = await run(tone(5 * 60));
  assert.equal(count, 1);
  assert.equal(parts[0].startSample, 0);
  assert.equal(parts[0].length, 5 * 60 * RATE);
});

test("the parts put back together equal the input, and each start is the sum of the earlier lengths", async () => {
  const total = 25 * 60 * RATE;
  const ramp = new Int16Array(total);
  for (let i = 0; i < total; i++) ramp[i] = (i * 7) % 20011 - 10005;
  const kept = [];
  const writer = createPartWriter({
    rate: RATE,
    writePart: async (_i, part, startSample) => kept.push({ part, startSample }),
  });
  for (let at = 0; at < total; at += 10 * RATE) await writer.push(ramp.subarray(at, at + 10 * RATE));
  await writer.end();
  let sum = 0;
  for (const { part, startSample } of kept) {
    assert.equal(startSample, sum);
    for (let i = 0; i < part.length; i++) if (part[i] !== ramp[sum + i]) assert.fail(`sample ${sum + i}`);
    sum += part.length;
  }
  assert.equal(sum, total);
});

test("the writer allocates one working buffer and one part-sized copy per part", async () => {
  const sizes = [];
  const Real = Int16Array;
  globalThis.Int16Array = new Proxy(Real, {
    construct(target, args, newTarget) {
      if (typeof args[0] === "number") sizes.push(args[0]);
      return Reflect.construct(target, args, newTarget);
    },
  });
  try {
    const pcm = new Real(10 * RATE).fill(100);
    const writer = createPartWriter({ rate: RATE, writePart: async () => {} });
    for (let n = 0; n < 3 * 360; n++) await writer.push(pcm);
    await writer.end();
  } finally {
    globalThis.Int16Array = Real;
  }
  const limit = (600 + 60 + 10) * RATE;
  assert.ok(sizes.every((n) => n <= limit), `largest ${Math.max(...sizes) / RATE} s`);
  assert.equal(sizes.filter((n) => n > 620 * RATE).length, 1, "one big working buffer");
});
