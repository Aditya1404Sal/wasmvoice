// The wasmvoice helper: it gets a link's audio with yt-dlp and streams it to the wasmvoice page. It imports nothing.
//   deno run --allow-net=127.0.0.1:47821 --allow-run=<yt-dlp> --allow-read=<home> --allow-write=<home> --allow-env helper.ts

export const PORT = 47821;
const SITES = ["https://wasmvoice.com", "https://test.wasmvoice.com"];
// Local pages, for the browser checks; only with WASMVOICE_HELPER_DEV=1.
const DEV_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/;
const AUDIO = "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio";
const DAY_MS = 24 * 3600_000;
const PAGE_UPDATE_GAP_MS = 10 * 60_000;
const INFO_TIMEOUT_MS = 120_000;
const EXPOSED = "X-Title, X-Duration, X-Bytes";

export interface Config {
  /** 47821; the tests use 0 for a free port */
  port: number;
  /** also answer http://127.0.0.1:<any> and http://localhost:<any> pages */
  dev: boolean;
  /** run yt-dlp -U: only for the install's own yt-dlp, not one that WASMVOICE_YTDLP names */
  selfUpdate: boolean;
  /** the folder of the install: bin/, and the time of the last yt-dlp -U */
  home: string;
  ytDlp: string;
  deno: string;
  /** the limit of the details step (yt-dlp -J); the tests shorten it */
  infoTimeoutMs?: number;
}

export function configFromEnv(env: (name: string) => string | undefined = (name) => Deno.env.get(name)): Config {
  const home = `${env("HOME")}/.wasmvoice-helper`;
  return {
    port: PORT,
    dev: env("WASMVOICE_HELPER_DEV") === "1",
    selfUpdate: env("WASMVOICE_YTDLP") === undefined,
    home,
    ytDlp: env("WASMVOICE_YTDLP") ?? `${home}/bin/yt-dlp`,
    deno: env("WASMVOICE_DENO") ?? `${home}/bin/deno`,
  };
}

/**
 * A 403 with no body unless the request comes from an allowed page to 127.0.0.1 or localhost on our port.
 * A local page that dev mode does not allow gets a readable 403, so it can tell the person why.
 */
export function checkRequest(req: Request, allow: Pick<Config, "port" | "dev"> = { port: PORT, dev: false }): Response | null {
  const host = req.headers.get("host")?.toLowerCase();
  const origin = req.headers.get("origin") ?? "";
  // The Host check stops DNS rebinding: a page on another name that points at 127.0.0.1.
  const hostOk = host === `127.0.0.1:${allow.port}` || host === `localhost:${allow.port}`;
  const originOk = SITES.includes(origin) || (allow.dev && DEV_ORIGIN.test(origin));
  if (hostOk && originOk) return null;
  if (hostOk && !allow.dev && DEV_ORIGIN.test(origin)) {
    return new Response(JSON.stringify({ error: "refused" }), {
      status: 403,
      headers: { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Content-Type": "application/json" },
    });
  }
  return new Response(null, { status: 403 });
}

const common = (deno: string) => ["--ignore-config", "--no-playlist", "--js-runtimes", `deno:${deno}`];
/** yt-dlp's arguments that give the link's facts as JSON; a playlist or channel answers at once, without reading each video. */
export const infoArgs = (url: string, deno: string) => [...common(deno), "-J", "--flat-playlist", "--", url];
/** yt-dlp's arguments that stream the link's best audio to stdout; the link is one argument after `--`. */
export const ytDlpArgs = (url: string, deno: string) => [...common(deno), "-f", AUDIO, "-o", "-", "--", url];

interface Format {
  format_id?: string;
  ext?: string;
  vcodec?: string;
  filesize?: number | null;
  filesize_approx?: number | null;
}

/** The format that yt-dlp's `-f` AUDIO picks: formats run from worst to best, and bestaudio is audio only. */
export function audioFormat(formats: Format[]): Format | undefined {
  const audioOnly = formats.filter((f) => f.vcodec === "none");
  const best = (ext?: string) => audioOnly.filter((f) => !ext || f.ext === ext).at(-1);
  return best("webm") ?? best("m4a") ?? best();
}

const contentType = (ext?: string) =>
  ext === "webm" ? "audio/webm" : ext === "m4a" || ext === "mp4" ? "audio/mp4" : "application/octet-stream";

/** The link of a POST /audio body as its normalized href (the string that was checked), or null unless http(s). */
function linkOf(body: unknown): string | null {
  const url = (body as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return null;
  try {
    const { protocol, href } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? href : null;
  } catch {
    return null;
  }
}

/** The last line that is not empty; yt-dlp's progress ends its lines with \r. */
const lastLine = (text: string) => text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).at(-1) ?? "";

/** The end of a stream as text: enough for the last line, however much yt-dlp writes. */
async function tail(stream: ReadableStream<Uint8Array>, keep = 8192): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) text = (text + decoder.decode(chunk, { stream: true })).slice(-keep);
  return text;
}

/** Runs a program to its end, never through a shell; an abort of `signal` ends it. */
async function run(program: string, args: string[], signal?: AbortSignal): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const out = await new Deno.Command(program, { args, stdin: "null", stdout: "piped", stderr: "piped", signal }).output();
    const text = new TextDecoder();
    return { ok: out.success, stdout: text.decode(out.stdout), stderr: text.decode(out.stderr) };
  } catch (e) {
    return { ok: false, stdout: "", stderr: e instanceof Error ? e.message : String(e) };
  }
}

const json = (status: number, body: unknown, headers: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

export function startHelper(config: Config) {
  const state = {
    busy: false,
    version: null as Promise<string> | null,
    updating: null as Promise<void> | null,
    pageUpdatedAt: 0,
  };

  const readVersion = async () => {
    const out = await run(config.ytDlp, ["--version"]);
    return out.ok ? out.stdout.trim() : "";
  };
  async function version(): Promise<string> {
    const v = await (state.version ??= readVersion());
    if (!v) state.version = null;
    return v;
  }

  async function updateYtDlp(): Promise<void> {
    await run(config.ytDlp, ["-U"]);
    await (state.version = readVersion());
  }
  /** The start-up update: yt-dlp -U at most once in 24 hours; the time is written first, so a restart loop does not repeat it. */
  async function updateOnceADay(): Promise<void> {
    if (!config.selfUpdate) return;
    const stamp = `${config.home}/updated-at`;
    const last = Number(await Deno.readTextFile(stamp).catch(() => "0")) || 0;
    if (Math.abs(Date.now() - last) < DAY_MS) return;
    await Deno.mkdir(config.home, { recursive: true });
    await Deno.writeTextFile(stamp, String(Date.now()));
    await updateYtDlp();
  }
  /** The page's "Update yt-dlp": yt-dlp -U unless a page-asked update ran in the last 10 minutes (kept in memory only). */
  async function updateForPage(): Promise<void> {
    if (!config.selfUpdate || Date.now() - state.pageUpdatedAt < PAGE_UPDATE_GAP_MS) return;
    state.pageUpdatedAt = Date.now();
    await updateYtDlp();
  }
  // One update at a time, whoever asks.
  const guarded = (task: () => Promise<void>) => (state.updating ??= task().catch(() => {}).finally(() => (state.updating = null)));

  async function audio(req: Request, cors: Record<string, string>): Promise<Response> {
    const url = linkOf(await req.json().catch(() => null));
    if (url === null) return json(400, { error: "link" }, cors);
    if (state.busy) return json(409, { error: "busy" }, cors);
    state.busy = true;
    let streaming = false;
    try {
      // A yt-dlp -U may be replacing the program.
      await state.updating;
      // The details step ends with the page, or at its limit.
      const limit = AbortSignal.timeout(config.infoTimeoutMs ?? INFO_TIMEOUT_MS);
      const info = await run(config.ytDlp, infoArgs(url, config.deno), AbortSignal.any([req.signal, limit]));
      if (req.signal.aborted) return new Response(null, { status: 499 });
      if (limit.aborted) return json(502, { error: "yt-dlp", line: "timed out after 2 minutes" }, cors);
      let facts: { _type?: string; title?: string; duration?: number; is_live?: boolean; formats?: Format[] };
      try {
        if (!info.ok) throw new Error();
        facts = JSON.parse(info.stdout);
      } catch {
        return json(502, { error: "yt-dlp", line: lastLine(info.stderr) }, cors);
      }
      // A playlist or channel would stream every video into one body.
      if (facts._type === "playlist") return json(422, { error: "playlist" }, cors);
      if (facts.is_live) return json(422, { error: "live" }, cors);

      const format = audioFormat(facts.formats ?? []);
      const headers: Record<string, string> = {
        ...cors,
        "Access-Control-Expose-Headers": EXPOSED,
        "Content-Type": contentType(format?.ext),
        "X-Title": encodeURIComponent(String(facts.title ?? "")),
      };
      if (Number.isFinite(facts.duration)) headers["X-Duration"] = String(facts.duration);
      const bytes = format?.filesize ?? format?.filesize_approx;
      if (Number.isFinite(bytes)) headers["X-Bytes"] = String(Math.round(bytes!));

      const response = await stream(url, headers, cors, req.signal);
      streaming = response.status === 200;
      return response;
    } finally {
      if (!streaming) state.busy = false;
    }
  }

  /** Streams yt-dlp's stdout as the body once its first bytes come; a failure before them is a 502. */
  async function stream(url: string, headers: Record<string, string>, cors: Record<string, string>, gone: AbortSignal): Promise<Response> {
    let child: Deno.ChildProcess;
    try {
      child = new Deno.Command(config.ytDlp, { args: ytDlpArgs(url, config.deno), stdin: "null", stdout: "piped", stderr: "piped" }).spawn();
    } catch (e) {
      return json(502, { error: "yt-dlp", line: e instanceof Error ? e.message : String(e) }, cors);
    }
    const errors = tail(child.stderr);
    const reader = child.stdout.getReader();
    const ended = () => Promise.all([child.status, errors]);
    // A page that goes away before the first bytes ends the child; after them, the body's cancel does.
    const stop = () => { try { child.kill("SIGTERM"); } catch { /* it has ended */ } };
    gone.addEventListener("abort", stop, { once: true });
    const first = await reader.read().finally(() => gone.removeEventListener("abort", stop));
    if (first.done) {
      const [, err] = await ended();
      return json(502, { error: "yt-dlp", line: lastLine(err) }, cors);
    }
    const release = () => (state.busy = false);
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first.value);
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (cancelled) return;
        if (!done) return controller.enqueue(value);
        const [status, err] = await ended();
        release();
        if (cancelled) return;
        // A failure after the first bytes breaks the body, so the page does not take a part for the whole.
        if (status.success) return controller.close();
        // Deno.serve logs the error; one line, with no stack.
        const error = new Error(`yt-dlp stopped: ${lastLine(err)}`);
        error.stack = error.message;
        controller.error(error);
      },
      async cancel() {
        cancelled = true;
        try {
          child.kill("SIGTERM");
        } catch { /* it has ended */ }
        await reader.cancel().catch(() => {});
        await ended();
        release();
      },
    });
    return new Response(body, { status: 200, headers });
  }

  async function handle(req: Request): Promise<Response> {
    const refused = checkRequest(req, { port: server.addr.port, dev: config.dev });
    if (refused) return refused;
    const cors = { "Access-Control-Allow-Origin": req.headers.get("origin")!, Vary: "Origin" };
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET, POST",
          "Access-Control-Allow-Headers": "content-type",
          "Access-Control-Allow-Private-Network": "true",
        },
      });
    }
    const route = `${req.method} ${new URL(req.url).pathname}`;
    if (route === "GET /status") return json(200, { name: "wasmvoice-helper", version: 2, ytDlp: await version() }, cors);
    if (route === "POST /audio") return await audio(req, cors);
    if (route === "POST /update") {
      await guarded(updateForPage);
      return json(200, { ytDlp: await version() }, cors);
    }
    return new Response(null, { status: 404, headers: cors });
  }

  const server = Deno.serve({ hostname: "127.0.0.1", port: config.port, onListen() {} }, handle);
  guarded(updateOnceADay);
  return {
    port: server.addr.port,
    async shutdown() {
      await server.shutdown();
      await state.updating;
    },
  };
}

if (import.meta.main) {
  const config = configFromEnv();
  const helper = startHelper(config);
  console.log(`wasmvoice helper on http://127.0.0.1:${helper.port}${config.dev ? " (dev: local pages too)" : ""}`);
}
