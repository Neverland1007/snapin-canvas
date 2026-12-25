#!/bin/bash
# Only the explicit team release job calls this. No working tree checkout
# of the channel and no force push, even on the first release.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && "${GITHUB_REF:-}" == refs/heads/main ]] || exit 1
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" && "$TEAM_PUBLISH" == true ]] || exit 1
[[ "$TEAM_CHANNEL" =~ ^(stable|beta)$ && "$TEAM_OPERATION" =~ ^(release|rollout)$ ]] || exit 1
[[ "$TEAM_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$ ]] || exit 1
ref=refs/heads/team-updates
dist=dist/team
if [[ "$1" == snapshot ]]; then
  mkdir -p dist
  mkdir "$dist"
  previous=$(git ls-remote origin "$ref")
  if [[ -n "$previous" ]]; then
    git fetch --no-tags --depth=1 origin "$ref"
    git rev-parse FETCH_HEAD > "$dist/parent"
    for name in stable beta; do
      if git cat-file -e "FETCH_HEAD:$name.json" 2>/dev/null; then
        git show "FETCH_HEAD:$name.json" > "$dist/previous-$name.json"
      fi
    done
  else
    touch "$dist/parent"
  fi
  exit 0
fi
[[ "$1" == publish ]] || exit 1
parent=$(cat "$dist/parent")
file="$TEAM_CHANNEL.json"
label="Snapin-Canvas-Team-$TEAM_VERSION"
if [[ "$TEAM_OPERATION" == release ]]; then
  unzip -tq "$dist/$label.zip"
  node --input-type=module <<'NODE'
import {readFileSync} from 'node:fs';
import {manifest,digest} from './scripts/team/plugin/scripts/distribution.mjs';
const file=name=>readFileSync('dist/team/'+name);
const {TEAM_VERSION:version,TEAM_CHANNEL:channel,TEAM_ROLLOUT:percent}=process.env;
const {key}=JSON.parse(file('Snapin-Canvas-Team-'+version+'/plugins/project-canvas/config.json'));
const release=manifest(JSON.parse(file(channel+'.json')),key,channel);
if(release.version!==version||release.rollout!==Number(percent)||digest(file('canvas.gz'))!==release.sha256)
  throw Error('团队版本、密钥或更新包不匹配');
NODE
fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
# Preserve the other channel and never modify the checkout's index.
export GIT_INDEX_FILE="$PWD/$dist/channel-index"
if [[ -n "$parent" ]]; then git read-tree "$parent"; else git read-tree --empty; fi
blob=$(git hash-object -w "$dist/$file")
git update-index --add --cacheinfo "100644,$blob,$file"
tree=$(git write-tree)
unset GIT_INDEX_FILE
message="Team $TEAM_CHANNEL $TEAM_VERSION ($TEAM_ROLLOUT%)"
if [[ -n "$parent" ]]; then
  commit=$(git commit-tree "$tree" -p "$parent" -m "$message")
else
  commit=$(git commit-tree "$tree" -m "$message")
fi
if [[ "$TEAM_OPERATION" == release ]]; then
  prerelease=false
  if [[ "$TEAM_CHANNEL" == beta ]]; then prerelease=true; fi
  gh release create "team-v$TEAM_VERSION" "$dist/canvas.gz" "$dist/$label.zip" "$dist/$file" \
    --target "$GITHUB_SHA" --latest=false --prerelease="$prerelease" \
    --title "Snapin Canvas Team $TEAM_VERSION" --notes "$TEAM_NOTES"
fi
git push origin "$commit:$ref"
