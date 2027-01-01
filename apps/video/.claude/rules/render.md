---
paths:
  - "server/src/render/**"
  - "server/src/api/visual.ts"
  - "server/stage/**"
  - "server/scripts/render-sample.ts"
  - "server/scripts/samples/**"
  - "server/src/lecture/**"
  - "server/src/tools/lecture-tools.ts"
name: render
description: >-
  강의 영상 렌더러(server/src/render/)와 화면 설계 형식(api/visual.ts)을 고칠 때 지키는 규칙.
---

# 렌더러 규칙

설계는 `docs/specs/2026-12-21-lecture-video.md` 의 「화면 설계」, 「렌더러」에 있다.

## 화면 설계

- 모양은 `visual-schema.ts`(zod), 뜻은 `visual-check.ts` 한 곳에서 본다. 요소 종류나 부분 꼴을 더하면 둘과
  `geometry.ts` 의 `partIndex`, `partRect`, `element-html.ts` 를 함께 고치고 `bun run render:sample` 로 본다.
- 검사는 던지지 않고 이유 목록을 돌려준다(맞춤 도구가 `isError` 로 Claude 에게 돌려준다).
- 글자 크기, 색은 `theme.ts` 한 곳이다. 넘침 어림과 장면 쪽이 같은 값을 쓴다.

## 장면 쪽

- 모습은 시각 t 의 순수 함수다(`page-runtime.ts` 의 `__seek`). 시계, 난수, CSS 전이(transition), 애니메이션을 쓰지
  않는다. 쓰면 프레임마다 모습이 달라지고, 멈춘 구간을 다시 쓰는 최적화가 틀린다.
- 움직임을 더하면 `timeline.ts` 의 `animationWindows` 에 그 구간을 넣는다. 빠뜨리면 그 움직임이 찍히지 않는다.
- `page-runtime.ts` 는 `toString()` 으로 쪽에 실린다. 바깥 것을 가져오지 않고, DOM 타입은 파일 안에 좁게 적는다
  (서버 타입 검사에 DOM 을 넣으면 Bun 타입과 부딪친다).
- 글꼴과 KaTeX CSS 는 `file://` 이라 쪽을 파일로 써서 연다(`StageBrowser`).

## 3D 장면과 소리

- 그리개는 `server/stage/`(브라우저에서만 도는 three.js, 따로 타입 검사)다. 서버는 `stage/data.ts` 의 타입과 상수만 가져온다.
  `stage-bundle.ts` 가 묶어 쪽에 싣고, 실행 파일에는 `scripts/build.ts` 가 넣는다.
- 3D 도 시각 t 의 순수 함수다. 난수는 `kit.ts` 의 `rnd(i)` 를 쓰고, 앞 프레임의 상태를 기억하지 않는다.
- 종류나 샷을 더하면 `api/visual.ts` 의 `WORLD_SHOTS`, `stage/worlds/`, `world-guide.ts` 의 `WORLD_GUIDE`,
  `scripts/samples/worlds.json` 을 함께 고친다. 샷의 일이 벌어지는 시각은 `EVENT_DELAY` 한 곳이고 그림과 효과음이 같이 쓴다.
- `custom` 은 AI 가 주제마다 짓는 장면이다(`api/visual.ts` 의 `WorldModel`). AI 가 쓴 코드를 실행하지 않는다. 값과 셈 식만 받고,
  식은 `stage/expr.ts` 가 읽어 계산한다(`eval`, `Function` 을 쓰지 않는다). 더 많은 표현이 필요하면 이 언어에 함수나 모양을 더하고,
  코드를 받는 길을 열지 않는다. 고치면 `model-schema.ts`, `model-check.ts`, `stage/worlds/custom.ts`, `lecture/world-guide.ts`,
  `scripts/samples/models.json` 을 함께 본다. 소리와 흔들림은 샷의 느낌이 정한다(`actOf`).
- 장치 번호는 설계에서 1부터, 그리개에서 0부터다(`world-data.ts` 가 바꾼다).
- 색은 `TONE_COLORS` 를 바로 쓰지 않는다. 쪽은 `toneVar`, 그리개는 서버가 푼 값을 쓴다(시리즈마다 `PALETTES` 가 다르다).
- 음악과 효과음은 `synth.ts`, `music.ts`, `sound.ts` 가 만든다. 바깥 음원을 넣지 않는다(저작권). 소리는 조각과 따로라 `SEGMENT_VERSION` 과
  상관없다.

## 장면 조각

- 영상은 제목 화면과 장면마다 조각(`segments/<키>.mp4`)으로 찍어 다시 압축하지 않고 이어 붙인다(`segments.ts`,
  `frames.ts`). 키는 그 조각만의 쪽(그 장면과 바로 앞 장면)의 해시다. 앞 장면은 새 장면이 나타나는 동안 밑에 보인다.
- 모습에 영향을 주는 것은 모두 쪽(HTML)에 들어가야 한다. 쪽에 드러나지 않는 것(화질, ffmpeg 인자)을 바꾸면
  `SEGMENT_VERSION` 을 올린다. 올리지 않으면 옛 조각이 섞인다.
- 장면 번호나 전체 진행처럼 자리에 따라 달라지는 것을 쪽에 넣으면 장면 하나를 넣고 뺄 때 모두 다시 찍는다.
- 장면 길이는 프레임의 배수다(`timeline.ts` 의 `frameEnd`). 어긋나면 이어 붙인 화면과 소리가 밀린다.
- 조각의 인코딩에 B 프레임을 켜지 않는다(`-bf 0`). 켜면 조각의 시각이 0 에서 시작하지 않는다.
- `__fit` 은 숨긴 장면을 잴 수 없다(크기가 0). 재는 동안 장면을 보인다.

## 바깥 프로그램

- 브라우저와 ffmpeg 는 `tools-locate.ts` 로 찾고, 자식 환경은 core `cleanEnv()` 로 준다.
- ffmpeg 가 먼저 끝나면 입력 관이 끊긴다(`EPIPE`, Bun 1.3.14). 쓰기 오류로 던지지 않고 종료 코드로 판단한다.
- 실제 렌더 시험(`test/render-episode.test.ts`)은 브라우저나 ffmpeg 가 없으면 건너뛴다.

## 영상 작업

- 편 상태는 `src/lecture/episode-service.ts` 만 바꾼다. 실패와 멈춤은 `finishFromJob`(작업 알림)이 맞춘다.
- 자동 이음은 처리기 끝에서 `afterTopics`, `afterWrite` 로 한다. 자동 이음에서 지금 끝나 가는 주제 나누기 작업은
  돌고 있는 작업으로 치지 않는다(`topicsJobId`, 빠뜨리면 편 작업이 409 로 막혔다).
- 시험의 렌더는 `harness({ renderEpisode })` 로 가짜를 넘기고, 바깥 프로그램 찾기는 `VIDEO_AGENT_BROWSER`,
  `VIDEO_AGENT_FFMPEG` 에 있는 파일(`process.execPath`)을 준다.

## 음성

- 엔진 고르기는 `speech.ts` 의 `speechFor` 한 곳이다(키가 있으면 Google, 없으면 정적). 처리기에서 따로 고르지 않는다.
- Google 키(`VIDEO_AGENT_GOOGLE_TTS_KEY`)는 비밀 키로 등록되어 자식 환경에 가지 않는다. 오류 글과 로그에 키를 찍지 않는다.
- Google 을 부르는 곳은 모두 `TtsMeter`(`tts-usage.ts`)를 거친다. 부르기 전에 글자 수를 적으므로 한도를 넘는 요청은 나가지 않는다.
  목소리 종류와 무료 한도는 `api/tts.ts` 한 곳이다. 요금표에 없는 목소리는 무료 0자로 둔다.
- 과금 글자 수(`countTtsChars`)는 공백도 센다. 화면의 내레이션 글자 수(`countChars`)와 섞지 않는다.
- 음성 캐시 키는 `voiceKey`(엔진, 목소리, 속도)와 글이다. 목소리나 속도를 바꾸면 새로 읽는다.
- 시험은 `googleSpeech({ fetch })` 로 가짜 응답을 준다. 실제 API 를 부르지 않는다.

## 영상 검증

- 3D 장면에서 가려지면 안 되는 글(장치 이름, 기둥의 값)은 `labelPlane` 이나 `measured` 로 만든다. 그래야 `__stage.boxes()` 가 자리를 준다.
- 얹은 글은 `stage/overlay.ts` 의 `write` 로 쓴다. 자리를 함께 적어 이름과의 겹침을 잰다.
- 확실한 것만 프로그램의 지적으로 남긴다. 카메라가 다가가 가장자리에 걸린 이름처럼 문제가 아닐 수 있는 것은 `hints` 로 주어
  에이전트가 눈으로 정한다. 틀린 지적은 고쳐 쓰기를 두 번 돌리고 공개 준비까지 막는다.

## 유튜브

- Google 호출은 `src/youtube/` 만 한다. 서비스는 `fetch` 를 주입받고(`ServicesOptions.fetch`), 시험은
  `test/support/fake-google.ts` 를 넘긴다. 시험에서 실제 Google 을 부르지 않는다.
- OAuth 보안 비밀(`VIDEO_AGENT_GOOGLE_CLIENT_SECRET`)과 새로 고침 토큰은 응답, 로그, 오류 글에 싣지 않는다.
- 영상이 올라간 뒤의 단계(자막, 썸네일, 재생목록)는 실패해도 작업을 실패로 끝내지 않는다. 다시 올리면 새 영상이 생긴다.
- `videos.update` 는 보낸 부분(`status`, `snippet`)을 통째로 바꾼다. 지금 값을 읽어 고친 뒤 보낸다.
- 공개 범위, 제목과 설명, 썸네일 고치기는 화면에서 보낸 요청만 받는다(core `fromPage`).

## 화면

- 재생목록은 `web/src/screens/playlist/`, 영상 하나의 단계는 `web/src/screens/video/` 다. 옛 주소(`topics`, `lecture`, `publish`, `upload`)는
  옛 알림에 남아 있어 재생목록으로 연다. API 의 `/lecture` 는 모바일이 쓰므로 이름을 바꾸지 않는다.
- 영상의 단추 고르기는 `web/src/lib/lecture.ts` 의 `episodeActions` 한 곳이고, 어느 단계에 보일지는 `actionsOn` 이 나눈다.
  서버가 같은 조건을 409 로 막는다.
- 「채널」의 목록(`GET /api/channel`)은 기록만 읽어 유튜브 연결이 없어도 보인다. 이 플랫폼으로 업로드한 영상만 안다.
- 통계를 읽을 때 유튜브의 공개 범위가 기록과 다르면 기록을 맞춘다(`YouTubeService.stats` 의 `onPrivacy`).
- 유튜브 제목, 설명 고치기 칸은 유튜브의 지금 값을 읽은 뒤에만 저장을 켠다(빈 설명으로 덮지 않게).
- 시연(`bun run demo`)은 강의 예시 프로젝트를 넣고 가짜 Google 에 미리 연결한다(`VIDEO_AGENT_DEMO_YOUTUBE=0` 이면 안 함).

## 설정

- Google 값(목소리 키, OAuth 클라이언트 ID 와 보안 비밀)은 `src/config/google-settings.ts` 한 곳에서 읽는다. 화면 값(DB
  `setting`)이 먼저고 없으면 `.env` 다. `config.tts.googleKey`, `config.youtube` 를 직접 읽지 않는다.
- 비밀 값은 응답에 싣지 않고 출처(`screen`, `env`, null)만 준다. 클라이언트가 바뀌면 유튜브 연결을 지운다.
