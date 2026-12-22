# 강의 노트로 유튜브 강의 영상 만들기

2026-12-21. 사용자와 정한 방향(아래 「정한 것」)으로 Video Agent 를 넓힌다. 지금 쓰는 곳은 대학원 강의
정리 노트(`Lib0823/Sogang_AI.SW-GraduateSchool`, 녹음 기반 요약)이고, 끝에는 누구나 쓰는 공용 제품이다.

## 정한 것

1. 입력은 강의 정리 노트(md) 하나. 강의자료(PDF, PPTX)는 선택으로 올리고 참고로만 읽는다.
2. 화면은 새로 그린다. 교수 슬라이드의 그림과 문장을 그대로 쓰지 않는다(공개 영상 저작권).
3. 목소리는 AI 음성(TTS)으로 전부 자동.
4. 화면은 코드로 그리는 애니메이션 도식(개념도, 격자, 표, 수식, 그래프)이 기본. 이미지 생성 AI 는 분위기용으로만 조금.
5. 강의 하나를 주제별 10분 안팎의 여러 편으로 나눈다.
6. 기본은 끝까지 자동으로 만들어 유튜브에 비공개로 올리고, 사용자가 확인한 뒤 「공개」 단추를 누른다. 설정으로
   「주제 나누기 승인」, 「대본 승인」 단계를 켤 수 있다.
7. 올린 영상 관리: 과목별 재생목록 자동 정리, 조회수와 시청 시간 통계, 제목, 설명, 썸네일 고치기. 댓글은 뺀다.
   모바일은 나중.

## 흐름

```
노트(md) + 자료(선택)
  -> [Claude] 주제 나누기: 편 목록(제목, 다룰 절, 목표 길이)          (설정: 승인 대기)
  -> 편마다 [Claude] 대본과 화면 설계: 장면, 요소, 박자(내레이션)     (설정: 승인 대기)
  -> 편마다 [서버] 음성(TTS) -> 시간표 -> 장면 찍기 -> mp4, 자막, 썸네일
  -> 편마다 [서버] 유튜브 비공개 올리기, 자막 올리기, 과목 재생목록에 넣기
  -> 사람: 미리보기 후 「공개」
```

- Claude 는 지금처럼 파일을 쓰지 않고 맞춤 도구로 기록만 남긴다(`save_topics`, `save_episode_visual`). 서버가 검사하고
  틀리면 이유를 `isError` 로 돌려준다(`src/render/visual-check.ts`).
- 기존 기획, 대본, 장면 흐름(사람이 찍는 영상)은 그대로 둔다. 강의 영상은 새 영역 「강의」로 따로 둔다
  (과목 -> 강의 -> 편). 작업 줄, 실행기, 자료 올리기, 실시간 알림은 함께 쓴다.

## 화면 설계(장면 언어)

`server/src/api/visual.ts`. 화면 좌표는 16 x 9 칸(1칸 = 120px). 장면은 요소와 박자의 줄이다.

- 요소: `text`, `bullets`, `box`(rect, round, cylinder, circle), `arrow`, `grid`(배열, 디스크 줄무늬), `table`,
  `formula`(KaTeX), `chart`(bar, line), `code`.
- 부분: 목록 항목 `list.2`, 격자 줄과 칸 `disks.r1`, `disks.c3`, `disks.r1c3`, 표 줄 `t.r2`, 그래프 계열 `c.s1`.
- 박자: `say`(내레이션), `show`(나타남), `focus`(그 박자 동안 강조), `hide`(사라짐).
- 박자 길이는 음성의 실제 길이다. 그래서 말과 화면이 어긋나지 않고, 단어 시각 정렬이 필요 없다.
- 시료: `server/scripts/samples/raid-0.json`(3주차 RAID 노트 일부, 5장면 2분).

## 렌더러

`server/src/render/`. 장면 언어를 HTML 한 장으로 만들고(`page.ts`), 브라우저(Playwright 로 띄운 Chrome)에서
`__seek(t)` 로 시각마다 그려 찍고, ffmpeg 로 소리와 묶는다(`frames.ts`).

- 왜 직접: Remotion 은 회사 사용에 유료 허가가 필요하고(공용 제품에 걸림), Manim 은 Python 과 LaTeX 설치가 무겁다.
  HTML, SVG, KaTeX 면 도식 종류를 늘리기 쉽고, 결과가 시각의 순수 함수라 시험하기 쉽다.
- 움직이는 구간만 새로 찍고 멈춘 구간은 앞 프레임을 다시 보낸다. 시료 2분 영상이 3535프레임 중 532개만 찍어
  컨테이너(CPU 몇 개)에서 56초 걸렸다. 10분 편이면 4~5분 어림.
- 장면마다 조각으로 찍어 캐시하고(`segments/`) 이어 붙인다(0.18.0). 한 장면을 고치면 그 장면과 바로 뒤 장면만 다시
  찍는다. 같은 시료에서 장면 하나를 고쳐 다시 만들 때 58초가 23초로 줄었고, 처음부터 만든 영상과 모든 프레임이 같았다.
- 글꼴은 Pretendard(OFL, 패키지로 받는다), 수식은 KaTeX. 넘치는 글은 쪽에서 글자를 줄여 맞추고(`__fit`), 검사
  단계에서 크게 넘치면 거절한다.
- 결과: `episode.mp4`(1080p30, H.264, AAC), `narration.wav`, `captions.srt`(박자 글과 시각으로 만든다),
  `poster.png`(썸네일 바탕), 유튜브 챕터(제목 있는 장면, 셋 이상이고 10초 이상일 때).
- 같은 목소리와 글의 음성은 캐시한다(`speech/<해시>.wav`). 화면만 고쳐 다시 만들 때 TTS 값을 아낀다.
- 필요한 것: Chrome 이나 Chromium(없으면 `bunx playwright-core install chromium`), ffmpeg. 설정 키
  `VIDEO_AGENT_BROWSER`, `VIDEO_AGENT_FFMPEG` 은 2단계에서 `ENV_KEYS` 에 넣는다.

## 음성(TTS)

포트 `SpeechEngine`(`src/render/speech.ts`). 시험과 시연은 정적(`silentSpeech`).

- 첫 엔진: Google Cloud Text-to-Speech, Chirp 3 HD 한국어 목소리. 월 100만 자 무료, 그 뒤 100만 자당 30달러
  (2026-12 가격표). 10분 편이 3천~3천5백 자라 강의 하나(4~5편)는 2만 자 안팎이다. 유튜브와 같은 Google Cloud 프로젝트를
  쓸 수 있다. 키는 `.env` 에 둔다.
- 구현: `src/render/google-tts.ts`(REST `text:synthesize`, `X-Goog-Api-Key` 머리글, LINEAR16 24kHz). 글은 4500바이트
  안팎으로 문장에서 끊어 부르고 이어 붙인다. 429, 5xx 는 세 번까지 1, 2, 4초 뒤 다시, 401, 403 은 키 안내로 실패.
  키는 `registerSecretKeys` 로 자식 프로세스(Claude)에 가지 않는다. 키가 없으면 `speechFor` 가 정적을 고른다.
- 엔진을 바꿔 끼울 수 있게 둔다(OpenAI, ElevenLabs, 네이버 CLOVA Voice 등).

## 유튜브

YouTube Data API v3, 사용자 본인의 Google Cloud OAuth 클라이언트(데스크톱 앱)와 루프백(127.0.0.1) 받기.

- 2026-11-02 부터 검증 안 된 API 프로젝트로 올린 영상도 비공개로 잠기지 않는다(2020-07 정책 폐지). 그래서 앱이
  비공개로 올리고 나중에 API 로 공개로 바꿀 수 있다.
- 올리기 몫은 2026-06 부터 따로다(`videos.insert` 1단위, 하루 100편 기본).
- OAuth 동의 화면을 「테스트」로 두면 새로 고침 토큰이 7일에 끊긴다. 개인용은 「프로덕션」(검증 안 함, 경고 화면 한
  번)으로 둔다.
- 하는 일: 비공개 올리기(제목, 설명에 챕터, 태그), 자막(`captions.insert`), 썸네일(`thumbnails.set`), 과목 재생목록
  만들고 넣기, 공개로 바꾸기, 제목, 설명, 썸네일 고치기, 통계(Data API 조회수, Analytics API 시청 시간).
- 구현(0.13.0, `src/youtube/`): PKCE S256 과 `state`, 받기 주소 `http://127.0.0.1:<포트>/api/youtube/callback`. 권한은
  `youtube.force-ssl`(자막에 필요, 올리기와 고치기를 덮는다)과 `yt-analytics.readonly`. 새로 고침 토큰은 DB 한 행
  (`youtube_account`)에만 두고 응답에 싣지 않는다. 취소된 토큰(`invalid_grant`)이면 그 행을 지운다.
- 올리기 작업 `UPLOAD`(서버만): 재개 가능 올리기 -> 자막 -> 썸네일(poster 를 1280x720 JPEG 로) -> 과목 재생목록.
  영상이 올라간 뒤의 단계 실패는 작업을 실패로 만들지 않는다(다시 하면 같은 영상이 또 올라간다). 분류는 교육(27),
  AI 목소리라 `containsSyntheticMedia` 를 켠다. 렌더가 끝나면 자동 올리기(설정 `autoUpload`, 기본 켬, 연결했을 때만).
  다시 만든 편은 이미 올렸으면 자동으로 다시 올리지 않는다.
- 과목 이름은 강의 설정 `course`(비우면 프로젝트 이름)이고 재생목록은 과목마다 하나(`youtube_playlist`).

## 단계(PR)

1. 화면 설계 형식, 검사, 렌더러, 시료 영상(이 문서와 함께, 0.10.0).
2. 과목, 강의, 편 기록과 「강의」 작업: 노트 가져오기(올리기, GitHub 경로), 주제 나누기, 편 대본과 화면 설계, 자동 이음과
   승인 설정, 렌더 작업.
3. Google TTS 엔진(0.12.0). 설정 화면은 5단계 화면과 함께.
4. 유튜브 연결(OAuth), 비공개 올리기, 자막, 재생목록, 공개 단추(0.13.0, API). 화면은 5단계와 함께.
5. 「강의 영상」 화면과 올린 영상 관리: 통계, 공개, 제목, 설명, 썸네일 고치기(0.14.0). 화면의 판단은
   `web/src/lib/lecture.ts`, 시연은 `scripts/demo-lecture.ts`(가짜 Claude, 실제 렌더, 가짜 유튜브).
6. 분위기 이미지(이미지 생성 AI, 선택).

## 사람 손이 필요한 것

- Google Cloud 프로젝트 하나: YouTube Data API, YouTube Analytics API, Text-to-Speech API 켜기, OAuth 클라이언트
  (데스크톱) 만들기, TTS 키. 4단계 전에 안내한다.
- 실제 Claude 로 돌려 보기(`video:smoke`)는 사용자 PC 에서(클라우드 컨테이너의 Claude Code 는 로그인이 없다).
