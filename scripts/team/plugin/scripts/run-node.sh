#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
bundled='/Applications/ChatGPT.app/Contents/Resources/node'
if [[ -x "$bundled" ]]; then
  exec "$bundled" "$@"
fi
exec node "$@"
