#!/bin/zsh
cd "${0:A:h}" || exit 1
runtime="$PWD/runtime/bin/node"
if [[ ! -x "$runtime" ]]; then
  runtime=/Applications/ChatGPT.app/Contents/Resources/node
fi
if [[ ! -x "$runtime" ]]; then
  runtime="$(command -v node)"
fi
if [[ ! -x "$runtime" ]]; then
  print "请先安装 Node.js 或打开本机 Codex。"
  read -k 1
  exit 1
fi
board_url="http://127.0.0.1:${BOARD_PORT:-46287}"
expected="$("$runtime" --input-type=module -e "import {boardStorage} from './src/coach/profile.mjs'; console.log(boardStorage(process.cwd()).storageScope)")" || exit 1
open_matching_canvas() {
  local info
  info="$(curl -fsS --max-time 2 "$board_url/api/session")" || return 1
  if [[ "$info" != *"\"storageScope\":\"$expected\""* ]]; then
    print "这个端口已有其他画布服务。请更换 BOARD_PORT 或关闭旧服务后再打开。"
    exit 1
  fi
  if [[ "${BOARD_NO_OPEN:-0}" == 1 ]]; then
    print "$board_url"
  else
    open "$board_url"
  fi
}
if open_matching_canvas 2>/dev/null; then
  exit 0
fi
"$runtime" server.mjs &
board_pid=$!
trap 'kill "$board_pid" 2>/dev/null' EXIT
for attempt in {1..30}; do
  if open_matching_canvas 2>/dev/null; then break; fi
  sleep 0.2
done
wait "$board_pid"
