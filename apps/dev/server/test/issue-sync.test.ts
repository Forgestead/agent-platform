import { afterEach, describe, expect, test } from 'bun:test';

import type { ReviewPass, ReviewRequest, ReviewRun } from '../src/agent/coding-agent.ts';
import type { AutoMergeMode } from '../src/api/agent.ts';
import { parseMergeGate } from '../src/issue/merge-gate-text.ts';
import { type RawValues, writeProjectSettings } from '../src/issue/project-settings.ts';
import {
  reasonConflictLeft,
  reasonConflictRebuttal,
  reasonGateHeld,
  reasonMergeBaseFailed,
  reasonObserveHold,
  reasonSyncMax,
  reasonSyncPushFailed,
} from '../src/issue/texts.ts';
import { ciRun, DESIGN, editing, fakeSha, type Harness, harness, issue, result, SHA1, SUMMARY } from './support/issue-harness.ts';

/**
 * 기준 브랜치 합치기(3.9.0) 시험: 충돌(DIRTY) → 봇이 합치고 같은 수정 세션이 풀기, 관문의 뒤처짐(BEHIND) → 봇이 합쳐 따라잡기,
 * patch-id 가 같은 리뷰 재사용, 관문 「같은 변경」의 patch-id, 병합 직전 기준 브랜치 되감기 확인.
 */

const PASS = result('## 판정\nPASS\n## 근거\n- 요구 사항을 충족한다');
const RESOLVED = result('## 변경 요약\n- A.java: 충돌 풂\n## 검증 결과\n- 없음\n## 반박\n없음');
const BRANCHES: RawValues = { devBranch: 'develop', deployBranch: 'main' };
const MERGE_MSG = 'merge: develop 을 합침 (#1)';

let open: Harness[] = [];

function setup(mode: AutoMergeMode = 'on'): Harness {
  const h = harness({ autoMerge: mode });
  h.github.add('acme/shop', [issue(1)]);
  writeProjectSettings(h.settings, 'acme/shop', BRANCHES);
  h.automation.setPrAutomation(true);
  h.git.pushCleans = true;
  open.push(h);
  return h;
}

afterEach(() => {
  for (const h of open) {
    h.close();
  }
  open = [];
});

async function check(h: Harness): Promise<void> {
  h.service.checkPrs();
  await h.settle();
}

async function toCiWait(h: Harness): Promise<void> {
  h.agent.script.push(result(DESIGN));
  await h.service.scan();
  await h.settle();
  h.agent.script.push(result(SUMMARY), PASS);
  h.service.injectReply('진행', 1);
  await h.settle();
  h.service.injectReply('진행', 1);
  await h.settle();
  expect(h.session(1).state).toBe('CI_WAIT');
}

const pass = (over: Partial<ReviewPass> = {}): ReviewPass => ({
  engine: 'code-review',
  ran: true,
  why: null,
  raw: '(none)',
  findings: [],
  capped: false,
  denials: 0,
  toolErrors: 0,
  ...over,
});

function clean(): ReviewRun {
  return { passes: [pass()], result: result('(none)', { turns: 2, toolCalls: 4 }) };
}

function cleanAfter(fn: (request: ReviewRequest) => void): (request: ReviewRequest) => Promise<ReviewRun> {
  return async (request) => {
    fn(request);
    return clean();
  };
}

function itemOf(h: Harness, key: string) {
  return parseMergeGate(h.session(1).mergeGate)?.items.find((i) => i.key === key);
}

function pushedOf(h: Harness): string[] {
  return JSON.parse(h.session(1).pushedShas) as string[];
}

/** CI 를 통과로 두고 확인 — 칸이 있으면 리뷰·관문까지 돈다. */
async function passCi(h: Harness, mergeState = 'CLEAN'): Promise<void> {
  h.github.setPr(1, { checks: [ciRun('test', 'SUCCESS')], mergeStateStatus: mergeState });
  await check(h);
}

describe('충돌(DIRTY): 봇이 기준 브랜치를 합친다', () => {
  test('충돌 없이 합쳐지면 병합 커밋을 먼저 적고 올려 새 head 로 CI 부터', async () => {
    const h = setup('off');
    await toCiWait(h);
    const runs = h.agent.requests.length;
    h.github.setPr(1, { mergeStateStatus: 'DIRTY', checks: [ciRun('test', null)] });
    await check(h);
    const merged = fakeSha(2);
    expect(h.session(1)).toMatchObject({ state: 'CI_WAIT', headSha: merged, ciState: 'pending', syncRounds: 1, waitReason: null });
    expect(pushedOf(h)).toEqual([SHA1, merged]);
    expect(h.git.pushed.at(-1)).toEqual({ branch: 'fix/1', message: MERGE_MSG });
    expect(h.git.calls).toContain('fetchBase develop');
    expect(h.git.calls).toContain('mergeBaseInto develop keep');
    expect(h.agent.requests).toHaveLength(runs); // 충돌이 없으면 에이전트를 부르지 않는다
    expect(h.sent.map((m) => m.text).join('\n')).toContain('기준 브랜치 합치기 시작 acme/shop#1 (1/2회차)');
    expect(h.log(1).join('\n')).toContain('origin/develop 을(를) 합침 — 충돌 없음');
  });

  test('충돌이면 같은 수정 세션이 풀고, 표시가 없으면 병합 커밋으로 올린다', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.git.mergeOutcome = 'conflict';
    h.git.conflictPaths = ['A.java', 'B.java'];
    h.agent.script.push(editing(h.git, ['A.java', 'B.java'], RESOLVED));
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    const req = h.agent.requests.at(-1)!;
    expect(req.resume).toBe(true);
    expect(req.prompt).toContain('기준 브랜치 합치기 1/2회차');
    expect(req.prompt).toContain('- A.java\n- B.java');
    expect(h.log(1).join('\n')).toContain('충돌 해결 1회차');
    expect(h.git.calls).toContain('conflictMarkers A.java,B.java');
    expect(h.git.merging).toBe(false);
    expect(h.git.pushed.at(-1)).toEqual({ branch: 'fix/1', message: MERGE_MSG });
    expect(h.session(1)).toMatchObject({ state: 'CI_WAIT', syncRounds: 1 });
  });

  test('충돌 표시가 남으면 올리지 않고 합치기 상태를 둔 채 사람에게', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.git.mergeOutcome = 'conflict';
    h.git.markersLeft = ['A.java'];
    h.agent.script.push(editing(h.git, ['A.java'], RESOLVED));
    const pushes = h.git.pushed.length;
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', waitReason: reasonConflictLeft(['A.java']) });
    expect(h.git.pushed).toHaveLength(pushes);
    expect(h.git.merging).toBe(true);
  });

  test('세션이 풀지 못하고 까닭을 적으면 그 까닭으로 사람에게', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.git.mergeOutcome = 'conflict';
    h.git.markersLeft = ['A.java'];
    h.agent.script.push(result('## 변경 요약\n없음\n## 검증 결과\n없음\n## 반박\n두 쪽 의도가 맞서 판단할 수 없음'));
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', waitReason: reasonConflictRebuttal('두 쪽 의도가 맞서 판단할 수 없음') });
  });

  test('합치기 상한을 다 쓰면 사람에게 — 뒤처짐과 충돌을 함께 센다', async () => {
    const h = setup('off');
    h.automation.setSyncMax(1);
    await toCiWait(h);
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'CI_WAIT', syncRounds: 1 });
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', waitReason: reasonSyncMax(1, false), syncRounds: 1 });
  });

  test('받은 기준 브랜치가 이미 들어 있으면 헛돌지 않고 사람에게', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.git.mergeOutcome = 'upToDate';
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1).state).toBe('MERGE_WAIT');
    expect(h.session(1).waitReason).toBe(reasonMergeBaseFailed('origin/develop 이(가) 이미 들어 있는데 GitHub 은 충돌으로 봅니다'));
  });

  test('푸시가 실패하면 병합 커밋을 버리고 사람에게 — 적은 SHA 는 둔다(C7)', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.git.failing.set('pushFollowUp', new Error('rejected'));
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', waitReason: reasonSyncPushFailed('rejected'), headSha: SHA1 });
    expect(pushedOf(h)).toEqual([SHA1, fakeSha(2)]);
  });

  test('PR 뒤 자동화를 끄면 합치지 않고 사람에게', async () => {
    const h = setup('off');
    await toCiWait(h);
    h.automation.setPrAutomation(false);
    h.github.setPr(1, { mergeStateStatus: 'DIRTY' });
    await check(h);
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', syncRounds: 0 });
    expect(h.git.calls).not.toContain('mergeBaseInto develop keep');
  });
});

describe('뒤처짐(BEHIND): 관문에서 봇이 따라잡는다', () => {
  test('on · 병합 가능 상태만 걸림 → 합쳐 올림 → CI → 리뷰 재사용(patch-id) → 자동 병합', async () => {
    const h = setup('on');
    await toCiWait(h);
    h.agent.reviewScript.push(clean());
    await passCi(h, 'BEHIND');
    const merged = fakeSha(2);
    expect(h.session(1)).toMatchObject({ state: 'CI_WAIT', headSha: merged, syncRounds: 1 });
    expect(itemOf(h, 'state')).toMatchObject({ ok: false, detail: 'BEHIND' });
    expect(h.log(1).join('\n')).toContain('기준 브랜치보다 뒤처짐 — 봇이 합쳐 따라잡습니다');

    await passCi(h, 'CLEAN');
    expect(h.agent.reviewRequests).toHaveLength(1); // 다시 리뷰하지 않았다
    const rows = h.reviews.listFor(1);
    expect(rows[0]).toMatchObject({ round: 2, headSha: merged, verdict: 'pass', engine: 'code-review', raw: null });
    expect(rows[0]!.why).toStartWith('같은 변경(patch-id) — 1회차 리뷰 결과를 씀');
    expect(h.session(1)).toMatchObject({ state: 'DONE', mergeKind: 'auto' });
    expect(h.github.merges.at(-1)).toMatchObject({ sha: merged });
    expect(itemOf(h, 'same')).toMatchObject({ ok: true });
  });

  test('patch-id 가 달라지면(충돌을 풀며 바뀜 등) 다시 리뷰한다', async () => {
    const h = setup('on');
    await toCiWait(h);
    h.agent.reviewScript.push(clean(), clean());
    await passCi(h, 'BEHIND');
    h.git.patch = 'beef'.padEnd(40, '0');
    await passCi(h, 'CLEAN');
    expect(h.agent.reviewRequests).toHaveLength(2);
    expect(h.session(1)).toMatchObject({ state: 'DONE', mergeKind: 'auto' });
  });

  test('observe 면 따라잡지 않고 보류만 적는다', async () => {
    const h = setup('observe');
    await toCiWait(h);
    h.agent.reviewScript.push(clean());
    await passCi(h, 'BEHIND');
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', waitReason: reasonObserveHold(['병합 가능 상태']), syncRounds: 0 });
  });

  test('다른 항목도 걸렸으면 따라잡지 않는다', async () => {
    const h = setup('on');
    h.automation.setMergeDailyCap(0);
    await toCiWait(h);
    h.agent.reviewScript.push(clean());
    await passCi(h, 'BEHIND');
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', syncRounds: 0 });
    expect(h.session(1).waitReason).toBe(reasonGateHeld(['병합 가능 상태', '브레이크']));
  });
});

describe('관문의 patch-id 와 병합 직전 확인', () => {
  test('리뷰가 본 변경과 지금 범위의 patch-id 가 다르면 「같은 변경」에 걸린다', async () => {
    const h = setup('on');
    await toCiWait(h);
    h.agent.reviewScript.push(cleanAfter(() => (h.git.patch = 'beef'.padEnd(40, '0'))));
    await passCi(h);
    expect(itemOf(h, 'same')).toMatchObject({ ok: false, detail: '리뷰한 변경과 다름(patch-id)' });
    expect(h.github.merges).toEqual([]);
  });

  test('관문 뒤 기준 브랜치가 되감겼으면 자동 병합 요청을 보내지 않는다', async () => {
    const h = setup('on');
    h.git.ancestor = false;
    await toCiWait(h);
    h.agent.reviewScript.push(clean());
    await passCi(h);
    expect(h.session(1)).toMatchObject({
      state: 'MERGE_WAIT',
      waitReason: reasonGateHeld(['기준 브랜치가 되감김']),
      mergeAttemptSha: null,
    });
    expect(h.github.merges).toEqual([]);
    expect(h.git.calls.some((c) => c.startsWith('isAncestor ba5e000 origin/develop'))).toBe(true);
  });
});
