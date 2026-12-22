import { describe, expect, test } from 'bun:test';

import {
  applyMaintainChange,
  isLiveTurn,
  type MaintainActivity,
  type MaintainThread,
  type MaintainTurnView,
  repoDetail,
  repoSummary,
} from '../src/api/maintain.ts';

const turn = (id: number, state: MaintainTurnView['state'] = 'RUNNING', threadId = 1): MaintainTurnView => ({
  id,
  threadId,
  question: `요청 ${id}`,
  answer: null,
  state,
  model: null,
  error: null,
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  elapsedMs: 0,
  createdAt: 1,
  startedAt: null,
  finishedAt: null,
});
const act = (seq: number, turnId: number): MaintainActivity => ({ seq, turnId, at: seq, kind: 'TOOL', message: `활동 ${seq}` });
const thread = (over: Partial<MaintainThread> = {}): MaintainThread => ({ threadId: 1, turns: [turn(1)], activity: [], ...over });

describe('실시간 변경을 대화에 반영하기', () => {
  test('요청은 id 로 바꿔 끼우고, 다른 대화의 것은 버린다', () => {
    const t = thread();
    expect(applyMaintainChange(t, { kind: 'turn', turn: turn(1, 'DONE') }).turns.map((x) => x.state)).toEqual(['DONE']);
    expect(applyMaintainChange(t, { kind: 'turn', turn: turn(9, 'DONE', 9) })).toBe(t);
  });

  test('새 요청이 오면 뒤에 붙이고 앞 요청의 활동을 비운다', () => {
    const next = applyMaintainChange(thread({ activity: [act(1, 1)] }), { kind: 'turn', turn: turn(2) });
    expect(next.turns.map((x) => x.id)).toEqual([1, 2]);
    expect(next.activity).toEqual([]);
  });

  test('활동은 마지막 요청의 것만, 같은 번호는 한 번만, 300줄까지 둔다', () => {
    let t = applyMaintainChange(thread(), { kind: 'activity', activity: act(1, 1) });
    expect(applyMaintainChange(t, { kind: 'activity', activity: act(1, 1) })).toBe(t);
    expect(applyMaintainChange(t, { kind: 'activity', activity: act(2, 7) })).toBe(t);
    for (let i = 2; i <= 310; i++) {
      t = applyMaintainChange(t, { kind: 'activity', activity: act(i, 1) });
    }
    expect([t.activity.length, t.activity.at(-1)?.seq]).toEqual([300, 310]);
  });

  test('끝나지 않은 요청', () => {
    expect([isLiveTurn(undefined), isLiveTurn(turn(1, 'NEW')), isLiveTurn(turn(1, 'DONE'))]).toEqual([false, true, false]);
  });
});

describe('저장소 상태 글', () => {
  const status = {
    enabled: true as const,
    busy: false,
    restart: 'none' as const,
    error: null,
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    dirty: 0,
    files: [],
    head: 'abc1234 첫 커밋',
    unpushed: [],
    canPush: false,
  };

  test('변경이 없을 때와 있을 때', () => {
    expect(repoSummary(status)).toBe('변경 없음');
    expect(repoSummary({ ...status, dirty: 2, ahead: 1, behind: 3 })).toBe('변경 2개 · 올리지 않은 커밋 1건 · 원격보다 3건 뒤');
  });

  test('자세한 글: 파일이 잘렸으면 줄임표를 단다', () => {
    expect(repoDetail(status)).toBe('최근 커밋: abc1234 첫 커밋');
    expect(repoDetail({ ...status, dirty: 2, files: ['a.ts'], unpushed: ['abc 첫'] })).toBe(
      '최근 커밋: abc1234 첫 커밋\n\n올리지 않은 커밋\nabc 첫\n\n바뀐 파일\na.ts\n…',
    );
  });
});
