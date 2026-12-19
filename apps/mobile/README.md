# agent-mobile

Forgestead 에이전트 플랫폼들(dev-agent, research-agent, video-agent)을 한곳에서 보는 모바일 앱과, 폰을 PC 에 잇는
허브입니다.

## 상태

- **허브(`hub/`)**: 기기 페어링, 기기 인증, 제품으로 중계가 있습니다.
- **앱**: 아직 없습니다. 조직 프로젝트 「모바일」 보드의 「Expo 모바일 앱」 항목에서 만듭니다.

## 허브

세 플랫폼은 지금처럼 이 PC(127.0.0.1)에만 붙습니다. 허브가 PC 에서 하나 더 떠서, 등록한 폰의 요청만 받아 플랫폼에
대신 보냅니다. 설계: [`docs/specs/2026-12-19-device-pairing.md`](docs/specs/2026-12-19-device-pairing.md)

### 띄우기

```bash
cd hub
bun install
cp .env.example .env     # MOBILE_HUB_LISTEN 을 정한다(예: Tailscale 주소 100.64.1.2:8801)
bun run dev
```

- 관리 화면: http://127.0.0.1:8800/
- 폰이 붙는 문(밖 리스너)은 `MOBILE_HUB_LISTEN` 을 줄 때만 열립니다. 암호화를 위해 **Tailscale 주소**를 권합니다.
  같은 Wi-Fi 의 사설 주소에 TLS 없이 열면 허브가 경고합니다. `MOBILE_HUB_TLS_CERT`, `MOBILE_HUB_TLS_KEY` 로 HTTPS 를
  켤 수 있습니다.

### 기기 등록

1. 관리 화면의 「기기 추가」를 누르면 QR 이 뜹니다(5분, 한 번만 씀).
2. 폰 앱으로 QR 을 읽으면 폰에 6자리 확인 숫자가 뜨고, 관리 화면에 「승인 대기」 기기가 생깁니다.
3. 두 숫자가 같을 때만 「승인」을 누릅니다. 다르면 「거부」합니다.
4. 쓰지 않는 기기는 「해제」합니다. 그 기기의 열린 연결이 바로 끊깁니다.

### 폰에서 할 수 없는 것

PC 에서 명령을 띄우게 되는 설정(MCP 서버, 스킬, 에이전트 설정, 구성 가져오기, 프로젝트 설정, 자동 병합), 작업 공간,
플랫폼 관리, 재시작, 종료, research 프로젝트 등록과 설정은 폰에서 막습니다. PC 화면에서 하세요. 이슈 시작, 확인 답,
병합, 루틴, 질의, research 대화처럼 일을 하는 요청은 폰에서도 됩니다.

### 설정

| 키 | 뜻 | 기본 |
|---|---|---|
| `MOBILE_HUB_PORT` | 관리 화면 포트(127.0.0.1) | 8800 |
| `MOBILE_HUB_LISTEN` | 밖 리스너 `주소:포트` | 꺼짐 |
| `MOBILE_HUB_DIR` | 기기 목록 폴더 | `~/.forgestead/hub` |
| `MOBILE_HUB_TLS_CERT`, `MOBILE_HUB_TLS_KEY` | 밖 리스너 HTTPS 인증서, 열쇠(PEM) | 없음 |
| `FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS` | 플랫폼 찾기(제품과 같은 키) | `~/.forgestead/run`, 켬 |
