#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
runtime='/Applications/ChatGPT.app/Contents/Resources/node'
if [[ ! -x "$runtime" ]]; then
  runtime="$(command -v node)" || { print -u2 '请先安装 ChatGPT 桌面端或 Node.js 24。'; exit 1; }
fi
if [[ "${0:t}" == '修复个人版更新.command' ]]; then
  folder=$(/usr/bin/osascript -e 'POSIX path of (choose folder with prompt "选择含有「打开画布.command」的个人画板目录")')
  exec "$runtime" ./repair.mjs --personal "$folder"
else
  exec "$runtime" ./repair.mjs --team
fi
