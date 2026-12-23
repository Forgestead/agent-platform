# agent-mobile

Forgestead 에이전트 플랫폼(dev-agent, research-agent, video-agent)을 폰에서 한곳에 모아 보고 다루는 웹앱과, 폰을 PC 에
잇는 허브입니다. 앱 스토어나 개발자 계정 없이, 폰의 홈 화면에 추가해서 씁니다.

- **허브(`hub/`)**: PC 에서 돕니다. 폰을 등록하고, 등록한 폰의 요청만 플랫폼에 대신 보내고, 알림을 보냅니다.
- **웹앱(`web/`)**: 허브가 내주는 폰 화면입니다(React, Vite).

설계: [`docs/specs/2026-12-22-phone-web-app.md`](docs/specs/2026-12-22-phone-web-app.md)

## 폰에서 할 수 있는 것

PC 에서 켠 적이 있는 플랫폼의 화면만 나옵니다. 연구만 쓰면 연구 화면만 보입니다.

| 화면 | 보기 | 하기 |
|---|---|---|
| 홈 | 확인할 일, 도는 작업, 끝난 작업(세 플랫폼을 섞어서) | 눌러서 바로 가기 |
| 개발 | 이슈 작업과 진행 기록, 질의, 작업 공간 대화, 루틴, 알림 | 설계, 변경, 병합 승인. 고칠 점 보내기. 이슈 쓰기, 맡기기, 스캔. 대상 저장소 바꾸기. 묻기. 멈추기 |
| 연구 | 작업, 연구실의 작업과 검증, 대화, 실험 | Manager 와 대화, 승인과 거부, 실험 승인과 재계획, 멈추기 |
| 영상 | 프로젝트, 강의 편과 대본, 기획과 장면의 판, 채팅 | 채팅으로 묻고 일부만 고치기, 강의 영상 만들기, 노트 올리기, 대본 승인, 영상 만들기, 유튜브 올리기와 공개 |
| 설정 | Claude 사용량 | 알림을 종류별로 켜고 끄기, 등록 지우기 |

일을 시키거나 승인할 때는 Face ID 나 지문으로 본인 확인을 합니다(확인하면 10분 유지).

## 처음 설정

1. PC 와 폰에 [Tailscale](https://tailscale.com/download) 을 설치하고 **같은 계정**으로 로그인합니다.
2. PC 에서 허브를 띄웁니다([Bun](https://bun.sh) 1.3.14 이상).

   ```bash
   cd hub
   bun install
   bun run start
   ```

3. PC 브라우저로 http://127.0.0.1:8800/ 을 열고 「Tailscale 로 연결」을 누릅니다. HTTPS 를 켜라는 안내가 나오면 그 링크에서
   켠 뒤 다시 누릅니다. 내 기기에서만 열리는 `https://…ts.net` 주소가 생깁니다.
4. 「폰 추가」를 누르고 폰 카메라로 QR 을 읽어 주소를 엽니다.
5. 폰 브라우저의 공유 메뉴에서 「홈 화면에 추가」를 누르고, **홈 화면의 아이콘으로** 엽니다.
6. PC 에 보이는 코드를 넣습니다. 폰과 PC 의 여섯 자리 숫자가 같으면 PC 에서 「승인」을 누릅니다.
7. 폰의 「설정」에서 「알림 켜기」를 누릅니다.

iPhone 은 iOS 17 이상이 필요합니다. 알림은 홈 화면에 추가한 앱에서만 옵니다.

다음부터는 `cd hub && bun run start` 만 하면 됩니다. PC 가 잠들면 폰에서 닿지 않습니다.

## 막아 둔 것

- 세 플랫폼과 허브는 이 PC(127.0.0.1)에만 붙습니다. 밖에서는 내 Tailscale 기기만 닿고, 그 가운데 등록한 폰의 서명이 있는
  요청만 받습니다. 인터넷에 여는 `tailscale funnel` 은 쓰지 않습니다.
- PC 에서 명령을 띄우게 되는 설정(MCP 서버, 스킬, 에이전트 설정, 자동 병합), 폴더 등록, 플랫폼 관리와 재시작, 유튜브 연결은
  폰에서 막습니다. PC 화면에서 하세요.
- 잠금 화면의 알림에는 건수만 나옵니다. 저장소 이름과 제목은 넣지 않습니다.
- 폰을 잃어버리면 PC 의 허브 화면에서 「해제」를 누릅니다. 열린 연결이 바로 끊깁니다.

## 설정 키

설정은 허브 화면에서 합니다. 아래 키는 기본값을 바꿀 때만 `hub/.env` 에 적습니다(`hub/.env.example`).

| 키 | 뜻 | 기본 |
|---|---|---|
| `MOBILE_HUB_PORT` | 관리 화면 포트(127.0.0.1) | 8800 |
| `MOBILE_HUB_LISTEN` | 웹앱과 기기 API 를 여는 `주소:포트`. `off` 면 닫음 | `127.0.0.1:8801` |
| `MOBILE_HUB_DIR` | 기기 목록, 설정, 알림 열쇠 폴더 | `~/.forgestead/hub` |
| `MOBILE_HUB_TLS_CERT`, `MOBILE_HUB_TLS_KEY` | Tailscale 없이 HTTPS 로 열 때의 인증서, 열쇠(PEM) | 없음 |
| `MOBILE_HUB_PUSH` | 폰 알림(`on`, `off`) | on |
| `FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS` | 플랫폼 찾기(제품과 같은 키) | `~/.forgestead/run`, 켬 |

## 개발

```bash
cd hub && bun install --frozen-lockfile && bun run typecheck && bun run test
cd web && bun install --frozen-lockfile && bun run typecheck && bun run test && bun run build
```
