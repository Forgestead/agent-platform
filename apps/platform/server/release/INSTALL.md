# 통합 틀 설치 (실행 파일)

실행 파일 하나를 받아 실행하고 브라우저에서 `http://127.0.0.1:8700/` 을 엽니다. 개발, 연구, 영상 플랫폼은 그 화면의 「플랫폼」에서
필요한 것만 골라 설치합니다. Bun, Node.js, DB 서버는 필요 없습니다.

## 1. 받기

| PC | 파일 |
|---|---|
| macOS (Apple Silicon) | `agent-platform-macos-arm64` |
| macOS (Intel) | `agent-platform-macos-x64` |
| Linux (x64) | `agent-platform-linux-x64` |
| Linux (ARM64) | `agent-platform-linux-arm64` |
| Windows (x64) | `agent-platform-windows-x64.exe` |

비공개 저장소라 GitHub 에 로그인한 브라우저의 릴리스 페이지나 GitHub CLI 로 받습니다.
한 저장소에 플랫폼 여럿의 릴리스가 있습니다. [릴리스 페이지](https://github.com/Forgestead/agent-platform/releases?q=platform-v)에서
받을 판의 태그(`platform-v<버전>`)를 확인해 아래에 적습니다.

```sh
gh release download platform-v0.2.0 --repo Forgestead/agent-platform --pattern agent-platform-macos-arm64 --pattern SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

## 2. 준비

- **Claude Code**: 설치한 뒤 터미널에서 `claude` 를 한 번 실행해 로그인해 둡니다.
- 플랫폼마다 더 필요한 것은 그 플랫폼의 `INSTALL.md` 에 있습니다. 통합 틀로 설치하면 받기와 실행은 틀이 합니다.

## 3. 실행

```sh
mv ~/Downloads/agent-platform-macos-arm64 ./agent-platform   # 받은 파일 이름에 맞게
chmod +x ./agent-platform
AGENT_PLATFORM_GITHUB_TOKEN=$(gh auth token) ./agent-platform
```

- 저장소가 비공개인 동안은 플랫폼을 받는 데 GitHub 토큰이 필요합니다. 위처럼 띄울 때만 주면 되고, 파일에 저장하거나 플랫폼에 넘기지
  않습니다. 저장소를 공개하면 토큰 없이 띄웁니다.
- macOS 에서 「확인되지 않은 개발자」라며 열리지 않으면 격리 표시를 지웁니다: `xattr -d com.apple.quarantine ./agent-platform`
- Windows 에서 「PC 보호」 창이 뜨면 「추가 정보」, 「실행」을 누릅니다.
- 포트 8700 을 이미 쓰고 있으면 환경변수 `AGENT_PLATFORM_PORT` 로 바꿉니다.
- 잘 뜨는지만 보려면 `./agent-platform --check` 를 돌립니다(임시 폴더에서 띄워 보고 끝냅니다).

설치한 플랫폼과 그 기록은 `~/agent-platform-data` 에, 틀의 설정과 로그, 등록한 폰은 `~/.forgestead/platform` 에 있습니다. 실행 파일은 어디에 두어도 됩니다.

## 4. 새 판으로 바꾸기

- 플랫폼: 「플랫폼」에 업데이트 단추가 나옵니다. 새 판이 켜지지 않으면 앞의 판과 기록으로 되돌립니다.
- 통합 틀: 「플랫폼」에 새 판이 나왔다고 뜹니다. 틀을 끄고 실행 파일을 새것으로 바꾼 뒤 다시 실행합니다. 틀을 끄면 틀이 띄운 플랫폼도 꺼집니다.

## 5. 따로 쓰던 플랫폼의 기록 옮기기

쓰던 플랫폼을 끄고, 틀에서 그 플랫폼을 설치한 뒤 스위치를 끕니다. 쓰던 폴더의 DB 와 `.env`, 데이터 폴더를
`~/agent-platform-data/<dev, research, video>/` 로 옮기고 다시 켭니다. DB 는 `-wal`, `-shm` 파일이 있으면 함께 옮깁니다.
