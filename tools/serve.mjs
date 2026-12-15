// Local dev server for site/. Sends the headers that cross-origin isolation needs.
import http from "node:http";
import { pipeline } from "node:stream";
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".m4a": "audio/mp4",
};

/** @param {{ root: string, mirrorDir?: string, log?: (line: string) => void }} opts */
export function createServer({ root, mirrorDir, log = (line) => console.error(line) }) {
  const rootDir = resolve(root);
  const mirror = mirrorDir ? resolve(mirrorDir) : null;

  const inside = (path, base) => path === base || path.startsWith(base + sep);
  /** Map a URL path to a file path inside its base folder, or null if it escapes. */
  function locate(pathname) {
    let base = rootDir;
    let rel = pathname;
    if (mirror && rel.startsWith("/hf-mirror/")) {
      base = mirror;
      rel = rel.slice("/hf-mirror".length);
    }
    const full = resolve(join(base, rel));
    return inside(full, base) ? { base, full } : null;
  }

  return http.createServer((req, res) => {
    const headers = {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": "no-store",
    };
    const fail = (code) => { res.writeHead(code, headers); res.end(); };

    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, "http://x").pathname); }
    catch { return fail(400); }
    // The raw URL may hold ".." that URL parsing removes; refuse it before that.
    if (req.url.split("?")[0].split("/").includes("..")) return fail(403);

    const found = locate(pathname);
    if (!found) return fail(403);
    let file = found.full;
    let st;
    try {
      st = statSync(file);
      if (st.isDirectory()) { file = join(file, "index.html"); st = statSync(file); }
      // A symlink may point outside its folder: compare the real paths.
      if (!inside(realpathSync(file), realpathSync(found.base))) return fail(403);
    } catch { return fail(404); }
    if (!st.isFile()) return fail(404);

    headers["Content-Type"] = TYPES[extname(file)] ?? "application/octet-stream";
    headers["Accept-Ranges"] = "bytes";
    let start = 0, end = st.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    // A range whose end is before its start is invalid, so it is ignored (RFC 9110 14.2): the whole file.
    if (m && (m[1] || m[2]) && !(m[1] && m[2] && Number(m[2]) < Number(m[1]))) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
      else { start = Math.max(0, st.size - Number(m[2])); }
      if (start > end) {
        res.writeHead(416, { ...headers, "Content-Range": `bytes */${st.size}` });
        return res.end();
      }
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    }
    headers["Content-Length"] = st.size === 0 ? 0 : end - start + 1;
    res.writeHead(status, headers);
    if (req.method === "HEAD" || st.size === 0) return res.end();
    pipeline(createReadStream(file, { start, end }), res, (error) => {
      // A client that leaves early is no read error.
      if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") log(`serve: ${file}: ${error.code ?? error.message}`);
    });
  });
}

const REPO = fileURLToPath(new URL("../", import.meta.url));

const USAGE = "usage: node tools/serve.mjs [--port 8590] [--mirror <dir>] [--staged]";

/**
 * --staged serves the deploy folder that deploy/stage-site.mjs makes (it adds /source/ and the Kokoro README).
 * @param {string[]} argv @returns {{ port: number, mirrorDir?: string, root: string }}
 */
export function parseServeArgs(argv, { repo = REPO } = {}) {
  const options = { port: 8590, mirrorDir: undefined, root: join(repo, "site") };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${name} needs a value`);
      return v;
    };
    if (name === "--port") {
      const v = value();
      if (!/^\d+$/.test(v) || Number(v) > 65535) throw new Error(`--port ${v} is not a port number`);
      options.port = Number(v);
    } else if (name === "--mirror") options.mirrorDir = value();
    else if (name === "--staged") options.root = join(repo, ".deploy/site");
    else throw new Error(`unknown option ${name}`);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let options;
  try { options = parseServeArgs(process.argv.slice(2)); } catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
  const { port, mirrorDir, root } = options;
  if (!existsSync(root)) { console.error(`${root} does not exist; run node deploy/stage-site.mjs test first`); process.exit(2); }
  const server = createServer({ root, mirrorDir });
  server.listen(port, "127.0.0.1", () => {
    console.log(`wasmvoice: http://127.0.0.1:${server.address().port}/${root.endsWith(".deploy/site") ? " (the staged deploy folder)" : ""}`);
  });
}
