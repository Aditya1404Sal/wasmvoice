// Local dev server for site/. Sends the headers that cross-origin isolation needs.
import http from "node:http";
import { pipeline } from "node:stream";
import { createReadStream, statSync } from "node:fs";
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

/** @param {{ root: string, mirrorDir?: string }} opts */
export function createServer({ root, mirrorDir }) {
  const rootDir = resolve(root);
  const mirror = mirrorDir ? resolve(mirrorDir) : null;

  /** Map a URL path to a file path inside its base folder, or null if it escapes. */
  function locate(pathname) {
    let base = rootDir;
    let rel = pathname;
    if (mirror && rel.startsWith("/hf-mirror/")) {
      base = mirror;
      rel = rel.slice("/hf-mirror".length);
    }
    const full = resolve(join(base, rel));
    if (full !== base && !full.startsWith(base + sep)) return null;
    return full;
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

    let file = locate(pathname);
    if (!file) return fail(403);
    let st;
    try {
      st = statSync(file);
      if (st.isDirectory()) { file = join(file, "index.html"); st = statSync(file); }
    } catch { return fail(404); }
    if (!st.isFile()) return fail(404);

    headers["Content-Type"] = TYPES[extname(file)] ?? "application/octet-stream";
    headers["Accept-Ranges"] = "bytes";
    let start = 0, end = st.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (m && (m[1] || m[2])) {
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
    pipeline(createReadStream(file, { start, end }), res, () => {});
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const port = Number(opt("--port") ?? 8590);
  const root = fileURLToPath(new URL("../site", import.meta.url));
  createServer({ root, mirrorDir: opt("--mirror") }).listen(port, "127.0.0.1", () => {
    console.log(`wasmvoice: http://127.0.0.1:${port}/`);
  });
}
