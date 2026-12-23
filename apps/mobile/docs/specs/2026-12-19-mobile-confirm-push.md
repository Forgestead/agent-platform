# 폰 연결, 확인 답의 본인 확인, 확인 대기 푸시

> 2026-12-22: 전용 앱(Expo)을 버리고 웹앱으로 바꿨다. 앱, Expo 푸시, 평문 HTTP 접속에 관한 내용은 지난 기록이다.
> 지금의 설계는 `2026-12-22-phone-web-app.md` 에 있다.

모바일 보드 「Expo 모바일 앱」의 둘째 단계 설계다(2026-12-19). 페어링(`2026-12-19-device-pairing.md`) 위에 얹는다.
완료 기준은 보드 항목과 같다: 폰에서 확인 대기 하나를 허용해 작업이 이어진다.

## 평문 HTTP 허브에 붙기

허브의 밖 리스너는 기본이 평문 HTTP 다(Tailscale 이 암호화한다). 폰 OS 의 막음과 앱의 규칙은 아래와 같다.

| 자리 | 막음 | 이번에 한 것 |
|---|---|---|
| iOS ATS | IP 주소로 가는 요청은 막지 않는다(iOS 10 부터). `.local` 같은 이름은 막는다 | `NSAllowsLocalNetworking`(`.local`, 점 없는 이름), `NSLocalNetworkUsageDescription`(같은 망 권한 창의 글) |
| Android 9 이상 | 평문 HTTP 를 앱 전체에서 막는다. 주소 범위로 열 수 없다(도메인 이름만) | `expo-build-properties` 의 `usesCleartextTraffic: true` |
| 앱 | OS 가 열어 둔 만큼 앱이 좁힌다 | QR 의 `http://` 주소는 `cleartextAllowed`(`app/src/lib/hub-address.ts`)를 지난 것만 받는다 |

- `cleartextAllowed`: Tailscale(100.64.0.0/10, fd7a:115c:a1e0::/48 을 품은 fc00::/7), 사설망(10/8, 172.16/12,
  192.168/16), 이 기기(127/8, ::1), 링크 로컬(169.254/16, fe80::/10)의 IP 와 `.local` 이름. 그 밖은 `https://` 여야 한다.
- 근거: Apple 포럼의 DTS 답(「On iOS 10 and later such loads are always allowed」, IP 주소 요청),
  Android `usesCleartextTraffic` 문서.

## 확인 대기에 답하기(dev)

- 화면: `app/src/app/confirm.tsx`. 첫 화면의 dev 줄(떠 있을 때)을 누르거나 알림을 누르면 열린다.
- 읽기: `GET /api/agent/overview?limit=50` 의 `sessions` 에서 `waiting` 인 세션(설계 `DESIGN_WAIT`, 변경 `REVIEW_WAIT`,
  병합 `MERGE_WAIT`). 계산은 `app/src/lib/dev-confirm.ts` 의 순수 함수다.
- 답: dev 화면과 같은 길이다. 본문은 폼(`application/x-www-form-urlencoded`)이다(dev 의 `Params` 가 폼만 읽는다).

| 버튼 | 단계 | 요청 |
|---|---|---|
| 진행 | 설계, 변경 | `POST /api/issues-reply` `text=진행&sessionId=N` |
| 병합 | 병합(head 40자가 있을 때) | `POST /api/issues-merge` `sessionId=N&sha=<head>` |
| 중단 | 모두 | `POST /api/issues-reply` `text=중단&sessionId=N`(확인 창 뒤) |

- 받아들여졌는지는 dev 화면 계약대로 답의 글 「전달했습니다」로, 병합은 `ok` 로 가린다.
- 병합은 dev 가 `fromPage` 를 요구한다. 허브가 `Origin: http://127.0.0.1:<포트>` 로 보내므로 지난다(페어링 설계 「기기 API」).
- 작업 중인 세션(`busyIds`)은 버튼을 잠근다.

### 본인 확인

- 답을 보내기 전에 `expo-local-authentication` 으로 확인한다(`app/src/lib/biometric.ts`). Face ID, 지문을 먼저 쓰고,
  틀리면 기기 암호로 넘어간다.
- 기기에 잠금이 하나도 없으면(`SecurityLevel.NONE`) 답을 막는다. 판단은 `app/src/lib/auth-gate.ts`(시험)에 있다.
- 서명 열쇠 자체는 지금처럼 보안 저장소(`WHEN_UNLOCKED_THIS_DEVICE_ONLY`)에 있다. 본인 확인은 답 버튼의 관문이고, 열쇠를
  생체 인증 뒤에만 꺼내게 묶지는 않았다(목록 보기와 알림 갱신은 인증 없이 돈다).

## 확인 대기 푸시

```text
허브(15초마다) --127.0.0.1--> dev /api/agent/overview
허브 --HTTPS--> Expo 푸시 서비스 --> APNs, FCM --> 폰
```

- 폰: 첫 화면의 「알림 켜기」가 권한을 묻고 Expo 푸시 토큰을 받아 `PUT /device/push` `{ token }`(서명)로 허브에 맡긴다.
  「알림 끄기」는 `DELETE /device/push`. 앱을 열 때 켜져 있으면 토큰을 말없이 다시 맡긴다(토큰이 바뀔 수 있다).
- 허브: `src/push/watcher.ts` 가 알림을 켠 승인 기기가 있을 때만 dev 현황을 읽는다. 새로 생긴 대기(세션 id 와 단계 쌍)만
  알린다. 허브가 뜬 뒤, 또는 알림을 켠 기기가 생긴 뒤 처음 읽은 대기는 기준으로만 삼는다(다시 띄울 때 같은 알림이 오지 않게).
- 알림 글은 단계별 건수만이다(예: 「확인할 일이 생겼습니다(설계 1건).」). 저장소 이름, 이슈 제목은 Expo, Apple, Google 을
  지나므로 넣지 않는다. `data` 는 `{ screen: 'confirm' }` 하나다.
- Expo 가 `DeviceNotRegistered` 로 답한 토큰은 지운다.
- `MOBILE_HUB_PUSH=off` 면 감시를 띄우지 않고 토큰 맡기기를 409 로 거부한다.
- 저장: `devices.json` 의 기기마다 `pushToken`(0.2.0). 앞 판 파일은 토큰 없음으로 읽는다. 토큰은 비밀이 아니다(그 기기로
  알림을 보낼 수만 있다).

### 이 방식을 고른 까닭과 한계

- 허브가 직접 APNs, FCM 으로 보내려면 Apple 키와 Firebase 키를 PC 에 둬야 한다. Expo 푸시 서비스는 EAS 프로젝트에 맡긴
  키로 보내므로 허브에 비밀이 없다.
- 원격 푸시는 Expo Go 에서 오지 않는다. 개발 빌드나 EAS 빌드가 필요하고, `eas init` 으로 만든 프로젝트 id
  (`extra.eas.projectId`)가 빌드에 있어야 한다. iOS 는 유료 Apple Developer 계정의 푸시 키가 필요하다.
- research, video 의 알림과 작업 시작은 `2026-12-20-mobile-start-activity.md` 에 있다.
