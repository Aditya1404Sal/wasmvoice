#!/bin/sh
# Installs the wasmvoice helper in ~/.wasmvoice-helper and starts it now and at each login (see helper/README.md).
#   curl -fsSL <release>/install.sh | sh, or a dev install from a folder: sh install.sh --local <dir>
set -eu

RELEASE_URL=https://github.com/Aditya1404Sal/wasmvoice/releases/download/helper-v1
PORT=47821
LABEL=com.wasmvoice.helper
UNIT=wasmvoice-helper.service
DENO_VERSION=v2.9.10
YTDLP_VERSION=2026.12.12

say() { printf '%s\n' "$*"; }
fail() {
  say "$*" >&2
  exit 1
}
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# The whole script is one function, so a download cut short runs nothing.
main() {
  local_dir=
  case ${1-} in
    "") ;;
    --local)
      [ -n "${2-}" ] || fail "Usage: sh install.sh --local <dir>"
      local_dir=$(cd "$2" && pwd) || fail "No folder $2"
      ;;
    *) fail "Usage: sh install.sh [--local <dir>]" ;;
  esac

  [ "$(id -u)" != 0 ] || fail "Run this without sudo. The helper installs in your own folder."
  for tool in curl unzip; do
    command -v "$tool" >/dev/null 2>&1 || fail "This needs $tool. Install it, then run the line again."
  done
  if command -v sha256sum >/dev/null 2>&1; then
    sum_tool="sha256sum"
  elif command -v shasum >/dev/null 2>&1; then
    sum_tool="shasum -a 256"
  else
    fail "This needs shasum or sha256sum. Install one, then run the line again."
  fi

  os=$(uname -s)
  case $os-$(uname -m) in
    Darwin-arm64) platform=darwin-arm64 ;;
    Darwin-x86_64) platform=darwin-x64 ;;
    Linux-x86_64) platform=linux-x64 ;;
    Linux-aarch64 | Linux-arm64) platform=linux-arm64 ;;
    *) fail "The helper runs on Mac and Linux (x86_64 or arm64), not on $os $(uname -m)." ;;
  esac
  # The pins of helper/pins.json.
  case $platform in
    darwin-arm64)
      deno_file=deno-aarch64-apple-darwin.zip
      deno_sha256=ca251cc3a3e5372d6e3e45fe897f618b85b810996d23397d5c07c2581e7d0b85
      ytdlp_file=yt-dlp_macos
      ytdlp_sha256=1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619 ;;
    darwin-x64)
      deno_file=deno-x86_64-apple-darwin.zip
      deno_sha256=23cf3f22b41bed39eb3b417f75420125241a6813f82d2e13c582b3d7da54f26c
      ytdlp_file=yt-dlp_macos
      ytdlp_sha256=1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619 ;;
    linux-x64)
      deno_file=deno-x86_64-unknown-linux-gnu.zip
      deno_sha256=8ce63c0f2940d01c56d01c24669876398f2308ace98791f0648e882e09cb2b63
      ytdlp_file=yt-dlp_linux
      ytdlp_sha256=57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a ;;
    linux-arm64)
      deno_file=deno-aarch64-unknown-linux-gnu.zip
      deno_sha256=1bd35139f9c0834e9b79d251584109cbe645954262f6378de313dae527d98e2c
      ytdlp_file=yt-dlp_linux_aarch64
      ytdlp_sha256=13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a ;;
  esac

  dir=$HOME/.wasmvoice-helper
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/wasmvoice-helper.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' INT TERM
  fetch() { curl -fsSL --retry 3 -o "$2" "$1" || fail "Could not download $1"; }
  verify() {
    [ "$($sum_tool "$1" | cut -d' ' -f1)" = "$2" ] || fail "$3 does not match its sha256. Nothing was installed."
  }

  say "Downloading Deno $DENO_VERSION and yt-dlp $YTDLP_VERSION..."
  fetch "https://github.com/denoland/deno/releases/download/$DENO_VERSION/$deno_file" "$tmp/deno.zip"
  verify "$tmp/deno.zip" "$deno_sha256" "$deno_file"
  unzip -q -o "$tmp/deno.zip" -d "$tmp/deno"
  fetch "https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP_VERSION/$ytdlp_file" "$tmp/yt-dlp"
  verify "$tmp/yt-dlp" "$ytdlp_sha256" "$ytdlp_file"
  if [ -n "$local_dir" ]; then
    for f in helper.ts uninstall.sh; do cp "$local_dir/$f" "$tmp/$f" || fail "No $f in $local_dir"; done
  else
    fetch "$RELEASE_URL/SHA256SUMS" "$tmp/SHA256SUMS"
    for f in helper.ts uninstall.sh; do
      fetch "$RELEASE_URL/$f" "$tmp/$f"
      want=$(awk -v f="$f" '$2 == f { print $1 }' "$tmp/SHA256SUMS")
      [ -n "$want" ] || fail "The release's SHA256SUMS does not list $f."
      verify "$tmp/$f" "$want" "$f"
    done
  fi

  # A helper from an earlier install stops and goes first.
  if [ -f "$dir/uninstall.sh" ]; then sh "$dir/uninstall.sh" >/dev/null 2>&1 || true; fi
  mkdir -p "$dir/bin"
  mv -f "$tmp/deno/deno" "$dir/bin/deno"
  mv -f "$tmp/yt-dlp" "$dir/bin/yt-dlp"
  mv -f "$tmp/helper.ts" "$dir/helper.ts"
  mv -f "$tmp/uninstall.sh" "$dir/uninstall.sh"
  chmod 755 "$dir/bin/deno" "$dir/bin/yt-dlp"

  # Deno and yt-dlp keep their caches in the folder, so the uninstall removes them too. Only --local turns dev mode on.
  dev=
  [ -z "$local_dir" ] || dev="export WASMVOICE_HELPER_DEV=1"
  cat >"$dir/run.sh" <<EOF
#!/bin/sh
# Starts the wasmvoice helper. Written by install.sh.
export DENO_DIR="$dir/deno-dir" XDG_CACHE_HOME="$dir/cache" DENO_NO_UPDATE_CHECK=1
unset WASMVOICE_HELPER_DEV WASMVOICE_YTDLP WASMVOICE_DENO
$dev
exec >>"$dir/helper.log" 2>&1
exec "$dir/bin/deno" run --no-prompt --allow-net=127.0.0.1:$PORT --allow-run="$dir/bin/yt-dlp" \\
  --allow-read="$dir" --allow-write="$dir" --allow-env=HOME,WASMVOICE_HELPER_DEV,WASMVOICE_YTDLP,WASMVOICE_DENO \\
  "$dir/helper.ts"
EOF

  again=
  if [ "$os" = Darwin ]; then
    agents=$HOME/Library/LaunchAgents
    mkdir -p "$agents"
    cat >"$agents/$LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$(xml "$dir/run.sh")</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
EOF
    # Right after a bootout, launchd can refuse a bootstrap for a moment.
    i=0
    until launchctl bootstrap "gui/$(id -u)" "$agents/$LABEL.plist" 2>/dev/null; do
      i=$((i + 1))
      [ "$i" -lt 5 ] || fail "launchctl could not start the helper."
      sleep 1
    done
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    units=$HOME/.config/systemd/user
    mkdir -p "$units"
    cat >"$units/$UNIT" <<EOF
[Unit]
Description=wasmvoice helper (gets a link's audio with yt-dlp for wasmvoice.com)

[Service]
ExecStart=/bin/sh "$dir/run.sh"
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now "$UNIT" || fail "systemctl could not start the helper."
  else
    nohup sh "$dir/run.sh" >/dev/null 2>&1 </dev/null &
    echo $! >"$dir/helper.pid"
    again="After a restart, start it again with: nohup sh \"$dir/run.sh\" >/dev/null 2>&1 &"
  fi

  i=0
  until curl -fsS -o /dev/null -H "Origin: https://wasmvoice.com" "http://127.0.0.1:$PORT/status" 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || fail "The helper did not start. See $dir/helper.log"
    sleep 1
  done
  [ -z "$again" ] || say "$again"
  say "The helper is running. Go back to wasmvoice.com."
}

main "$@"
