/** 0)~3): 스캔에서 Draft PR 까지. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { api, BASE, check, home } from './app.ts';
import { requests } from './fake-github.ts';
import { AUTO, FIRST_PR, REPO } from './options.ts';
import { git, origin } from './remote.ts';
import { waitFor } from './sessions.ts';

export async function draftPr(): Promise<void> {
  if (AUTO) {
    // 화면 API 로 켠다(설정 쓰기 라우트·화면 요청만 받기도 함께 본다): 자동 병합 on + 이 저장소의 배포 브랜치 자동 병합 허용 —
    // 가짜 저장소에는 main 하나뿐이라 개발 브랜치를 따로 둘 수 없다(관문의 대상 항목이 「개발 브랜치를 정하세요」로 걸린다).
    // 둘 다 정책 시각을 올리지만 PR 을 올리기 전이라 관문을 막지 않는다.
    console.log('0) 자동 병합 켜기(화면 API)');
    const outside = await api('POST', '/api/issue-automation', { which: 'autoMerge', value: 'on' });
    check('화면 밖(Origin 없음) 자동 병합 설정은 받지 않는다', outside.ok === false, outside.result);
    const on = await api('POST', '/api/issue-automation', { which: 'autoMerge', value: 'on' }, { Origin: BASE });
    check('자동 병합 켬', on.ok === true, on.result);
    const deploy = await api('POST', '/api/project-settings', { path: REPO, autoMergeDeploy: 'true' }, { Origin: BASE });
    check('배포 브랜치로도 자동 병합 켬', deploy.ok === true, deploy.result);
  }
  console.log('1) 스캔 → 분석 → 설계 확인');
  const scan = await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  check('스캔이 이슈를 큐에 넣는다', scan.result === '이슈 스캔 완료 — 1건 큐 추가.', scan.result);
  let s = await waitFor(['DESIGN_WAIT']);
  check('설계 확인 대기', s.state === 'DESIGN_WAIT', s.lastError ?? '');
  check('설계안이 있다', (s.designText ?? '').trim().length > 50);
  check(
    '설계안에 화면이 그릴 「한눈에」가 있다',
    /^## 한눈에\s+### 결론\s+\S[\s\S]*^### 달라지는 점\s+- .+ \| .+ \| /m.test(s.designText ?? ''),
  );
  const overview = await api('GET', '/api/agent/overview');
  check('현황: 활성 세션', overview.activeRef === `${REPO}#1` && overview.activeState === 'DESIGN_WAIT');

  if (s.state === 'DESIGN_WAIT') {
    console.log('2) 진행 → 수정 → 검증 → 리뷰 확인');
    const reply = await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
    check('답변 접수', String(reply.result).startsWith(`${REPO}#1 에 답변을 전달했습니다`), reply.result);
    s = await waitFor(['REVIEW_WAIT']);
    check('리뷰 확인 대기', s.state === 'REVIEW_WAIT', s.lastError ?? '');
    check('변경 요약이 있다', (s.changeSummary ?? '').includes('## 변경 요약'));
    check('검증을 돌렸다', /^(✅ 검증 통과|❌ 검증 실패)/.test(s.verifyResult ?? ''), (s.verifyResult ?? '').split('\n')[0]);
    const diff = await api('GET', '/api/agent/sessions/1/diff');
    check('작업트리 diff 에 수정이 있다', diff.available === true && String(diff.diff).includes('Hello'));
  }

  if (s.state === 'REVIEW_WAIT') {
    console.log('3) 진행 → 푸시 → Draft PR (PR 뒤 자동화 꺼짐 — 기본값)');
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
    s = await waitFor(['DONE']);
    check('완료', s.state === 'DONE', s.lastError ?? '');
    const branch = s.branchName ?? '';
    check('컨벤션 브랜치', /^(feature|fix|refactor|doc|hotfix)\/1$/.test(branch), branch);
    if (branch !== '' && s.state === 'DONE') {
      check('원격 브랜치에 수정이 올라갔다', git(origin, 'show', `${branch}:greet.js`).includes("'Hello, '"));
      const message = git(origin, 'log', '-1', '--format=%B', branch);
      check(
        '커밋 메시지: 컨벤션 제목 + Resolves',
        /^(feat|fix|docs|style|refactor|test|chore)(\(.+\))?: /.test(message) && message.includes('Resolves #1'),
        message.split('\n')[0],
      );
      check('기본 브랜치는 그대로다', git(origin, 'show', 'main:greet.js').includes("'Helo, '"));
    }
    const pull = requests.find((p) => p.method === 'POST' && p.path === `/repos/${REPO}/pulls`);
    check(
      'Draft PR 을 만들었다',
      pull !== undefined && pull.body?.draft === true && pull.body.base === 'main' && pull.body.head === branch,
    );
    check('PR 제목은 Draft: 로 시작한다', String(pull?.body?.title ?? '').startsWith('Draft: '), String(pull?.body?.title ?? ''));
    check(
      '이슈에 코멘트를 남겼다',
      requests.some((p) => p.method === 'POST' && p.path === `/repos/${REPO}/issues/1/comments`),
    );
    check('세션에 PR 주소가 남았다', s.prUrl === `https://github.example/${REPO}/pull/${FIRST_PR}`);
    check('자동화를 끈 세션은 CI 를 지켜보지 않는다', s.prAutomation === false && s.headSha === null && s.ciState === null);
    check('작업트리를 치웠다', !existsSync(join(home, 'work', 'acme__demo__wt', 'issue-1')));
    const committed = await api('GET', '/api/agent/sessions/1/diff');
    check('푸시 뒤에는 커밋 diff 를 보여 준다', committed.available === true && String(committed.diff).includes('Hello'));
  }
}
