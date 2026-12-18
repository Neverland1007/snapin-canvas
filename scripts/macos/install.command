#!/bin/zsh
set -eu
umask 077
cd "${0:A:h}"
root="$HOME/Library/Application Support/Snapin Canvas"
launcher="$HOME/Applications/Snapin Canvas.command"
mkdir -p "$root/versions" "$HOME/Applications"
if [[ -e "$launcher" || -L "$launcher" ]]; then
  if [[ ! -f "$launcher" || -L "$launcher" ]] || ! grep -qx '# Snapin Canvas managed launcher' "$launcher"; then
    print -u2 "已有同名文件，未覆盖。Existing launcher was left untouched: $launcher"
    exit 1
  fi
fi
version=$(./app/runtime/bin/node -p 'require("./app/package.json").version')
[[ "$version" == <->.<->.<-> ]] || exit 1
destination="$root/versions/$version"
if [[ ! -d "$destination" ]]; then
  staging=$(mktemp -d "$root/versions/.install-XXXXXXXX")
  /usr/bin/ditto --norsrc ./app "$staging"
  (cd "$staging" && ./runtime/bin/node -e 'require("playwright-core")' && test -x 打开画布.command)
  mv "$staging" "$destination"
fi
[[ -x "$destination/runtime/bin/node" && -x "$destination/打开画布.command" ]] || exit 1
next=$(mktemp "$HOME/Applications/.snapin-launch-XXXXXXXX")
cat > "$next" <<'LAUNCH'
#!/bin/zsh
# Snapin Canvas managed launcher
set -eu
umask 077
root="$HOME/Library/Application Support/Snapin Canvas"
export BOARD_PROJECT_DIR="$root/Data/工程"
export BOARD_UPLOAD_DIR="$root/Data/上传图片"
export BOARD_COACH_DIR="$root/Data/创作洞察"
export BOARD_WORKSPACE="$root/Data/工作区"
export BOARD_PORT="${BOARD_PORT:-46289}"
mkdir -p "$BOARD_WORKSPACE"
if [[ -z "${BOARD_CODEX:-}" && ! -x /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex ]]; then
  if command -v codex >/dev/null; then export BOARD_CODEX="$(command -v codex)"; fi
fi
LAUNCH
print -r -- 'exec "$root/versions/'"$version"'/打开画布.command"' >> "$next"
chmod 700 "$next"
mv -f "$next" "$launcher"
print "Snapin Canvas $version 已安装。Installed launcher: $launcher"
exec "$launcher"
