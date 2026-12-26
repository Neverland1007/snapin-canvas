#!/bin/bash
# Only the explicit team release job calls this. No working tree checkout
# of the channel and no force push, even on the first release.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && "${GITHUB_REF:-}" == refs/heads/main ]] || exit 1
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" && "${TEAM_PUBLISH:-}" == true ]] || exit 1
[[ "$TEAM_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
tag="team-v$TEAM_VERSION"
dist=dist/team
label="Snapin-Canvas-Team-$TEAM_VERSION"
repair="$dist/Snapin-Canvas-Update-Fix-$TEAM_VERSION.zip"
unzip -tq "$repair"
unzip -tq "$dist/$label.zip"
channel=refs/heads/team-updates
previous=$(git ls-remote origin "$channel")
parents=()
if [[ -n "$previous" ]]; then
  git fetch --no-tags --depth=1 origin "$channel"
  git show FETCH_HEAD:stable.json > "$dist/previous.json"
  parents=(-p "$(git rev-parse FETCH_HEAD)")
fi
node --input-type=module <<'NODE'
import {readFileSync,existsSync} from 'node:fs';
import {manifest,newer,digest} from './scripts/team/plugin/scripts/distribution.mjs';
const file=name=>readFileSync('dist/team/'+name);
const {key}=JSON.parse(file('Snapin-Canvas-Team-'+process.env.TEAM_VERSION+'/plugins/project-canvas/config.json'));
const release=manifest(JSON.parse(file('stable.json')),key);
const previous=existsSync('dist/team/previous.json')&&manifest(JSON.parse(file('previous.json')),key);
if(release.version!==process.env.TEAM_VERSION||!newer(release.version,previous?.version||'0.7.0')||
   digest(file('canvas.gz'))!==release.sha256)throw Error('团队版本、密钥或更新包不匹配');
NODE
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
blob=$(git hash-object -w "$dist/stable.json")
tree=$(printf '100644 blob %s\tstable.json\n' "$blob" | git mktree)
if [[ -n "$previous" ]]; then
  commit=$(git commit-tree "$tree" "${parents[@]}" -m "Team $TEAM_VERSION")
else
  commit=$(git commit-tree "$tree" -m "Team $TEAM_VERSION")
fi
gh release create "$tag" "$dist/canvas.gz" "$dist/$label.zip" "$dist/stable.json" "$repair" \
  --target "$GITHUB_SHA" --latest=false --title "Snapin Canvas Team $TEAM_VERSION" --notes "$TEAM_NOTES"
git push origin "$commit:$channel"
