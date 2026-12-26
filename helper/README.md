# The wasmvoice helper

A page cannot open network connections of its own, so a YouTube link in the Transcribe tab goes to a small helper on your computer. The helper downloads the audio with [yt-dlp](https://github.com/yt-dlp/yt-dlp), through your own internet connection, and streams it to the page. Nothing goes through a wasmvoice server. The helper is optional: a file that you drop in the tab needs no helper.

The helper is one TypeScript file, [helper.ts](helper.ts), that [Deno](https://deno.com) runs. It imports nothing.

## Install

```sh
curl -fsSL https://github.com/Aditya1404Sal/wasmvoice/releases/download/helper-v2/install.sh | sh
```

[install.sh](install.sh) needs no admin password, and it refuses to run with `sudo`. It needs `curl`, `unzip` and `shasum` or `sha256sum`. It works on Mac and Linux, x86_64 and arm64. It installs these in `~/.wasmvoice-helper`:

- `bin/deno`: the official Deno release from GitHub.
- `bin/yt-dlp`: the official yt-dlp release from GitHub (`yt-dlp_macos`, `yt-dlp_linux` or `yt-dlp_linux_aarch64`).
- `helper.ts` and `uninstall.sh`, from the same release as `install.sh`, checked against the release's `SHA256SUMS`.
- `run.sh`, which starts the helper with only the Deno permissions it needs: listen on `127.0.0.1:47821`, run `bin/yt-dlp`, and read and write in `~/.wasmvoice-helper`.

Deno and yt-dlp are pinned by version and sha256 in [pins.json](pins.json). The script refuses a download that does not match its sha256.

The helper starts at once, and again at each login:

- Mac: a launchd agent, `~/Library/LaunchAgents/com.wasmvoice.helper.plist`.
- Linux: a systemd user service, `~/.config/systemd/user/wasmvoice-helper.service`.
- Linux without systemd: a `nohup` start. The script prints the line that starts the helper again after a restart.

Its log is `~/.wasmvoice-helper/helper.log`. Deno and yt-dlp keep their caches in the same folder.

## Remove

```sh
sh ~/.wasmvoice-helper/uninstall.sh
```

It stops the helper, removes the login service and deletes `~/.wasmvoice-helper`.

## Safety

- It listens on `127.0.0.1:47821` only, so other computers cannot reach it.
- It answers only pages from `https://wasmvoice.com` and `https://test.wasmvoice.com` (the `Origin` header), and only when the `Host` header is `127.0.0.1:47821` or `localhost:47821`. This stops other sites and DNS rebinding. Anything else gets 403 with no body, and nothing runs. One case gets a readable answer: a local page (the `Host` right, the `Origin` a local page) while dev mode is off gets `403 {"error":"refused"}` with `Access-Control-Allow-Origin`, so the page can say the helper did not accept it. A page served from your own computer needs a `--local` install (dev mode); the release line does not accept local pages.
- It accepts only `http:` and `https:` links. The link goes to yt-dlp as its normalized form (the URL's `href`, the string that was checked), as one argument after `--`, never through a shell. yt-dlp runs with `--ignore-config` and `--no-playlist`, and a playlist or channel link is refused.
- `run.sh` unsets `WASMVOICE_HELPER_DEV`, `WASMVOICE_YTDLP` and `WASMVOICE_DENO`, so the environment cannot turn on dev mode or swap the programs. Only a `--local` install turns dev mode on.
- It runs one download at a time.

## Protocol

| Request | Answer |
| --- | --- |
| `OPTIONS` any path | The CORS preflight: `Access-Control-Allow-Origin: <origin>`, `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: content-type`, `Access-Control-Allow-Private-Network: true`, `Vary: Origin`. |
| `GET /status` | `200 {"name":"wasmvoice-helper","version":2,"ytDlp":"<yt-dlp --version>"}` |
| `POST /audio` with `{"url":"<http(s) link>"}` | `200`, the audio as the body. `Content-Type` is `audio/webm` or `audio/mp4` (YouTube gives one of these; another format is `application/octet-stream`). `X-Title` (the title, URI-encoded), `X-Duration` (seconds) and `X-Bytes` (the size, when yt-dlp knows it) are named in `Access-Control-Expose-Headers`. |
| | `400 {"error":"link"}`: not an `http:` or `https:` link. |
| | `409 {"error":"busy"}`: another download runs. |
| | `422 {"error":"playlist"}`: a playlist or channel link (yt-dlp's `-J` gives `_type` `playlist`). Nothing is downloaded. |
| | `422 {"error":"live"}`: a live video. |
| | `502 {"error":"yt-dlp","line":"<its last stderr line>"}`: yt-dlp failed before the first byte. A failure after it breaks the body, so the page sees an incomplete download. The details step (`yt-dlp -J`) has a limit of 2 minutes: past it the answer is `502 {"error":"yt-dlp","line":"timed out after 2 minutes"}`. |
| | `499`, no body: the page went away (it cancelled the request) before the answer. |
| `POST /update` | Runs `yt-dlp -U`, at most once in 24 hours. The helper also runs it when it starts. `200 {"ytDlp":"<version>"}` |

The helper first runs `yt-dlp -J` for the title, the length and whether the video is live. Then it streams `yt-dlp -f "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio" -o -`. Both also get `--js-runtimes deno:<bin/deno>`, because yt-dlp needs a JavaScript runtime for YouTube.

## Develop

The tests start the helper on a free port with a fake yt-dlp ([test/fake-yt-dlp.sh](test/fake-yt-dlp.sh)):

```sh
deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/
```

To run the helper from the repo, with your own yt-dlp and Deno:

```sh
WASMVOICE_HELPER_DEV=1 WASMVOICE_YTDLP="$(command -v yt-dlp)" WASMVOICE_DENO="$(command -v deno)" \
  deno run --allow-net=127.0.0.1:47821 --allow-run --allow-read --allow-write --allow-env helper/helper.ts
```

A yt-dlp that `WASMVOICE_YTDLP` names is yours to update: the helper runs no `yt-dlp -U` on it and writes no file.

`WASMVOICE_HELPER_DEV=1` also lets pages from `http://127.0.0.1:<any>` and `http://localhost:<any>` in, for the browser checks:

```sh
WASMVOICE_HELPER=1 npm run check -- --only stage-7
```

`sh helper/install.sh --local helper/` is a dev install: it takes `helper.ts` and `uninstall.sh` from the folder instead of the release, and it starts the helper with `WASMVOICE_HELPER_DEV=1`. Deno and yt-dlp still come from their releases.

## Release

A release `helper-v<n>` holds `install.sh`, `uninstall.sh`, `helper.ts` and `SHA256SUMS`. `install.sh` names its own release in `RELEASE_URL`.

```sh
cd helper && shasum -a 256 install.sh uninstall.sh helper.ts > SHA256SUMS
```

To move to newer Deno or yt-dlp, change [pins.json](pins.json) and the same values in `install.sh`. Take each sha256 from the release's own checksum file (`<zip>.sha256sum` for Deno, `SHA2-256SUMS` for yt-dlp). The helper tests check that the two files agree.
