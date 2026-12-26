// The helper's protocol, run against a fake yt-dlp on a free port.
//   deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/
import { audioFormat, checkRequest, configFromEnv, startHelper, ytDlpArgs } from "./helper.ts";

// Small asserts, so the tests import nothing but the helper.
const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => same(x[k], y[k]));
};
const fail = (message: string | undefined, got: unknown, want: unknown): never => {
  throw new Error(`${message ?? "not equal"}\n  got:  ${Deno.inspect(got)}\n  want: ${Deno.inspect(want)}`);
};
const assert: {
  ok(value: unknown, message?: string): asserts value;
  equal(got: unknown, want: unknown, message?: string): void;
  deepEqual(got: unknown, want: unknown, message?: string): void;
  match(text: string, re: RegExp): void;
} = {
  ok(value: unknown, message?: string): asserts value {
    if (!value) throw new Error(message ?? "not true");
  },
  equal: (got: unknown, want: unknown, message?: string) => void (Object.is(got, want) || fail(message, got, want)),
  deepEqual: (got: unknown, want: unknown, message?: string) => void (same(got, want) || fail(message, got, want)),
  match: (text: string, re: RegExp) => void (re.test(text) || fail("no match", text, re)),
};

const FAKE = new URL("./test/fake-yt-dlp.sh", import.meta.url).pathname;
const SITE = "https://wasmvoice.com";
const TITLE = "A fake title — ॐ, 50% & more";
const MiB = 1024 * 1024;

type Helper = { port: number; base: string; home: string; calls: () => Promise<string[][]> };

/** Starts the helper with the fake yt-dlp in a fresh folder; `updatedAt` is the time of the last yt-dlp -U. */
async function withHelper(run: (h: Helper) => Promise<void>, { updatedAt = Date.now() as number | null, selfUpdate = true, infoTimeoutMs = undefined as number | undefined } = {}) {
  const home = await Deno.makeTempDir({ prefix: "wasmvoice-helper-test-" });
  const log = `${home}/calls.log`;
  await Deno.writeTextFile(log, "");
  if (updatedAt !== null) await Deno.writeTextFile(`${home}/updated-at`, String(updatedAt));
  Deno.env.set("WASMVOICE_FAKE_LOG", log);
  const helper = startHelper({ port: 0, dev: false, selfUpdate, ytDlp: FAKE, deno: "/fake/bin/deno", home, infoTimeoutMs });
  const calls = async () =>
    (await Deno.readTextFile(log)).split("\n").filter(Boolean).map((line) => line.split("\x1f").slice(0, -1));
  try {
    await run({ port: helper.port, base: `http://127.0.0.1:${helper.port}`, home, calls });
  } finally {
    await helper.shutdown();
    Deno.env.delete("WASMVOICE_FAKE_LOG");
    await Deno.remove(home, { recursive: true });
  }
}

const post = (base: string, path: string, body: unknown, origin = SITE) =>
  fetch(base + path, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

const exists = (path: string) => Deno.stat(path).then(() => true, () => false);

/** Sends one HTTP/1.1 request as written (fetch sets its own Host) and gives the status code. */
async function rawStatus(port: number, request: string): Promise<number> {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  try {
    await conn.write(new TextEncoder().encode(request));
    const buf = new Uint8Array(4096);
    const n = await conn.read(buf);
    return Number(new TextDecoder().decode(buf.subarray(0, n ?? 0)).split(" ")[1]);
  } finally {
    conn.close();
  }
}

const rawRequest = (method: string, path: string, host: string, body = "") =>
  `${method} ${path} HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${SITE}\r\nContent-Type: application/json\r\n` +
  `Content-Length: ${new TextEncoder().encode(body).length}\r\nConnection: close\r\n\r\n${body}`;

Deno.test("requests from other origins or hosts get 403 and start no yt-dlp", () =>
  withHelper(async ({ port, base, calls }) => {
    const link = JSON.stringify({ url: "https://www.youtube.com/watch?v=x" });
    for (const origin of ["https://example.com", "null", "https://wasmvoice.com.evil.test"]) {
      const status = await fetch(base + "/status", { headers: { origin } });
      assert.equal(status.status, 403, origin);
      assert.equal(await status.text(), "");
      const audio = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=x" }, origin);
      assert.equal(audio.status, 403, origin);
      assert.equal(await audio.text(), "");
    }
    // No Origin at all: Deno's fetch sends none.
    const bare = await fetch(base + "/status");
    assert.equal(bare.status, 403);
    await bare.body?.cancel();
    const preflight = await fetch(base + "/audio", { method: "OPTIONS" });
    assert.equal(preflight.status, 403);
    await preflight.body?.cancel();
    for (const host of [`evil.test:${port}`, `127.0.0.1:1`, "evil.test:47821"]) {
      assert.equal(await rawStatus(port, rawRequest("GET", "/status", host)), 403, host);
      assert.equal(await rawStatus(port, rawRequest("POST", "/audio", host, link)), 403, host);
    }
    assert.deepEqual(await calls(), []);
  }));

Deno.test("a local page that the helper refuses can read why; other sites cannot", () =>
  withHelper(async ({ port, base, calls }) => {
    const local = "http://127.0.0.1:8000";
    const status = await fetch(base + "/status", { headers: { origin: local } });
    assert.equal(status.status, 403);
    assert.equal(status.headers.get("access-control-allow-origin"), local);
    assert.equal(status.headers.get("vary"), "Origin");
    assert.deepEqual(await status.json(), { error: "refused" });
    const audio = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=x" }, local);
    assert.equal(audio.status, 403);
    await audio.body?.cancel();
    for (const origin of ["https://example.com", "null", "https://wasmvoice.com.evil.test"]) {
      const other = await fetch(base + "/status", { headers: { origin } });
      assert.equal(other.status, 403, origin);
      assert.equal(other.headers.get("access-control-allow-origin"), null, origin);
      assert.equal(await other.text(), "", origin);
    }
    const badHost = await rawStatus(port, rawRequest("GET", "/status", "evil.test:47821").replace(SITE, local));
    assert.equal(badHost, 403);
    assert.deepEqual(await calls(), []);
  }));

Deno.test("status answers wasmvoice.com with CORS", () =>
  withHelper(async ({ port, base }) => {
    const preflight = await fetch(base + "/status", {
      method: "OPTIONS",
      headers: { origin: SITE, "access-control-request-method": "GET", "access-control-request-private-network": "true" },
    });
    assert.ok(preflight.ok, String(preflight.status));
    await preflight.body?.cancel();
    assert.equal(preflight.headers.get("access-control-allow-origin"), SITE);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, POST");
    assert.equal(preflight.headers.get("access-control-allow-headers"), "content-type");
    assert.equal(preflight.headers.get("access-control-allow-private-network"), "true");
    assert.equal(preflight.headers.get("vary"), "Origin");

    const status = await fetch(base + "/status", { headers: { origin: "https://test.wasmvoice.com" } });
    assert.equal(status.status, 200);
    assert.equal(status.headers.get("access-control-allow-origin"), "https://test.wasmvoice.com");
    assert.equal(status.headers.get("vary"), "Origin");
    assert.deepEqual(await status.json(), { name: "wasmvoice-helper", version: 2, ytDlp: "2099.01.01" });
    // localhost is the same computer, so it passes the Host check too.
    assert.equal(await rawStatus(port, rawRequest("GET", "/status", `localhost:${port}`)), 200);
  }));

Deno.test("a link streams the audio with its title and length", () =>
  withHelper(async ({ base }) => {
    const r = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=abc" });
    assert.equal(r.status, 200);
    const body = new Uint8Array(await r.arrayBuffer());
    assert.equal(body.length, MiB);
    assert.equal(r.headers.get("content-type"), "audio/webm");
    assert.equal(decodeURIComponent(r.headers.get("x-title") ?? ""), TITLE);
    assert.equal(r.headers.get("x-duration"), "42.5");
    assert.equal(r.headers.get("x-bytes"), String(MiB));
    assert.equal(r.headers.get("access-control-allow-origin"), SITE);
    const exposed = (r.headers.get("access-control-expose-headers") ?? "").split(/,\s*/);
    for (const name of ["X-Title", "X-Duration", "X-Bytes"]) assert.ok(exposed.includes(name), exposed.join());
    // The helper is free again once the audio has arrived.
    const again = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=def" });
    assert.equal(again.status, 200);
    await again.body?.cancel();
  }));

Deno.test("a live video is refused", () =>
  withHelper(async ({ base, calls }) => {
    const r = await post(base, "/audio", { url: "https://www.youtube.com/live" });
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: "live" });
    assert.equal((await calls()).filter((args) => args.includes("-o")).length, 0);
  }));

Deno.test("a link that is not http(s) is refused", () =>
  withHelper(async ({ base, calls }) => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "not a link", 42, undefined]) {
      const r = await post(base, "/audio", { url });
      assert.equal(r.status, 400, String(url));
      assert.deepEqual(await r.json(), { error: "link" });
    }
    const notJson = await fetch(base + "/audio", { method: "POST", headers: { origin: SITE }, body: "{" });
    assert.equal(notJson.status, 400);
    await notJson.body?.cancel();
    assert.deepEqual(await calls(), []);
  }));

Deno.test("a yt-dlp failure before the first byte is 502 with its last line", () =>
  withHelper(async ({ base }) => {
    const info = await post(base, "/audio", { url: "https://www.youtube.com/fail" });
    assert.equal(info.status, 502);
    assert.deepEqual(await info.json(), { error: "yt-dlp", line: "ERROR: [fake] fail: This video is not available" });
    const stream = await post(base, "/audio", { url: "https://www.youtube.com/nobytes" });
    assert.equal(stream.status, 502);
    assert.deepEqual(await stream.json(), { error: "yt-dlp", line: "ERROR: unable to download video data: HTTP Error 403: Forbidden" });
  }));

Deno.test("a yt-dlp failure after the first bytes breaks the body", () =>
  withHelper(async ({ base }) => {
    // Deno.serve itself logs the broken body: one line, "yt-dlp stopped: ERROR: the connection was reset".
    const r = await post(base, "/audio", { url: "https://www.youtube.com/half" });
    assert.equal(r.status, 200);
    let broken = false;
    await r.arrayBuffer().catch(() => (broken = true));
    assert.ok(broken, "the body ended as if whole");
    const again = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=next" });
    assert.equal(again.status, 200);
    await again.body?.cancel();
  }));

Deno.test("a page that stops reading stops yt-dlp and frees the helper", () =>
  withHelper(async ({ base }) => {
    const r = await post(base, "/audio", { url: "https://www.youtube.com/endless" });
    assert.equal(r.status, 200);
    const reader = r.body!.getReader();
    await reader.read();
    await reader.cancel();
    const deadline = Date.now() + 5000;
    for (;;) {
      const next = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=next" });
      await next.body?.cancel();
      if (next.status === 200) break;
      assert.equal(next.status, 409);
      assert.ok(Date.now() < deadline, "the helper stayed busy");
      await new Promise((r) => setTimeout(r, 50));
    }
  }));

Deno.test("a details step past its limit is a yt-dlp failure that names it, and frees the helper", () =>
  withHelper(async ({ base }) => {
    const r = await post(base, "/audio", { url: "https://www.youtube.com/hang" });
    assert.equal(r.status, 502);
    assert.deepEqual(await r.json(), { error: "yt-dlp", line: "timed out after 2 minutes" });
    const next = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=next" });
    assert.equal(next.status, 200);
    await next.body?.cancel();
  }, { infoTimeoutMs: 300 }));

Deno.test("a page that goes away during the details step stops yt-dlp and frees the helper", () =>
  withHelper(async ({ base }) => {
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 200);
    await fetch(base + "/audio", {
      method: "POST", headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ url: "https://www.youtube.com/hang" }), signal: gone.signal,
    }).then((r) => r.body?.cancel(), () => {});
    const deadline = Date.now() + 5000;
    for (;;) {
      const next = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=next" });
      await next.body?.cancel();
      if (next.status === 200) break;
      assert.equal(next.status, 409);
      assert.ok(Date.now() < deadline, "the helper stayed busy");
      await new Promise((r) => setTimeout(r, 50));
    }
  }));

Deno.test("a second download at the same time is busy", () =>
  withHelper(async ({ base, calls }) => {
    const first = post(base, "/audio", { url: "https://www.youtube.com/slow" });
    while (!(await calls()).some((args) => args.includes("-J"))) await new Promise((r) => setTimeout(r, 20));
    const second = await post(base, "/audio", { url: "https://www.youtube.com/watch?v=other" });
    assert.equal(second.status, 409);
    assert.deepEqual(await second.json(), { error: "busy" });
    const done = await first;
    assert.equal(done.status, 200);
    assert.equal((await done.arrayBuffer()).byteLength, MiB);
  }));

Deno.test("the link reaches yt-dlp as one argument after --", () =>
  withHelper(async ({ base, home, calls }) => {
    // A shell would run the harmless canary command ($IFS is a space there); the link is already in href form.
    const canary = `${home}/shell-ran`;
    const link = `https://x.test/a;touch$IFS${canary}`;
    assert.equal(new URL(link).href, link);
    const r = await post(base, "/audio", { url: link });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
    const runs = await calls();
    assert.equal(runs.length, 2);
    for (const args of runs) assert.deepEqual(args.slice(-2), ["--", link]);
    assert.deepEqual(runs[0], ["--ignore-config", "--no-playlist", "--js-runtimes", "deno:/fake/bin/deno", "-J", "--flat-playlist", "--", link]);
    assert.deepEqual(runs[1], ytDlpArgs(link, "/fake/bin/deno"));
    assert.equal(await exists(canary), false);
  }));

Deno.test("a link with a tab or a control character reaches yt-dlp as its normalized href", () =>
  withHelper(async ({ base, calls }) => {
    for (const url of ["h\tttps://x.test/v", "\u0001https://x.test/v", "https:\\\\x.test\\v", " https://x.test/v\n"]) {
      const r = await post(base, "/audio", { url });
      assert.equal(r.status, 200, JSON.stringify(url));
      await r.arrayBuffer();
    }
    const links = (await calls()).map((args) => args.slice(args.indexOf("--") + 1));
    assert.deepEqual(links, Array(8).fill(["https://x.test/v"]));
  }));

Deno.test("a playlist link is refused and downloads nothing", () =>
  withHelper(async ({ base, calls }) => {
    const r = await post(base, "/audio", { url: "https://www.youtube.com/playlist" });
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: "playlist" });
    const runs = await calls();
    assert.equal(runs.length, 1);
    assert.ok(runs[0].includes("-J"));
    assert.ok(runs[0].includes("--flat-playlist"));
    assert.equal(runs.filter((args) => args.includes("-o")).length, 0);
  }));

Deno.test("the start-up update runs yt-dlp -U at most once in 24 hours; the page update runs within the day, but not twice in 10 minutes", async () => {
  const updates = (runs: string[][]) => runs.filter((args) => args.includes("-U")).length;
  // No stamp: the start-up update runs, and the page update right after it is the first of the page, so it runs too.
  await withHelper(async ({ base, calls }) => {
    while (updates(await calls()) === 0) await new Promise((r) => setTimeout(r, 20));
    const r = await post(base, "/update", {});
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ytDlp: "2099.01.01" });
    assert.equal(updates(await calls()), 2);
    const again = await post(base, "/update", {});
    await again.body?.cancel();
    assert.equal(updates(await calls()), 2, "a second page update within 10 minutes ran yt-dlp");
  }, { updatedAt: null });
  // A stamp from a minute ago: the start-up update does nothing, the page update runs once.
  await withHelper(async ({ base, calls }) => {
    assert.equal(updates(await calls()), 0);
    const r = await post(base, "/update", {});
    assert.deepEqual(await r.json(), { ytDlp: "2099.01.01" });
    assert.equal(updates(await calls()), 1);
    const again = await post(base, "/update", {});
    await again.body?.cancel();
    assert.equal(updates(await calls()), 1);
  }, { updatedAt: Date.now() - 60_000 });
  await withHelper(async ({ calls }) => {
    // The day has passed, so the start updates by itself.
    while (updates(await calls()) === 0) await new Promise((r) => setTimeout(r, 20));
  }, { updatedAt: Date.now() - 25 * 3600_000 });
  // A yt-dlp that WASMVOICE_YTDLP names is not the helper's own: no -U, and no file written.
  await withHelper(async ({ base, home, calls }) => {
    const r = await post(base, "/update", {});
    assert.deepEqual(await r.json(), { ytDlp: "2099.01.01" });
    assert.equal(updates(await calls()), 0);
    assert.equal(await exists(`${home}/updated-at`), false);
  }, { updatedAt: null, selfUpdate: false });
});

Deno.test("checkRequest: local pages pass only in dev mode", () => {
  const request = (origin: string, host = "127.0.0.1:47821") => new Request(`http://${host}/status`, { headers: { origin, host } });
  for (const origin of ["http://127.0.0.1:5173", "http://localhost:8000", "http://localhost"]) {
    assert.equal(checkRequest(request(origin))?.status, 403, origin);
    assert.equal(checkRequest(request(origin), { port: 47821, dev: true }), null, origin);
  }
  for (const origin of ["https://127.0.0.1:5173", "http://127.0.0.2:80", "http://localhost.evil.test:80", "http://localhost:80/x"])
    assert.equal(checkRequest(request(origin), { port: 47821, dev: true })?.status, 403, origin);
  assert.equal(checkRequest(request(SITE)), null);
  assert.equal(checkRequest(request(SITE, "localhost:47821")), null);
  assert.equal(checkRequest(request(SITE, "127.0.0.1:47822"))?.status, 403);
});

Deno.test("ytDlpArgs streams the best audio to stdout", () =>
  assert.deepEqual(ytDlpArgs("https://y.test/v", "/d/deno"), [
    "--ignore-config", "--no-playlist", "--js-runtimes", "deno:/d/deno",
    "-f", "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio", "-o", "-", "--", "https://y.test/v",
  ]));

Deno.test("audioFormat picks the format yt-dlp's selector picks", () => {
  const f = (format_id: string, ext: string, vcodec = "none") => ({ format_id, ext, vcodec, acodec: "x" });
  // yt-dlp lists formats from worst to best; bestaudio is the last audio-only one.
  assert.equal(audioFormat([f("249", "webm"), f("251", "webm"), f("140", "m4a")])?.format_id, "251");
  assert.equal(audioFormat([f("139", "m4a"), f("140", "m4a"), f("18", "mp4", "avc1")])?.format_id, "140");
  assert.equal(audioFormat([f("a", "mp3"), f("b", "ogg")])?.format_id, "b");
  assert.equal(audioFormat([f("18", "mp4", "avc1")]), undefined);
});

Deno.test("the paths come from ~/.wasmvoice-helper/bin, and WASMVOICE_YTDLP overrides yt-dlp", () => {
  const env = (values: Record<string, string>) => (name: string) => values[name];
  assert.deepEqual(configFromEnv(env({ HOME: "/h" })), {
    port: 47821, dev: false, selfUpdate: true, home: "/h/.wasmvoice-helper",
    ytDlp: "/h/.wasmvoice-helper/bin/yt-dlp", deno: "/h/.wasmvoice-helper/bin/deno",
  });
  const dev = configFromEnv(env({ HOME: "/h", WASMVOICE_HELPER_DEV: "1", WASMVOICE_YTDLP: "/b/yt-dlp", WASMVOICE_DENO: "/b/deno" }));
  assert.deepEqual([dev.dev, dev.selfUpdate, dev.ytDlp, dev.deno], [true, false, "/b/yt-dlp", "/b/deno"]);
});

Deno.test("install.sh carries the pins of pins.json", async () => {
  const dir = new URL(".", import.meta.url).pathname;
  const pins = JSON.parse(await Deno.readTextFile(dir + "pins.json"));
  const script = await Deno.readTextFile(dir + "install.sh");
  assert.match(script, new RegExp(`^DENO_VERSION=${pins.deno.version}$`, "m"));
  assert.match(script, new RegExp(`^YTDLP_VERSION=${pins.ytDlp.version}$`, "m"));
  for (const platform of ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"]) {
    const block = new RegExp(`${platform}\\)\\s+deno_file=(\\S+)\\s+deno_sha256=(\\S+)\\s+ytdlp_file=(\\S+)\\s+ytdlp_sha256=(\\S+)\\s*;;`).exec(script);
    assert.ok(block, platform);
    const { deno, ytDlp } = { deno: pins.deno.files[platform], ytDlp: pins.ytDlp.files[platform] };
    assert.deepEqual(block.slice(1), [deno.name, deno.sha256, ytDlp.name, ytDlp.sha256], platform);
    for (const sum of [deno.sha256, ytDlp.sha256]) assert.match(sum, /^[0-9a-f]{64}$/);
  }
});

Deno.test("a release run.sh unsets the dev variables, and only a --local one turns dev mode on", async () => {
  const script = await Deno.readTextFile(new URL("./install.sh", import.meta.url));
  // The lines of install.sh that write run.sh, rendered to stdout by sh with a made-up folder; install.sh never runs.
  const block = /^ {2}dev=\n[\s\S]*?cat >"\$dir\/run\.sh" <<EOF\n[\s\S]*?\nEOF$/m.exec(script);
  assert.ok(block, "the run.sh lines of install.sh");
  const render = async (localDir: string) => {
    const lines = `dir=/x/.wasmvoice-helper PORT=47821 local_dir=${localDir}\n` + block[0].replace('cat >"$dir/run.sh"', "cat");
    const out = await new Deno.Command("/bin/sh", { args: ["-c", lines], stdout: "piped", stderr: "piped" }).output();
    assert.equal(out.code, 0, new TextDecoder().decode(out.stderr));
    return new TextDecoder().decode(out.stdout).split("\n");
  };
  const unset = "unset WASMVOICE_HELPER_DEV WASMVOICE_YTDLP WASMVOICE_DENO";
  const release = await render("");
  const dev = await render("/src/helper");
  for (const run of [release, dev]) {
    const exec = run.findIndex((l) => l.startsWith('exec "/x/.wasmvoice-helper/bin/deno"'));
    assert.ok(run.indexOf(unset) >= 0 && run.indexOf(unset) < exec, run.join("\n"));
  }
  assert.ok(!release.join("\n").includes("WASMVOICE_HELPER_DEV=1"), release.join("\n"));
  const on = dev.indexOf("export WASMVOICE_HELPER_DEV=1");
  assert.ok(on > dev.indexOf(unset), dev.join("\n"));
});

Deno.test("the scripts parse as POSIX sh", async () => {
  const dir = new URL(".", import.meta.url).pathname;
  const shells = ["/bin/sh", "/bin/dash"].filter((shell) => {
    try {
      return Deno.statSync(shell).isFile;
    } catch {
      return false;
    }
  });
  for (const shell of shells) {
    for (const file of ["install.sh", "uninstall.sh", "test/fake-yt-dlp.sh"]) {
      const { code, stderr } = await new Deno.Command(shell, { args: ["-n", dir + file], stdout: "null", stderr: "piped" }).output();
      assert.equal(code, 0, `${shell} -n ${file}: ${new TextDecoder().decode(stderr)}`);
    }
  }
});
