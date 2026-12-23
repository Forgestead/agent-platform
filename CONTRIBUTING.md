# 기여하기

버그 제보와 제안은 이슈로, 고친 것은 PR 로 받습니다. 큰 변경은 이슈에서 방향을 먼저 맞춥니다.

## 준비와 확인

[Bun](https://bun.sh) 을 `.bun-version` 의 버전으로 설치하고 루트에서 `bun install` 을 돌립니다. 고친 폴더에서 아래를 돌립니다.

```bash
bun run typecheck && bun run lint && bun run test
```

시험은 가짜 Claude 로 돌아 토큰을 쓰지 않습니다. 이름이 `:smoke` 로 끝나는 명령만 실제 Claude 를 부릅니다.

## 규칙

- 플랫폼끼리 코드를 가져오지 않습니다. 함께 쓸 것은 `packages/` 에 둡니다. CI 가 확인합니다.
- 새 기능과 버그 수정에는 시험을 더합니다.
- 화면 문구는 [WORDING.md](packages/ui/WORDING.md)를 따릅니다.
- 커밋과 PR 제목은 한국어 Conventional Commits 로 씁니다. 예: `fix(dev): 알림이 두 번 뜨지 않게 한다`
- 코드 규칙은 [CLAUDE.md](CLAUDE.md)와 폴더마다의 `CLAUDE.md` 에 있습니다.

## 보안 문제

취약점은 공개 이슈로 올리지 말고 저장소의 Security 탭 「Report a vulnerability」로 알려 주세요.

기여한 내용은 이 저장소의 [Apache-2.0](LICENSE) 라이선스를 따릅니다.
