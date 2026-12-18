#!/bin/bash
# Run on macOS after npm ci. Package tracked application files and the
# locked browser integration only. Keep all user data outside the bundle.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=$(node -p 'require("./package.json").version')
out=${1:-"$PWD/dist"}
cache=${SNAPIN_NODE_CACHE:-"$HOME/Library/Caches/SnapinCanvas"}
mkdir -p "$out" "$cache"
out=$(cd "$out" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export COPYFILE_DISABLE=1
node -e 'const lock=require("./package-lock.json");if(require("playwright-core/package.json").version!==lock.packages["node_modules/playwright-core"].version) process.exit(1)'
for cpu in arm64 x64; do
  case "$cpu" in
    arm64) digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    x64) digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  esac
  node=node-v24.24.0-darwin-$cpu
  if [[ ! -f "$cache/$node.tar.gz" ]]; then
    curl --proto '=https' -fSL "https://nodejs.org/dist/v24.24.0/$node.tar.gz" -o "$cache/$node.tar.gz"
  fi
  echo "$digest  $cache/$node.tar.gz" | shasum -a 256 -c -
  label=Snapin-Canvas-$version-macOS-$cpu
  app="$work/$label/app"
  mkdir -p "$app/runtime" "$app/node_modules"
  git archive HEAD -- src assets scripts/*.py scripts/*.swift server.mjs 打开画布.command package.json package-lock.json LICENSE THIRD_PARTY_NOTICES.md SECURITY.md | tar -xf - -C "$app"
  cp -R node_modules/playwright-core "$app/node_modules/"
  tar -xzf "$cache/$node.tar.gz" --strip-components 1 -C "$app/runtime" "$node/bin/node" "$node/LICENSE"
  cp scripts/macos/install.command "$work/$label/Install Snapin Canvas.command"
  chmod +x "$work/$label/Install Snapin Canvas.command" "$app/打开画布.command" "$app/runtime/bin/node"
  (cd "$work" && zip -Xqr "$label.zip" "$label" -x '*/.DS_Store' '*/._*')
  mv "$work/$label.zip" "$out/"
done
(cd "$out" && shasum -a 256 "Snapin-Canvas-$version-macOS-arm64.zip" "Snapin-Canvas-$version-macOS-x64.zip" > SHA256SUMS.txt)
