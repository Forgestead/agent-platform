# agent-core

Forgestead 에이전트 플랫폼들(dev-agent, research-agent, video-agent)이 함께 쓰는 공통 코어입니다.

## 상태

아직 코드가 없습니다. 코어가 될 코드는 지금 [dev-agent](https://github.com/Forgestead/dev-agent) 안에 있고,
두 번째 플랫폼이 실제로 필요로 할 때 이 저장소로 옮깁니다.

## 담을 것 (예정)

- Claude Agent SDK 엔진의 공통 부분: 실행, 스트림 해석, 사용량 한도, 중단
- OS/자식 프로세스 공용 코드, SQLite 마이그레이션, HTTP 접근 보호
- 메신저, 알림, 사용량, 모바일 앱이 쓰는 허브 API
- 화면을 넣은 실행 파일 빌드

각 플랫폼은 이 저장소를 git 태그로 가져다 씁니다(`github:Forgestead/agent-core#v0.x`).
