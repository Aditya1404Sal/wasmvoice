#!/bin/bash
# Runs wrangler from deploy/ with the token and account id of the Cloudflare env file (never printed).
#   wr.sh --config <file> <wrangler args...>
# Refuses (exit 2, before it reads the env file) unless the config's name is wasmvoice or wasmvoice-test.
# WASMVOICE_CF_ENV: the env file (default ~/.config/wasmvoice/cloudflare.env). WRANGLER_BIN: the wrangler executable.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
[ "${1:-}" = "--config" ] && [ -n "${2:-}" ] || { echo "wr.sh: --config <file> comes first" >&2; exit 2; }
cfg=$2
[ -f "$cfg" ] || { echo "wr.sh: no such config" >&2; exit 2; }
cfg=$(cd "$(dirname "$cfg")" && pwd)/$(basename "$cfg")
name=$(sed -n 's/^[[:space:]]*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$cfg" | head -1)
case "$name" in
  wasmvoice | wasmvoice-test) ;;
  *) echo "wr.sh: refusing the Worker name '$name'" >&2; exit 2 ;;
esac
shift 2
F=${WASMVOICE_CF_ENV:-$HOME/.config/wasmvoice/cloudflare.env}
[ -f "$F" ] || { echo "wr.sh: the Cloudflare env file is missing" >&2; exit 3; }
val() { sed -n "s/^$1=//p" "$F" | head -1 | tr -d '[:space:]'; }
CLOUDFLARE_API_TOKEN=$(val CLOUDFLARE_API_TOKEN) CLOUDFLARE_ACCOUNT_ID=$(val CLOUDFLARE_ACCOUNT_ID)
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID WRANGLER_SEND_METRICS=false
cd "$here"
exec "${WRANGLER_BIN:-$HOME/Desktop/android-unkernel/tools/wrangler/node_modules/.bin/wrangler}" "$@" --config "$cfg"
