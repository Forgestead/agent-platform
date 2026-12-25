# Research Agent 설치 (실행 파일)

실행 파일 하나를 받아 실행하고 브라우저에서 `http://127.0.0.1:8780/` 를 엽니다. Bun, Node.js, DB 서버는 필요 없습니다.
소스에서 돌리는 방법은 저장소의 README 에 있습니다. 플랫폼 자체를 고치는 「플랫폼 관리」는 소스 저장소가 있어야 켜집니다.

## 1. 받기

| PC | 파일 |
|---|---|
| macOS (Apple Silicon) | `research-agent-macos-arm64` |
| macOS (Intel) | `research-agent-macos-x64` |
| Linux (x64) | `research-agent-linux-x64` |
| Linux (ARM64) | `research-agent-linux-arm64` |
| Windows (x64) | `research-agent-windows-x64.exe` |

브라우저나 터미널로 받습니다. 로그인은 필요 없습니다.
한 저장소에 플랫폼 여럿의 릴리스가 있습니다. [릴리스 페이지](https://github.com/Forgestead/agent-platform/releases?q=research-v)에서
받을 판의 태그(`research-v<버전>`)를 확인해 아래에 적습니다.

```sh
base=https://github.com/Forgestead/agent-platform/releases/download/research-v0.31.1
curl -fLO $base/research-agent-macos-arm64   # 내 PC 에 맞는 이름으로
curl -fLO $base/SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

## 2. 준비

- **Claude Code**: 설치한 뒤 터미널에서 `claude` 를 한 번 실행해 로그인해 둡니다.
- Linux: 샌드박스 도구 `bubblewrap`, `socat`(예: `sudo apt-get install bubblewrap socat`). 없으면 대화의 「실행」과 실험 실행만 꺼집니다.
- 실험이 Python 을 쓰면 `python3`.
- Windows 에서는 대화의 「실행」과 실험 실행을 쓸 수 없습니다(샌드박스가 없습니다).

## 3. 실행

실행 파일을 둘 폴더를 하나 정합니다. 그 폴더가 **홈**입니다. 설정(`.env`), 데이터(`research-agent.db`), 로그(`logs/`)가 거기 생깁니다.
소스에서 쓰던 데이터를 이어 쓰려면 `server/` 의 그 파일들을 홈으로 옮깁니다(앱을 끈 뒤에).

```sh
mkdir -p ~/research-agent && cd ~/research-agent
mv ~/Downloads/research-agent-macos-arm64 ./research-agent   # 받은 파일 이름에 맞게
chmod +x ./research-agent
./research-agent
```

- macOS 에서 「확인되지 않은 개발자」라며 열리지 않으면 격리 표시를 지웁니다: `xattr -d com.apple.quarantine ./research-agent`
- Windows 에서 「PC 보호」 창이 뜨면 「추가 정보」, 「실행」을 누릅니다.
- 포트 8780 을 이미 쓰고 있으면 `.env` 의 `RESEARCH_AGENT_PORT` 를 바꿉니다.
- 잘 뜨는지만 보려면 `./research-agent --check` 를 돌립니다(임시 폴더에서 띄워 보고 끝냅니다).

## 4. 새 판으로 바꾸기

앱을 끄고 실행 파일을 새 것으로 바꾼 뒤 다시 실행합니다. DB 는 기동할 때 새 판에 맞게 바뀌고, 바꾸기 전 사본이
`research-agent.db.before-upgrade` 에 남습니다.

## 5. Linux 서비스로 띄우기

`research-agent.service` 의 `<...>` 자리를 채워 `/etc/systemd/system/` 에 두면 부팅 때 뜹니다. 이렇게 띄우면 화면에서 재시작할 수 있습니다.

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now research-agent
journalctl -u research-agent -f
```
