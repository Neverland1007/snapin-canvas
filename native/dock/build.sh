#!/bin/bash
# Build on a Mac. Packaging (including on Linux) only copies the universal executable.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=src/backend/dock/SnapinLauncher
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export LC_ALL=C
for arch in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -O -whole-module-optimization -parse-as-library \
    -module-name SnapinLauncher -target "$arch-apple-macos13.0" \
    -file-prefix-map "$PWD"=. -import-objc-header native/dock/PixelPack.h \
    native/dock/*.swift -o "$tmp/$arch"
done
xcrun lipo -create "$tmp/arm64" "$tmp/x86_64" -output "$tmp/SnapinLauncher"
archs=$(xcrun lipo -archs "$tmp/SnapinLauncher")
[[ " $archs " == *" arm64 "* && " $archs " == *" x86_64 "* ]]
codesign --force --sign - --timestamp=none --identifier local.snapin.canvas.dock "$tmp/SnapinLauncher"
codesign --verify --strict "$tmp/SnapinLauncher"
if strings -a "$tmp/SnapinLauncher" | grep -E '/Users/|/private/(tmp|var/folders)/'; then
  echo 'Unexpected local paths in launcher' >&2
  exit 1
fi
cp "$tmp/SnapinLauncher" "$out"
chmod 644 "$out"
shasum -a 256 native/dock/{build.sh,*.swift,*.h} "$out" > native/dock/build.sha256
