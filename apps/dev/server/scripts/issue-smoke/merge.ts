import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { api, BASE, check, home, restart } from './app.ts';
import type { PrRun } from './ci-fix.ts';
import { graphqlAuth, HEADER, headOf, merges, policyErrors, requests } from './fake-github.ts';
import { REPO, REVIEW } from './options.ts';
import type { ReviewEnd } from './pr-review.ts';
import { git, gitOk, origin } from './remote.ts';
import { events, reviewComments, reviewsOf, session, waitFor } from './sessions.ts';

/** CI 수정 기록: 커밋, 세션, 활동 로그. */
export async function ciFixRecords(
  { id2, pr2, firstHead, fixSession }: PrRun,
  { t, autoMerged }: ReviewEnd,
  reviewFailedRounds: number,
): Promise<void> {
  if ((t.state === 'MERGE_WAIT' || autoMerged) && pr2 !== undefined) {
    // 리뷰 지적 반영 커밋이 가짜 CI 의 머리글 검사에 다시 걸리면 CI 수정이 한 번 더 돈다 — 지적 경로가 돌았으면 1회 이상을 받는다
    check(
      reviewFailedRounds > 0 ? 'CI 수정 1회 이상(리뷰 지적 반영 뒤 다시 걸렸을 수 있다)' : 'CI 수정 1회',
      (reviewFailedRounds > 0 ? t.ciFixRounds >= 1 : t.ciFixRounds === 1) && t.ciState === 'success',
      `${t.ciFixRounds}회 ${t.ciState}`,
    );
    // 자동 병합 뒤에는 PR 브랜치가 지워져 있다 — 브랜치 이름 대신 마지막으로 본 head(SHA)로 견준다
    const prHead = headOf(pr2);
    check('세션의 head 가 원격 PR 브랜치 head 다', t.headSha === prHead, t.headSha ?? '');
    const count = Number(git(origin, 'rev-list', '--count', `main..${prHead}`).trim());
    check(
      '같은 브랜치에 커밋을 더했다(강제 푸시 없이)',
      count >= 2 && gitOk(origin, 'merge-base', '--is-ancestor', firstHead, prHead),
      `커밋 ${count}개`,
    );
    const subjects = git(origin, 'log', '--format=%s', `main..${prHead}`).trim().split('\n');
    check('CI 수정 커밋 메시지', subjects.includes('fix: CI 실패 수정 (#2, 1회차)'), subjects.join(' | '));
    check(
      '수정 세션이 로그에 적힌 머리글을 넣었다',
      policyErrors(headOf(pr2)).length === 0,
      git(origin, 'show', `${headOf(pr2)}:greet.js`).split('\n')[0] ?? '',
    );
    check('같은 수정 세션을 이어 썼다', fixSession !== null && t.claudeSessionId === fixSession);
    const evs = await events(id2);
    const run = evs.find((e) => (e.message ?? '').startsWith('▶ CI 수정 1회차 시작'));
    check('활동 로그: CI 수정 1회차(세션 이어서)', run !== undefined && (run.message ?? '').includes('세션 이어서'), run?.message ?? '');
    if (run !== undefined) {
      const full = await api('GET', `/api/agent/events/${run.id}`);
      check('CI 수정 프롬프트에 실패 로그가 실렸다', String(full?.detail ?? '').includes(HEADER));
    }
    check('PR 확인은 GraphQL 에 토큰을 싣는다', graphqlAuth.length >= 2 && graphqlAuth.every(Boolean), `${graphqlAuth.length}회`);
  }
}

/** 관문을 지난 자동 병합, 또는 재시작 뒤 화면의 병합 버튼. 그리고 병합 뒤 정리. */
export async function merge({ id2, pr2, firstHead }: PrRun, end: ReviewEnd): Promise<void> {
  const { autoMerged } = end;
  let { t } = end;
  if (autoMerged && pr2 !== undefined) {
    // 사람의 병합 요청 없이(화면 버튼 없음) 관문이 본 head 로 병합했다
    check(
      '자동 병합: 관문이 본 head 로 병합했다(저장소 허용 방식 merge)',
      merges.length === 1 && merges[0]!.sha === t.headSha && merges[0]!.method === 'merge',
      JSON.stringify(merges),
    );
    check('자동 병합: 시도 기록의 종류가 auto', t.mergeAttemptKind === 'auto', t.mergeAttemptKind ?? '');
    check(
      '자동 병합은 병합 대기를 거치지 않았다',
      !(await events(id2)).some((e) => e.kind === 'STATE' && (e.message ?? '').endsWith('→ MERGE_WAIT')),
    );
  }

  if (t.state === 'MERGE_WAIT' && pr2 !== undefined) {
    const ov = await api('GET', '/api/agent/overview');
    check('병합 대기는 칸을 쥐지 않는다', ov.prIds.includes(id2) && !ov.slotIds.includes(id2));

    // 병합 대기에서 재시작: 그대로 기다리고, 새 조립의 첫 PR 확인(20초 뒤)도 병합 대기를 건드리지 않는다
    const before = graphqlAuth.length;
    await restart();
    await Bun.sleep(25_000);
    const kept = await session(id2);
    check(
      'MERGE_WAIT 에서 재시작해도 병합 대기가 남는다',
      kept?.state === 'MERGE_WAIT' && kept.headSha === t.headSha && kept.waitReason === t.waitReason,
      kept?.state ?? '없음',
    );
    if (REVIEW) {
      // 재시작 뒤의 확인이 같은 head 를 다시 리뷰하지 않는다
      const after = await reviewsOf(id2);
      check(
        '재시작 뒤에도 리뷰를 다시 돌리지 않는다',
        after.length === reviewComments(pr2.number).length && new Set(after.map((r) => r.headSha)).size === after.length,
        `${after.length}행`,
      );
    }
    check('재시작 뒤 새 조립이 PR 을 다시 확인했다', graphqlAuth.length > before, `${graphqlAuth.length - before}회`);
    check(
      '활동 로그: 재기동 뒤 이어 감',
      (await events(id2)).some((e) => (e.message ?? '').startsWith('봇 재기동 — PR 확인·병합 대기를 이어 갑니다')),
    );

    const head = t.headSha ?? '';
    const refused = await api('POST', '/api/issues-merge', { sessionId: String(id2), sha: head });
    check('화면 밖(Origin 없음) 병합 요청은 받지 않는다', refused.ok === false && merges.length === 0, refused.result);
    const wrong = head === firstHead ? 'f'.repeat(40) : firstHead;
    const stale = await api('POST', '/api/issues-merge', { sessionId: String(id2), sha: wrong }, { Origin: BASE });
    check(
      '보여 준 것과 다른 SHA 의 병합 요청은 받지 않는다',
      stale.ok === false && String(stale.result).includes('PR head 가 바뀌었습니다') && merges.length === 0,
      stale.result,
    );
    const viaReply = await api('POST', '/api/issues-reply', { text: '병합', sessionId: String(id2) });
    await Bun.sleep(1500);
    check('입력칸의 「병합」은 병합하지 않는다', merges.length === 0 && (await session(id2))?.state === 'MERGE_WAIT', viaReply.result);
    const accepted = await api('POST', '/api/issues-merge', { sessionId: String(id2), sha: head }, { Origin: BASE });
    check('병합 버튼 요청을 받는다', accepted.ok === true, accepted.result);
    t = await waitFor(['DONE'], id2, 2 * 60_000);
    check(
      '병합 뒤 완료(human_button)',
      t.state === 'DONE' && t.mergeKind === 'human_button',
      `${t.state} ${t.mergeKind ?? ''} ${t.lastError ?? ''}`,
    );
    check(
      '보여 준 head 로 병합했다(저장소 허용 방식 merge)',
      merges.length === 1 && merges[0]!.sha === head && merges[0]!.method === 'merge',
      JSON.stringify(merges),
    );
  }

  if (t.state === 'DONE' && pr2 !== undefined) {
    check(
      '이슈에 병합 코멘트를 남겼다',
      requests.some(
        (r) =>
          r.method === 'POST' && r.path === `/repos/${REPO}/issues/2/comments` && String(r.body?.body ?? '').includes('`main` 에 병합됨'),
      ),
    );
    check(
      '이슈를 닫았다',
      requests.some((r) => r.method === 'PATCH' && r.path === `/repos/${REPO}/issues/2` && r.body?.state === 'closed'),
    );
    check('브랜치를 지웠다', git(origin, 'branch', '--list', pr2.head).trim() === '');
    check('작업트리를 치웠다', !existsSync(join(home, 'work', 'acme__demo__wt', 'issue-2')));
  }
}
