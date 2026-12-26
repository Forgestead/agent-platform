# Forgestead Agent Platform

내 PC 에서 Claude Code 로 도는 에이전트 플랫폼입니다. 개발, 연구, 영상 가운데 필요한 것만 골라 설치하고, 한 화면에서 확인할 일과
실행 중인 작업을 봅니다. 모바일에서도 보고 답할 수 있습니다.

> Local-first agent platforms powered by your own Claude Code: fix GitHub issues, run research, and produce videos from one dashboard.
> The UI and docs are in Korean.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png">
  <img src="docs/images/home-light.png" alt="통합 화면의 홈: 확인할 일, 실행 중인 작업, Claude 사용량, 최근 알림">
</picture>

화면의 프로젝트와 작업은 예시입니다.

## 플랫폼

| 플랫폼 | 하는 일 |
|---|---|
| [개발](apps/dev/README.md) | GitHub 이슈를 분석하고 고쳐 PR 까지 올립니다. 코드에 대한 질의, 예약 실행, 작업 공간도 있습니다 |
| [연구](apps/research/README.md) | 논문을 분석해 내 연구와 비교하고, 실험을 계획하고 실행해 기록으로 남깁니다 |
| [영상](apps/video/README.md) | 자료로 유튜브 영상의 기획, 대본, 장면을 만들고 강의 영상을 생성합니다 |

세 플랫폼은 서로 독립된 프로그램이라 하나만 설치해도 됩니다. 이들을 묶는 [통합 화면](apps/platform/README.md)이 설치, 업데이트, 알림,
모바일 연동을 맡습니다.

## 특징

- **내 PC 에서 돕니다.** 서버는 `127.0.0.1` 에만 열리고, 기록은 내 PC 의 SQLite 파일에 남습니다. 작업 내용은 Claude Code 를 통해
  Anthropic 에 전달됩니다.
- **내 Claude Code 를 씁니다.** 이미 로그인한 Claude Code 로 돌아서 API 키를 따로 넣지 않습니다. 사용량은 내 구독에서 나갑니다.
- **중요한 단계는 사람이 정합니다.** 설계, 실험 계획, 대본처럼 방향을 정하는 곳에서 멈추고 확인을 받습니다.

## 시작하기

먼저 [Claude Code](https://code.claude.com/docs) 를 설치하고 로그인해 둡니다. 플랫폼마다 더 필요한 것은 그 플랫폼의 README 에 있습니다.

1. [릴리스](https://github.com/Forgestead/agent-platform/releases?q=platform-v)에서 내 PC 에 맞는 `agent-platform` 실행 파일을 받습니다.
2. 실행하고 브라우저에서 http://127.0.0.1:8700/ 을 엽니다.
3. 「설정」의 「플랫폼」에서 쓸 것을 설치합니다.

macOS, Linux, Windows 를 지원합니다. 받는 법과 첫 실행의 보안 경고는 [설치 안내](apps/platform/server/release/INSTALL.md)에 있습니다.

## 소스에서 실행하기

[Bun](https://bun.sh) 을 `.bun-version` 의 버전으로 설치한 뒤 저장소 루트에서 돌립니다.

```bash
bun install
for app in dev research video; do (cd apps/$app/web && bun run build); done
cd apps/platform/server && bun run start
```

## 구성

| 폴더 | 내용 |
|---|---|
| `apps/platform` | 통합 화면과 모바일 웹앱 |
| `apps/dev`, `apps/research`, `apps/video` | 플랫폼. 서로의 코드를 가져오지 않습니다 |
| `packages/core` | Claude 실행기, 작업 줄, HTTP, DB 같은 공통 코어 |
| `packages/ui`, `packages/contract` | 함께 쓰는 화면 부품, 통합 화면과 플랫폼 사이의 약속 |

기여하는 방법은 [CONTRIBUTING.md](CONTRIBUTING.md) 에 있습니다.

## 라이선스

[Apache-2.0](LICENSE). 포함한 다른 소프트웨어의 고지는 [apps/dev/NOTICE](apps/dev/NOTICE)와 [packages/core/NOTICE](packages/core/NOTICE)에
있습니다. Anthropic 과 관계없는 독립 프로젝트입니다.
