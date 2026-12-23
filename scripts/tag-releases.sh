#!/usr/bin/env bash
# 적은 플랫폼마다 새 버전이면 태그(<플랫폼>-v<버전>)와 릴리스를 만들고 release.yml 을 부른다(.github/workflows/tag.yml).
# 사용법: scripts/tag-releases.sh <플랫폼…>   DRY_RUN=1 이면 만들지 않고 알리기만 한다.
set -euo pipefail

sha=$(git rev-parse HEAD)
notes=$(mktemp)

write_notes() {
  local pr
  pr=$(gh api "repos/$GITHUB_REPOSITORY/commits/$sha/pulls" --jq '[.[] | select(.merged_at != null)][0] // empty')
  if [ -z "$pr" ]; then
    echo '이 커밋을 병합한 PR 을 찾지 못했습니다. 변경은 커밋 기록을 봅니다.' > "$notes"
    return
  fi
  {
    echo "$pr" | jq -r '"\(.title) (#\(.number))"'
    echo
    # 끝의 서명 줄(생성 도구 표시, 세션 주소)은 릴리스 글에 옮기지 않는다
    echo "$pr" | jq -r '.body // ""' | grep -v -e '^🤖 Generated with' -e '^https://claude.ai/code/session' || true
  } > "$notes"
}

for app in "$@"; do
  file=apps/$app/server/package.json
  version=$(jq -r .version "$file")
  if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "$file 의 version 이 major.minor.patch 꼴이 아닙니다: $version" >&2
    exit 1
  fi
  tag=$app-v$version
  # 없음(2)과 조회 실패(그 밖)를 가른다. 실패를 없음으로 읽으면 있는 태그를 다시 만들려 한다
  code=0
  git ls-remote --exit-code --tags origin "refs/tags/$tag" > /dev/null || code=$?
  if [ "$code" = 0 ]; then
    echo "$tag: 이미 있습니다."
    continue
  elif [ "$code" != 2 ]; then
    echo "$tag 을 조회하지 못했습니다(git ls-remote $code)." >&2
    exit 1
  fi
  if [ "${DRY_RUN:-}" = 1 ]; then
    echo "$tag: 만들 것입니다($sha)."
    continue
  fi
  write_notes
  # 한 저장소에 플랫폼 여럿의 릴리스가 있다. 처음 온 사람이 받을 통합 화면에만 「최신」 표시를 붙인다
  latest=false
  if [ "$app" = platform ]; then latest=true; fi
  gh release create "$tag" --target "$sha" --title "$tag" --notes-file "$notes" --latest="$latest"
  gh workflow run release.yml --ref "$tag"
  echo "$tag: $sha 에 만들었습니다."
done
