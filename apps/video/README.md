# Video Agent

유튜브 영상의 **기획 -> 대본 -> 장면**을 Claude 와 함께 만드는 개인 설치형 플랫폼입니다.
자료(PDF, PPTX, 이미지)와 설명(txt, md)을 올리면 Claude 가 자료를 분석하고, 기획, 대본, 장면을 판(버전)으로
남깁니다. 사람은 판마다 화면에서 검토해 승인하거나 피드백을 줍니다.

- Claude 는 글 파일을 쓰지 않습니다. 맞춤 도구 다섯 개로 **기록**을 남기고, 화면은 그 기록을 칩, 카드, 길이 띠,
  읽는 시간 미터, 스토리보드 격자로 보여 줍니다. 단계 문서(md)는 서버가 기록에서 만듭니다.
- 이 PC 에 설치된 Claude Code 의 로그인(구독)으로 돕니다. API 키를 넣지 않습니다.
- 공통 기능(실행기, 작업 줄, HTTP 바탕)은 [agent-core](https://github.com/Forgestead/agent-core) v0.1.1 태그를 씁니다.

## 화면

화면 속 프로젝트와 자료, 기록은 시연 서버(`bun run demo`, 가짜 Claude)로 만든 예시입니다.

보드: 프로젝트마다 단계 띠(자료 -> 기획 -> 대본 -> 장면 -> 완료)와 자료 수, 검토 대기, 확인할 것.

![보드](docs/screenshots/board.png)

자료: 올린 자료마다 분석 결과(요약, 핵심 칩, 쓸 만한 쪽/슬라이드)와 따로 올린 설명.

![자료](docs/screenshots/materials.png)

기획: 검토 막대(판 고르기, 1판 대비 바뀜 수, 승인, 피드백), 확인할 것과 답, 구성 길이 띠, 구성마다 쓸 자료 칩.
피드백으로 만든 2판이라 바뀐 카드에 「바뀜」이 붙어 있습니다.

![기획](docs/screenshots/plan.png)

대본: 구성마다 읽는 시간 미터(눈금은 배정한 초, 넘치면 「넘침」)와 내레이션, 화면 글.

![대본](docs/screenshots/script.png)

장면: 촬영/화면 종류별 장면 길이 띠와 스토리보드 격자(화면 설명, 내레이션, 자료 출처, 메모).

![장면](docs/screenshots/scenes.png)

## 상태

초기 모델(0.2.0)입니다. 음성, 영상/이미지 생성, 편집, 업로드는 아직 없습니다. 계획은 조직 프로젝트 「영상」
보드에 있습니다.

## 준비

- [Bun](https://bun.sh) 1.3.14 (`server/.bun-version`)
- 로그인된 [Claude Code](https://code.claude.com) (`claude` 명령이 PATH 에 있거나 `.env` 의 `CLAUDE_EXE_COMMAND`)
- Windows, macOS, Linux

## 실행

```bash
cd server && bun install
cd ../web && bun install && bun run build    # 화면 앱 -> server/static/app
cd ../server && bun run dev                    # http://127.0.0.1:8790/
```

- 홈은 `bun run dev` 를 돌린 폴더(`server/`)입니다. 첫 기동 때 홈에 `.env` 틀을 만듭니다(권한 600). 비워 둔 항목은
  기본값으로 돕니다. 키 목록은 `.env.example`.
- 다른 폴더(저장소 루트 등)에서 `bun server/src/main.ts` 로 켜면 그 폴더가 홈이 되어 빈 DB 로 시작합니다. 쓰던 DB 가
  `server/` 에 있으면 기동 로그에 두 경로를 적은 경고가 나옵니다. 끄고 `server/` 에서 다시 켜면 됩니다.
- 데이터는 홈의 `video-agent.db` 파일 하나와 `projects/<번호>/` 폴더(`materials/`, `briefs/`, `outputs/`),
  로그는 `logs/video-agent.log` 입니다.
- 서버는 127.0.0.1 에서만 받습니다. 상태를 바꾸는 요청은 같은 PC 의 화면(Origin 검사)에서만 받습니다.

### 토큰 없이 둘러보기

```bash
cd server && bun run demo      # 임시 홈, Claude 자리는 가짜(끝나면 임시 홈을 지운다)
```

화면과 API, 작업 줄은 진짜이고, 가짜 Claude 가 맞춤 도구를 불러 그럴듯한 기록을 남깁니다. 「도는 중」 화면을 오래
보려면 `VIDEO_AGENT_DEMO_STEP_MS=4000 bun run demo` 처럼 늦춥니다. 실제 서버와 같은 포트(8790)라 함께 띄우지 않습니다.

## 쓰는 흐름

| 화면 | 하는 일 |
|------|---------|
| 보드(`/`, Alt+1) | 프로젝트 만들기, 이름 바꾸기, 지우기. 카드마다 단계 띠(자료 -> 기획 -> 대본 -> 장면 -> 완료)와 자료 수, 검토 대기, 확인할 것 |
| 자료(Alt+2) | 자료(PDF, PPTX, PNG, JPG, WEBP)와 설명(txt, md)을 따로 올린다. 자료는 올리면 바로 분석한다(요약, 핵심 칩, 쓸 만한 곳). 설명은 화면에서 쓰거나 고친다 |
| 기획(Alt+3) | 제목, 대상, 목표, 길이, 말투 카드, 핵심 메시지, 구성 길이 띠(목표 대비), 구성마다 쓸 자료(PDF 는 그 쪽으로 연다) |
| 대본(Alt+4) | 구성마다 내레이션과 화면 글, 읽는 시간 미터(한국어 초당 7자, 배정보다 길면 「넘침」) |
| 장면(Alt+5) | 장면 길이 띠(촬영/화면 종류별 색과 범례), 스토리보드 격자(화면 설명, 내레이션, 자료 출처, 종류, 메모) |

- 기획, 대본, 장면 화면 위에는 **검토 막대**가 있습니다: 판 고르기, 앞 판 대비 새로/바뀜/빠짐 수, 승인, 전체 피드백,
  카드마다 「코멘트」, 단계 문서(md) 열기. 승인하면 다음 단계를 바로 시작합니다.
- Claude 가 묻는 것은 **확인할 것**에 쌓입니다. 답은 다음 판을 만들 때 함께 갑니다. 피드백으로 다시 하기가 새 판 없이
  질문만 남기면, 보낸 피드백은 그 판에 남아 있고 답한 뒤 「피드백 다시 보내기」로 같은 피드백을 다시 보냅니다.
- 앞 단계에 새 판이 저장되면(피드백으로 고친 판 포함) 뒤 단계의 판은 「낡음」이 됩니다. 앞 단계의 새 판을 승인하면
  바로 다음 단계를 새로 만듭니다. 앞 단계가 승인된 채 낡은 판이 남았으면(그 작업이 실패한 경우 등) 「다시 만들기」나
  피드백으로 고칩니다.
- 상단 **작업 줄 단추**에 모든 프로젝트의 도는 작업과 줄 선 작업 수(「1 도는 중 | 2 대기」, 사용량 한도로 멈추면 다시
  도는 시각)가 있습니다. 누르면(Alt+J) **작업과 활동 서랍**이 열려 작업 목록과 실시간 활동(읽은 파일, 남긴 기록),
  걸린 시간, 토큰과 비용, 중단 버튼을 보여 줍니다. 서랍도 모든 프로젝트의 작업을 보이되 지금 프로젝트의 작업을 위에
  두고, 줄마다 프로젝트 이름을 답니다. 화면은 실시간 연결 하나(`/api/events`)로 바로 바뀝니다.
- 단축키: Alt+1~5 화면(탭), Alt+J 작업과 활동 서랍, Alt+T 밝은/어두운 테마. macOS 는 Option 입니다. 입력 칸 안에서는
  글자 입력이 우선이라, Option+글쇠가 글자(독일어 자판의 `@` 등)를 치면 단축키로 쓰지 않습니다. Dvorak 같은 배열에서는
  글쇠에 적힌 글자를 따릅니다.

### 올리기 제한

- 자료: 파일 하나 127MB 까지(화면은 파일마다 따로 올립니다). 옛 PowerPoint(`.ppt`)는 받지 않습니다(`.pptx` 로 저장해
  올립니다). 설계 목표는 200MB 이지만, 지금은 서버의 요청 본문 상한(128MB) 안에 파일 하나가 들어가는 크기로 둡니다.
- 설명: UTF-8 글, 파일 하나 1MB. 작업마다 모든 설명을 합쳐 60,000자까지 Claude 에게 그대로 싣고, 넘는 부분은 줄였다고
  알린 뒤 Claude 가 그 파일(`briefs/<파일>`)을 Read 로 읽게 합니다.
- 확장자와 파일 머리(매직 바이트)가 맞지 않으면 받지 않습니다. PPTX 는 슬라이드 글과 발표자 노트를 뽑아
  `materials/<파일>.pptx.md` 로 둡니다.

## Claude 가 할 수 있는 것

| 작업 | 도구 | 상한 |
|------|------|------|
| 자료 분석(자료 하나마다) | Read, Glob, Grep(프로젝트 폴더 안만), `save_material_notes` | 20분 |
| 기획 | 위 읽기 도구, WebSearch, WebFetch, `save_plan`, `ask_question` | 30분 |
| 대본 / 장면 | 읽기 도구, `save_script` / `save_scenes`, `ask_question` | 30분 |
| 다시 하기(피드백) | 그 단계와 같음, 이전 세션을 이어 쓴다 | 30분 |

- 권한 모드는 `dontAsk` 이고, Bash, Edit, Write, NotebookEdit, MultiEdit 는 금지 목록에 있습니다. 작업 폴더는
  그 프로젝트 폴더입니다. 10분 동안 활동이 없으면 멈춥니다.
- 읽기 도구는 `Read(./**)`, `Glob(./**)`, `Grep(./**)` 규칙으로만 허용합니다. 프로젝트 폴더 밖(다른 프로젝트, 홈의
  파일)을 읽으려 하면 거부됩니다. 자료 속 글이 다른 파일을 읽으라고 시켜도 밖으로 나가지 못하게 하려는 것입니다.
  `bun run video:smoke` 가 실제 Claude 로 이를 확인합니다.
- 이 읽기 범위는 사용자 PC 에 설치된 `claude`(Claude Code) 판의 권한 규칙 처리에 기댑니다. Claude Code 2.1.346 에서
  실측했습니다. `claude` 를 올린 뒤에는 `bun run video:smoke` 의 「읽기 범위」가 통과하는지 다시 보세요.
- 맞춤 도구는 서버에서 입력을 검사합니다(자료가 이 프로젝트의 것인지, PPTX 슬라이드 번호, 겹치는 id, 승인된 앞
  단계의 구성). PDF 쪽 수는 어림이라 쪽 번호를 그것으로 거부하지 않습니다.

## 설정(`server/.env`)

| 키 | 기본 | 뜻 |
|----|------|----|
| `VIDEO_AGENT_MODEL` | Claude Code 기본 | 모델. 예: `sonnet`, `opus`, `haiku` |
| `VIDEO_AGENT_EFFORT` | 기본 | 생각 수준. 예: `low`, `medium`, `high` |
| `CLAUDE_EXE_COMMAND` | 자동 | Claude Code 실행 파일 |
| `VIDEO_AGENT_PORT` | 8790 | 화면 포트 |
| `ACCESS_ALLOWED_ORIGINS` | 없음 | 루프백 밖에서 상태 변경을 허용할 Origin(쉼표). 화면 개발 서버는 `http://127.0.0.1:5190` |
| `ACCESS_ALLOWED_HOSTS` | 없음 | 화면과 API 를 받아 줄 추가 호스트 이름 |

- 0.1.0 에서 0.2.0 으로 옮길 때: `server/.env`(와 OS 환경변수)의 `VIDEO_PORT`, `VIDEO_MODEL`, `VIDEO_EFFORT` 를 각각
  `VIDEO_AGENT_PORT`, `VIDEO_AGENT_MODEL`, `VIDEO_AGENT_EFFORT` 로 이름만 바꿉니다. 0.3.x 까지는 새 키가 비어 있으면 옛 키
  값을 그대로 읽고 기동 로그에 이름을 바꾸라는 경고를 남깁니다(0.4.0 부터는 옛 키를 읽지 않습니다). 새 키와 옛 키에
  모두 값이 있으면 새 키를 쓰고 옛 줄을 지우라고 알립니다. 화면 개발 서버를 쓰면 `ACCESS_ALLOWED_ORIGINS` 의 `:5173` 도
  `:5190` 으로 바꿉니다.

## 개발

```bash
cd server && bun run typecheck && bun run test   # 서버
cd web && bun run typecheck && bun run test && bun run build   # 화면 앱
cd server && bun run video:smoke                 # 실제 Claude(haiku)로 자료 분석과 기획 1판 확인(토큰을 쓴다)
```

- 화면 개발 서버: `cd web && bun run dev` (http://127.0.0.1:5190/, API 는 8790 으로 넘깁니다).
  `server/.env` 에 `ACCESS_ALLOWED_ORIGINS=http://127.0.0.1:5190` 을 넣고 서버를 다시 시작합니다.
- DB 스키마를 바꾸면 `cd server && bun run db:generate` 로 마이그레이션을 만듭니다.
- CI(`.github/workflows/ci.yml`, Ubuntu)는 서버 타입 검사와 시험, 화면 타입 검사와 시험, 빌드를 돌립니다.
- 작업 규칙은 `CLAUDE.md` 에 있습니다.
