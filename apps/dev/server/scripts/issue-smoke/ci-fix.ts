import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { api, check, home, restart } from './app.ts';
import { type FakePull, HEADER, headOf, ISSUE2, issues, logFetches, policyErrors, pulls, requests } from './fake-github.ts';
import { AUTO, REPO, REVIEW, RULE, RULE_BODY } from './options.ts';
import { session, type SessionJson, waitFor } from './sessions.ts';

/** 두 번째 이슈의 세션과 PR. */
export interface PrRun {
  id2: number;
  t: SessionJson;
  pr2: FakePull | undefined;
  firstHead: string;
  fixSession: string | null;
}

/** 4) 의 앞: PR 뒤 자동화를 켜고, CI 실패를 같은 세션이 고칠 때까지. */
export async function ciFix(): Promise<PrRun> {
  const tail = AUTO ? 'PR 리뷰 → 관문 → 자동 병합' : `${REVIEW ? 'PR 리뷰 → 관문(관찰 모드) → ' : ''}병합 대기 → 재시작 → 병합`;
  console.log(`4) PR 뒤 자동화: 일반 PR → CI 실패 → 같은 세션이 고침 → CI 통과 → ${tail}`);
  const on = await api('POST', '/api/issue-automation', { which: 'pr', on: 'true' });
  check('PR 뒤 자동화를 켠다', on.ok === true && String(on.result).startsWith('PR 뒤 자동화 켬'), on.result);
  const level = await api('POST', '/api/issue-automation', { which: 'reviewLevel', value: REVIEW ? 'low' : 'off' });
  check(
    `PR 리뷰 수준을 ${REVIEW ? 'low' : 'off'} 로 둔다`,
    level.ok === true && (await api('GET', '/api/issue-automation')).reviewLevel === (REVIEW ? 'low' : 'off'),
    level.result,
  );
  if (RULE) {
    const saved = await api('POST', '/api/skills', {
      name: 'smoke-review-rule',
      description: 'smoke: PR 리뷰 규칙',
      body: RULE_BODY,
      stages: 'review',
      enabled: 'true',
    });
    check('PR 리뷰 규칙 스킬을 등록한다(단계 review)', saved.ok === true, saved.result);
  }
  issues.push(ISSUE2);
  const scan2 = await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  // 주기 스캔(2분)이 먼저 집었을 수도 있다 — 그때는 0건이고 세션은 이미 있다
  const ov2 = await api('GET', '/api/agent/overview');
  const id2: number = (ov2.sessions as SessionJson[]).find((x) => x.issueNumber === 2)?.id ?? 2;
  check(
    '두 번째 이슈를 큐에 넣는다',
    scan2.result === '이슈 스캔 완료 — 1건 큐 추가.' || (ov2.sessions as SessionJson[]).some((x) => x.issueNumber === 2),
    scan2.result,
  );
  const PR_STAGE = ['CI_WAIT', 'PR_REVIEWING', 'PR_FIXING', 'MERGE_WAIT'];
  let t = await waitFor(['DESIGN_WAIT', 'REVIEW_WAIT', ...PR_STAGE], id2);
  if (t.state === 'DESIGN_WAIT') {
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: String(id2) });
    t = await waitFor(['REVIEW_WAIT', ...PR_STAGE], id2);
  }
  if (t.state === 'REVIEW_WAIT') {
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: String(id2) });
    // PR 확인은 1분마다라, 푸시 직후 확인이 돌면 CI_WAIT 를 1초 안에 지나칠 수 있다
    t = await waitFor(PR_STAGE, id2);
  }
  check('PR 을 올리고 CI 를 지켜본다(PR 단계)', PR_STAGE.includes(t.state) && t.prAutomation, `${t.state} ${t.lastError ?? ''}`);
  const pr2 = pulls.find((p) => p.number === t.prNumber);
  const firstHead = pr2?.firstHead ?? '';
  check(
    'Draft 가 아닌 PR',
    pr2 !== undefined && !pr2.draft && pr2.base === 'main',
    pr2 === undefined ? '' : `#${pr2.number} ${pr2.head} → ${pr2.base}`,
  );
  check(
    'PR 제목에 Draft: 가 없다',
    !String(requests.filter((r) => r.path === `/repos/${REPO}/pulls`).at(-1)?.body?.title ?? '').startsWith('Draft: '),
  );
  check(
    '세션에 PR 번호·전체 SHA 를 남겼다',
    /^[0-9a-f]{40}$/.test(firstHead) && (t.state === 'MERGE_WAIT' || t.headSha === firstHead),
    `${t.prNumber ?? '-'} ${t.headSha ?? ''}`,
  );
  check('작업트리를 남겼다', existsSync(join(home, 'work', 'acme__demo__wt', 'issue-2')));
  if (t.state === 'CI_WAIT') {
    const ovCi = await api('GET', '/api/agent/overview');
    check('CI 확인 중에는 칸을 쥐지 않는다', ovCi.prAutomation === true && ovCi.prIds.includes(id2) && !ovCi.slotIds.includes(id2));
  }
  const fixSession = t.claudeSessionId;
  // 머리글은 실패 로그에만 나오므로 처음 head 에는 있을 수 없다(가짜 CI 가 반드시 실패한다)
  check(
    '처음 head 는 CI 검사에 걸린다',
    firstHead !== '' && policyErrors(firstHead).includes('greet.js'),
    firstHead === '' ? '' : policyErrors(firstHead).join(', '),
  );

  if (t.state === 'CI_WAIT') {
    // 1분 확인이 검사 실패를 보고 같은 수정 세션이 고친다
    t = await waitFor(['PR_FIXING', 'MERGE_WAIT'], id2, 4 * 60_000);
  }
  check('CI 실패를 보고 PR 수정을 시작한다(PR_FIXING)', t.state === 'PR_FIXING', `${t.state} ${t.waitReason ?? t.lastError ?? ''}`);
  if (t.state === 'PR_FIXING') {
    const detail = JSON.parse(t.ciDetail ?? 'null') as {
      headSha: string;
      presence: { kind: string; names: string[] } | null;
      failure: { names: string[]; logs: { name: string; tail: string | null }[] } | null;
    } | null;
    check('CI 판정: 실패(1회차를 셌다)', t.ciState === 'failure' && t.ciFixRounds === 1, `${t.ciState} ${t.ciFixRounds}회`);
    check(
      'CI 유무: 워크플로로 판정',
      detail?.presence?.kind === 'workflow' && detail.presence.names.includes('.github/workflows/ci.yml'),
      JSON.stringify(detail?.presence ?? null),
    );
    check('실패 로그 끝을 받았다', (detail?.failure?.logs[0]?.tail ?? '').includes(HEADER), detail?.failure?.names.join(', ') ?? '');
    check(
      '넘겨받은 로그 주소에는 토큰을 보내지 않는다',
      logFetches.length >= 1 && logFetches.every((a) => a === null),
      `${logFetches.length}회`,
    );
    t = await waitFor(['CI_WAIT', 'MERGE_WAIT'], id2, 8 * 60_000);
    if (t.state === 'CI_WAIT' && pr2 !== undefined) {
      // 새 head 로 CI 를 다시 기다리는 동안 재시작해도 PR 확인을 이어 간다
      check('수정 커밋의 head 로 CI 를 다시 기다린다', t.headSha !== firstHead && t.headSha === headOf(pr2), t.headSha ?? '');
      await restart();
      const r = await session(id2);
      check(
        'CI_WAIT 에서 재시작해도 세션이 남는다',
        r !== null && ['CI_WAIT', 'PR_REVIEWING', 'MERGE_WAIT'].includes(r.state) && r.headSha === t.headSha,
        r?.state ?? '없음',
      );
    } else {
      console.log('    (CI_WAIT 를 1초 안에 지나쳐 이번에는 CI_WAIT 재시작을 건너뜀)');
    }
  }
  return { id2, t, pr2, firstHead, fixSession };
}
