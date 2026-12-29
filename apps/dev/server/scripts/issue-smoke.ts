/**
 * 이슈 에이전트를 처음부터 Draft PR 까지(기본), 그리고 PR 뒤 자동화를 켠 두 번째 이슈를 CI 수정·PR 리뷰·병합까지 실제로 돌려 본다
 * (토큰을 쓴다 — CI 에서는 돌리지 않는다).
 * 사용: bun run issue:smoke [--no-review] [--rule] [--auto] [--serve]
 *   --no-review: PR 리뷰 수준을 off 로 두고 돈다(CI 통과가 곧 병합 대기 — 3.5.x 와 같은 흐름).
 *   --rule: PR 리뷰 규칙 스킬(단계 review)을 하나 등록하고 돈다 — 둘째 이슈의 변경이 어기기 쉬운 규칙이라 규칙 차례가 지적하고,
 *     「리뷰 지적 반영 → CI → 리뷰」 경로가 실제로 돈다(평소 실행은 리뷰가 처음부터 통과해 이 경로를 보지 못한다).
 *   --auto: 자동 병합 모드 on(3.7.0) — 둘째 이슈가 리뷰를 통과하면 관문을 지나 사람 없이 병합까지 간다. 가짜 저장소에는 개발 브랜치가
 *     없으므로 프로젝트 설정에 「배포 브랜치 자동 병합 허용」을 켠다. 기본 실행은 관찰 모드(observe — 설정의 기본값)라 관문 기록만
 *     남기고 화면의 「병합」으로 병합한다.
 *   --docs: 위 흐름 대신 「참고 문서」만 본다 — 저장소, PC 폴더, 웹에 문서를 두고 이슈 하나를 리뷰 확인까지 돌려, 에이전트가 인덱스에서
 *     관련 문서를 찾아 읽고 이슈에 없는 규칙을 지키는지 본다.
 *     웹 문서는 이 저장소의 `issue-smoke/web-rule.md` 를 GitHub 에서 받는다. `--web-doc <주소>` 로 다른 브랜치의 것을 쓴다.
 *   --checks: 위 흐름 대신 「자동 검사」만 본다 — 린트와 시험이 처음부터 실패하는 저장소에서 이슈 하나를 리뷰 확인까지 돌려, 새 실패만
 *     돌아가고 에이전트가 그것을 고치는지 본다. 작업 공간의 「검사」도 한 번 돌린다. node 와 npm 이 있어야 한다.
 *   --python: `--checks` 의 흐름을 Python 저장소로 돈다(flake8, pytest). 작업 공간은 보지 않는다. python3 과 인터넷(PyPI)이 있어야 한다.
 *   --context7: 위 흐름 대신 공식 문서 조회만 본다 — Vue 2 저장소의 이슈 하나를 리뷰 확인까지 돌려, 에이전트가 진짜 Context7 에서 저장소의 버전에
 *     맞는 문서를 찾아 근거로 적고, 저장소의 내용이 검색어로 나가지 않는지 본다.
 *   --serve: 끝난 뒤 서버를 띄워 둔다 — 결과를 에이전트 화면으로 본다.
 *
 * 진짜인 것: 기동 조립(`createServices`)·HTTP API·상태 기계·git(clone·worktree·커밋·푸시)·Claude Code(haiku)·PR 확인 주기(1분).
 * 가짜인 것: GitHub API(이 스크립트가 띄우는 작은 서버 — REST·GraphQL·CI 결과·작업 로그)와 원격 저장소(임시 폴더의 bare 저장소).
 * 실제 GitHub 저장소에서의 확인은 토큰과 시험 저장소가 있어야 하므로 사람이 한다.
 *
 * 가짜 CI: 워크플로 `ci.yml` 의 `policy` 작업(바깥 액션 `acme/source-policy` — 저장소에는 규칙이 적혀 있지 않다)을 PR head 의
 * 실제 내용으로 판정한다 — PR 이 바꾼 `.js` 파일의 첫 줄이 이번 실행에서 만든 머리글(`HEADER`, 무작위 꼬리)이어야 한다.
 * 머리글은 실패 로그에만 나오므로 처음 head 는 반드시 실패하고, 수정 세션이 로그를 보고 첫 줄에 넣으면 통과한다.
 * (저장소에서 읽을 수 있는 규칙은 haiku 가 미리 지켜 처음 head 가 통과했다 — CHANGELOG 항목 검사도, 워크플로에 적힌
 * eslint `prefer-template` 도. 그러면 CI 수정 경로를 볼 수 없다.)
 * PR 확인 주기는 실제 값(첫 확인 20초 뒤, 그 뒤 60초마다)이라 4) 에 몇 분이 걸린다. 재시작은 같은 프로세스에서 조립을 다시 한다.
 *
 * PR 리뷰(기본 — 수준 low): CI 가 통과하면 실제 리뷰 세션(Claude Code 의 `/code-review`, haiku)이 PR 을 리뷰한다. 리뷰가 통과하든
 * (→ 병합 대기) 지적하든(→ 리뷰 지적 반영 → CI → 리뷰 → 병합 대기) 받는다 — haiku 의 판정은 실행마다 다르다. 확인하는 것:
 * 리뷰 기록(`pr_review`)이 온전히 돈 `/code-review` 의 것인지, PR 코멘트가 회차마다 하나이고 원문·시나리오가 없는지,
 * 같은 head 를 두 번 리뷰하지 않는지.
 *
 * 로그인된 Claude Code 가 설치돼 있어야 한다. 임시 폴더에서 돌리고, 끝나면 폴더를 지운다.
 */
import { api, BASE, check, database, failures, listener, stopServices } from './issue-smoke/app.ts';
import { checksRun } from './issue-smoke/checks.ts';
import { ciFix } from './issue-smoke/ci-fix.ts';
import { context7Run } from './issue-smoke/context7.ts';
import { docsRun } from './issue-smoke/docs.ts';
import { draftPr } from './issue-smoke/draft-pr.ts';
import { github, unknownPaths } from './issue-smoke/fake-github.ts';
import { ciFixRecords, merge } from './issue-smoke/merge.ts';
import { BEFORE_PR, CHECKS, CONTEXT7, DOCS, PYTHON, startedAt } from './issue-smoke/options.ts';
import { reviewAndGate, reviewRecords } from './issue-smoke/pr-review.ts';
import { pythonRun } from './issue-smoke/python.ts';
import { openStream, session, watched } from './issue-smoke/sessions.ts';

const stream = openStream();

try {
  if (DOCS) {
    await docsRun();
  } else if (CONTEXT7) {
    await context7Run();
  } else if (CHECKS) {
    await checksRun();
  } else if (PYTHON) {
    await pythonRun();
  } else {
    await draftPr();
    const pr = await ciFix();
    const end = await reviewAndGate(pr.id2);
    const reviewFailedRounds = await reviewRecords(pr, end);
    await ciFixRecords(pr, end, reviewFailedRounds);
    await merge(pr, end);
  }

  check('실시간 이벤트를 받았다', stream.count() > 10, `${stream.count()}건`);
  const status = await api('GET', '/api/system/status');
  // `--docs`, `--checks`, `--python` 은 리뷰 확인에서 끝나 세션이 답을 기다린다
  if (!BEFORE_PR) {
    check('끝난 뒤에는 바쁘지 않다', status.busy === 0, String(status.busy));
  }
} catch (e) {
  check('끝까지 돈다', false, (e as Error).message);
  const s = await session(watched()).catch(() => null);
  if (s !== null) {
    console.log(`    세션 ${watched()} 상태 ${s.state}, 까닭: ${s.waitReason ?? '(없음)'}, 오류: ${s.lastError ?? '(없음)'}`);
  }
}

if (unknownPaths.size > 0) {
  console.log(`\n(가짜 GitHub 가 404 로 답한 경로: ${[...unknownPaths].join(', ')})`);
}
console.log(`걸린 시간: ${Math.round((Date.now() - startedAt) / 1000)}초`);

if (process.argv.includes('--serve')) {
  // 돌린 결과를 화면으로 본다(스테퍼·PR 탭·활동 로그·검증·Diff). Ctrl+C 로 끝낸다
  console.log(`\n화면: ${BASE}/agent#s=${BEFORE_PR ? 1 : 2}  (Ctrl+C 로 끝낸다)`);
  await new Promise<void>((done) => {
    process.on('SIGINT', done);
    process.on('SIGTERM', done);
  });
}

stream.stop();
await stopServices();
await listener.server.stop(true);
await github.server.stop(true);
database.close();
console.log(failures.length === 0 ? '\n모두 확인했습니다.' : `\n실패 ${failures.length}건: ${failures.join(', ')}`);
process.exit(failures.length === 0 ? 0 : 1);
