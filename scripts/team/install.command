#!/bin/zsh
set -euo pipefail
umask 077
bundle="${0:A:h}"
cli='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
if [[ ! -x "$cli" ]]; then
  cli="$(command -v codex)" || { print -u2 '请先安装并登录 ChatGPT 桌面端的 Codex。'; exit 1; }
fi
# Never signal a running board. Pre-update launchers have no safe drain API.
/bin/bash "$bundle/plugins/project-canvas/scripts/run-node.sh" ./scripts/launch-board.mjs --check-install
if result=$("$cli" plugin marketplace add "$bundle" 2>&1); then
  print -r -- "$result"
elif [[ "$result" == *"marketplace 'project-canvas-team' is already added from a different source"* ]]; then
  "$cli" plugin marketplace remove project-canvas-team
  "$cli" plugin marketplace add "$bundle"
else
  print -u2 -r -- "$result"
  exit 1
fi
"$cli" plugin add project-canvas@project-canvas-team
print '已安装团队版启动器。请保留此文件夹，重启 ChatGPT 后在 Codex 中发送「打开项目画布」。'
