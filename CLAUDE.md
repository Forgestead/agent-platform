# agent-platform - Claude 작업 가이드

Forgestead 의 에이전트 플랫폼(개발, 연구, 영상)과 폰 웹앱, 공통 코어를 한 저장소에 모았다.
이 문서는 저장소 전체에 걸린 것만 적는다. 폴더마다 자기 `CLAUDE.md` 가 있고, 그 폴더를 고칠 때는 그것을 먼저 따른다.

## 배치

| 폴더 | 내용 |
|---|---|
| `packages/core/` | 공통 코어 `@forgestead/agent-core`(실행기, 작업 줄, HTTP, DB, 제품 틀) |
| `packages/contract/` | 통합 틀과 플랫폼 사이의 약속(소개서, 상태, 점검 함수) |
| `packages/ui/` | 화면이 함께 쓰는 기본 꼴과 부품(카드와 단추의 CSS, 플랫폼 전환 메뉴, 플랫폼 관리 창, 단축키 판별, 작은 마크다운) |
| `apps/platform/` | 통합 틀(`server/`, `web/`)과 폰 웹앱(`phone/`): 플랫폼을 켜고 지켜보며 주소 하나로 잇고, 폰을 PC 에 잇는다 |
| `apps/dev/` | 개발 플랫폼(`server/`, `web/`, `e2e/`) |
| `apps/research/` | 연구 플랫폼(`server/`, `web/`) |
| `apps/video/` | 영상 플랫폼(`server/`, `web/`) |
| `tests/` | 플랫폼을 골라 진짜로 함께 띄우는 시험, 폰이 읽는 모양이 플랫폼의 응답과 맞는지 보는 타입 검사 |
| `scripts/` | 저장소 전체에 쓰는 스크립트(경계 확인, CI 계획, 태그) |

## 명령

의존은 루트에서 한 번 받는다. Bun 은 `.bun-version` 의 판을 쓴다.

```bash
bun install --frozen-lockfile
bun --no-env-file scripts/check-boundaries.ts   # 플랫폼끼리 가져다 쓰지 않는지
bun test --no-env-file ./scripts                # 루트 스크립트 시험
cd tests && bun run typecheck && bun run test   # 플랫폼 하나만, 둘만 두고 띄워 보기
cd apps/dev/server && bun run typecheck && bun run test && bun run lint && bun run product:check
```

- 루트에서 맨 `bun test` 를 돌리지 않는다. 폴더마다 설정이 다르다. 고친 폴더로 가서 돌린다.
- `packages/core/` 를 고치면 세 플랫폼과 허브의 타입 검사와 시험도 돌린다. CI 는 늘 그렇게 한다.

## 결정

- 플랫폼은 서로 기대지 않는다. `apps/<이름>` 은 자기 폴더와 `packages/` 만 가져온다. 개발만, 연구만, 연구와 영상만 쓰는
  사람이 있다. 함께 쓸 것은 `packages/` 로 옮긴다. `scripts/check-boundaries.ts` 를 CI 가 돌린다.
- 두 쪽을 함께 보는 시험은 `tests/` 에만 둔다. 여기만 여러 `apps/` 를 가져올 수 있다. 폰은 플랫폼의 응답에서 쓰는 칸을 스스로
  적으므로, 폰이 읽는 응답을 더하면 `tests/phone-responses.ts` 에 짝을 더한다.
- 틀의 서버는 플랫폼의 안쪽 API 를 읽지 않는다. 필요한 것은 약속(`packages/contract`)에 칸을 더해 플랫폼이 주게 한다.
- 화면의 문구와 용어는 `packages/ui/WORDING.md` 한 곳에서 정한다. 화면에 보이는 글을 더하거나 고칠 때 먼저 본다.
- 쓰는 패키지는 그 폴더의 `package.json` 에 적는다. 루트에서 함께 받아 적지 않아도 돌아가므로 경계 확인이 본다.
- core 는 `workspace:*` 로 받는다. 따로 태그를 달지 않는다. core 의 공개 API 를 바꾸면 쓰는 곳을 같은 PR 에서 고친다.
- 버전은 플랫폼마다 `apps/<이름>/server/package.json` 에 있다. 올린 PR 을 병합하면 `tag.yml` 이 `<이름>-v<버전>` 태그와
  릴리스를 만들고 `release.yml` 이 실행 파일을 올린다. 손으로 태그를 만들지 않는다.
- CI 는 바뀐 폴더만 확인한다. 무엇을 어느 OS 에서 돌릴지는 `scripts/ci-plan.ts` 한 곳에서 정한다. 새 폴더는 그 표에 더한다.
- 옛 저장소의 번호는 커밋 글에 `Forgestead/<옛 저장소>#<번호>` 로 적혀 있다.

## Git

- 브랜치는 `<접두어>/<영문 요약>`(`feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`, `chore/`)으로 만든다.
  main 에 바로 올리지 않고 PR 로 올린다. force push, rebase 를 하지 않는다.
- 커밋과 PR 은 Conventional Commits 를 한국어로 쓴다. 범위에 폴더를 적는다. 예: `feat(video): 장면 범례를 더한다`.
- 커밋 메시지에 `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 저장소가 공개될 예정이다. 토큰, 개인 정보, 실제 화면 자료를 커밋하지 않는다. 커밋 전에 `git status` 로 본다.
