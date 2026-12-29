#!/bin/bash
# Run on macOS with Metal. All account replies are local test fixtures.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp tests/dock/Fake.sh "$tmp/"
chmod +x "$tmp/Fake.sh"
xcrun clang -O2 tests/dock/Codec.c -o "$tmp/codec"
"$tmp/codec"
xcrun swiftc -swift-version 5 -O -parse-as-library native/dock/Quota.swift tests/dock/Test.swift -o "$tmp/test"
(cd "$tmp" && ./test)
cp src/backend/dock/Water.metal "$tmp/"
node --input-type=module - "$tmp" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
const icon=readFileSync('assets/desktop-launcher.icns');
const start=icon.indexOf('ic10');
if(start<0)throw Error('Missing ic10');
writeFileSync(process.argv[2]+'/Icon.png',icon.subarray(start+8,start+icon.readUInt32BE(start+4)));
JS
xcrun swiftc -swift-version 5 -O -parse-as-library -import-objc-header native/dock/PixelPack.h \
  native/dock/{Quota,FrameCache,Tile,Water}.swift tests/dock/PixelTests.swift -o "$tmp/pixels"
"$tmp/pixels" "$tmp"
