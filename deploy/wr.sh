#!/bin/bash
# The closed wrapper around wrangler (logic in wr.mjs). Exactly these forms:
#   wr.sh deploy test | deploy live | versions test | versions live
# Any other form exits 2. Tracing is off and SHELLOPTS / BASH_ENV are dropped, so the token cannot be traced out.
{ set +x; } 2>/dev/null
set -euo pipefail
exec env -u SHELLOPTS -u BASH_ENV node "$(dirname "$0")/wr.mjs" "$@"
