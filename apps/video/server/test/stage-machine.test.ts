import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { describe, expect, test } from 'bun:test';

import type { OutputStatus, StageName } from '../src/api/stage-data.ts';
import {
  currentVersion,
  decideApprove,
  decideFeedback,
  decideRun,
  decideSave,
  decideSettings,
  projectStage,
  reviewPending,
  type Snapshot,
  stageLock,
  TransitionError,
  type VersionRow,
} from '../src/stage/machine.ts';

let nextId = 1;

function v(stage: StageName, version: number, status: OutputStatus, jobId: number | null = null): VersionRow {
  return { id: nextId++, stage, version, status, jobId };
}

function snap(partial: Partial<Snapshot> = {}): Snapshot {
  return {
    versions: [],
    materials: [{ id: 1, file: 'a.pdf', status: 'DONE' }],
    briefs: 1,
    activeJobs: [],
    production: 'SHOOT',
    ...partial,
  };
}

function refusal(work: () => unknown): string {
  try {
    work();
  } catch (e) {
    expect(e).toBeInstanceOf(TransitionError);
    expect(e).toBeInstanceOf(InputError);
    return (e as Error).message;
  }
  throw new Error('거부하지 않았다');
}

describe('아직 열 수 없는 단계', () => {
  test('기획은 자료나 설명이 있고 분석이 끝나야 열린다', () => {
    expect(stageLock(snap({ materials: [], briefs: 0 }), 'PLAN')).toContain('업로드');
    expect(stageLock(snap({ materials: [], briefs: 1 }), 'PLAN')).toBeNull();
    expect(stageLock(snap({ materials: [{ id: 1, file: 'a.pdf', status: 'ANALYZING' }] }), 'PLAN')).toContain('분석이 끝나면');
    expect(stageLock(snap({ materials: [{ id: 1, file: 'a.pdf', status: 'FAILED' }] }), 'PLAN')).toContain('실패');
  });

  test('뒤 단계는 앞 단계를 승인해야 열린다', () => {
    expect(stageLock(snap({ versions: [v('PLAN', 1, 'DRAFT')] }), 'SCRIPT')).toBe('기획을 승인하면 열립니다.');
    expect(stageLock(snap({ versions: [v('PLAN', 1, 'APPROVED')] }), 'SCRIPT')).toBeNull();
    expect(stageLock(snap({ versions: [v('PLAN', 1, 'APPROVED')] }), 'SCENES')).toBe('대본을 승인하면 열립니다.');
  });

  test('만들어 둔 판이 있거나 만드는 중이면 앞 단계가 바뀌어도 잠그지 않는다', () => {
    const versions = [v('PLAN', 2, 'DRAFT'), v('SCRIPT', 1, 'STALE')];
    expect(stageLock(snap({ versions }), 'SCRIPT')).toBeNull();
    expect(stageLock(snap({ versions, materials: [{ id: 1, file: 'a.pdf', status: 'ANALYZING' }] }), 'PLAN')).toBeNull();
    const materials = [{ id: 1, file: 'a.pdf', status: 'ANALYZING' }] as const;
    expect(stageLock(snap({ materials, activeJobs: [{ id: 3, kind: 'PLAN' }] }), 'PLAN')).toBeNull();
  });
});

describe('단계 실행(기획 시작, 다시 만들기)', () => {
  test('자료 분석이 모두 끝났으면 기획을 시작한다', () => {
    expect(() => decideRun(snap(), 'PLAN')).not.toThrow();
  });

  test('자료 분석이 끝나기 전에는 기획을 거부한다', () => {
    const s = snap({
      materials: [
        { id: 1, file: 'a.pdf', status: 'DONE' },
        { id: 2, file: 'b.pptx', status: 'ANALYZING' },
        { id: 3, file: 'c.png', status: 'NEW' },
      ],
    });
    const message = refusal(() => decideRun(s, 'PLAN'));
    expect(message).toContain('자료 분석이 끝나지 않았습니다');
    expect(message).toContain('b.pptx');
    expect(message).toContain('c.png');
  });

  test('분석에 실패한 자료가 있으면 기획을 거부한다', () => {
    const s = snap({ materials: [{ id: 1, file: 'a.pdf', status: 'FAILED' }] });
    expect(refusal(() => decideRun(s, 'PLAN'))).toContain('a.pdf');
  });

  test('자료도 설명도 없으면 기획을 거부한다', () => {
    expect(refusal(() => decideRun(snap({ materials: [], briefs: 0 }), 'PLAN'))).toContain('자료나 설명');
  });

  test('설명만 있어도 기획을 시작한다', () => {
    expect(() => decideRun(snap({ materials: [], briefs: 1 }), 'PLAN')).not.toThrow();
  });

  test('이전 단계가 승인되지 않았으면 뒤 단계를 실행하지 않는다', () => {
    expect(refusal(() => decideRun(snap({ versions: [v('PLAN', 1, 'DRAFT')] }), 'SCRIPT'))).toContain('기획');
    expect(refusal(() => decideRun(snap(), 'SCENES'))).toContain('대본');
  });

  test('이전 단계가 승인됐고 현재 버전이 없거나 STALE이면 다시 만든다', () => {
    expect(() => decideRun(snap({ versions: [v('PLAN', 1, 'APPROVED')] }), 'SCRIPT')).not.toThrow();
    const stale = snap({ versions: [v('PLAN', 2, 'APPROVED'), v('SCRIPT', 1, 'STALE')] });
    expect(() => decideRun(stale, 'SCRIPT')).not.toThrow();
  });

  test('이미 검토할 판이 있으면 실행 대신 피드백으로 수정하게 한다', () => {
    const s = snap({ versions: [v('PLAN', 1, 'DRAFT')] });
    expect(refusal(() => decideRun(s, 'PLAN'))).toContain('피드백');
  });

  test('단계 작업이 도는 동안에는 실행하지 않는다', () => {
    const s = snap({ activeJobs: [{ id: 9, kind: 'PLAN' }] });
    expect(refusal(() => decideRun(s, 'PLAN'))).toContain('#9');
  });

  test('자료 분석 작업이 도는 것은 단계 실행을 막지 않는다(자료 상태가 막는다)', () => {
    const s = snap({ versions: [v('PLAN', 1, 'APPROVED')], activeJobs: [{ id: 3, kind: 'MATERIAL' }] });
    expect(() => decideRun(s, 'SCRIPT')).not.toThrow();
  });
});

describe('판 저장(도구가 부른다)', () => {
  test('첫 저장은 1판', () => {
    expect(decideSave(snap(), 'PLAN', 5)).toEqual({ kind: 'insert', version: 1, supersede: [], stale: [] });
  });

  test('새 버전을 만들면 이전 버전은 SUPERSEDED', () => {
    const old = [v('PLAN', 1, 'SUPERSEDED'), v('PLAN', 2, 'DRAFT')];
    expect(decideSave(snap({ versions: old }), 'PLAN', 7)).toEqual({
      kind: 'insert',
      version: 3,
      supersede: [old[1]!.id],
      stale: [],
    });
  });

  test('같은 작업이 두 번 저장하면 새 버전이 아니라 그 판을 고친다', () => {
    const mine = v('PLAN', 2, 'DRAFT', 7);
    expect(decideSave(snap({ versions: [v('PLAN', 1, 'SUPERSEDED', 3), mine] }), 'PLAN', 7)).toEqual({ kind: 'update', id: mine.id });
  });

  test('이전 단계를 다시 수정하면 뒤 단계의 현재 버전은 STALE', () => {
    const plan = v('PLAN', 1, 'APPROVED');
    const script = v('SCRIPT', 1, 'APPROVED');
    const oldScript = v('SCRIPT', 0, 'SUPERSEDED');
    const scenes = v('SCENES', 1, 'DRAFT');
    const decision = decideSave(snap({ versions: [plan, oldScript, script, scenes] }), 'PLAN', 11);
    expect(decision).toEqual({ kind: 'insert', version: 2, supersede: [plan.id], stale: [script.id, scenes.id] });
  });

  test('대본을 다시 수정하면 장면만 STALE(기획은 그대로)', () => {
    const plan = v('PLAN', 1, 'APPROVED');
    const script = v('SCRIPT', 1, 'DRAFT');
    const scenes = v('SCENES', 1, 'STALE');
    const decision = decideSave(snap({ versions: [plan, script, scenes] }), 'SCRIPT', 12);
    // 이미 STALE 인 판은 다시 표시하지 않는다
    expect(decision).toEqual({ kind: 'insert', version: 2, supersede: [script.id], stale: [] });
  });

  test('이전 단계가 승인되지 않았으면 뒤 단계 판을 저장하지 않는다', () => {
    expect(refusal(() => decideSave(snap({ versions: [v('PLAN', 1, 'DRAFT')] }), 'SCRIPT', 4))).toContain('기획');
  });
});

describe('승인', () => {
  test('DRAFT를 승인하면 다음 단계를 접수한다', () => {
    const plan = v('PLAN', 1, 'DRAFT');
    expect(decideApprove(snap({ versions: [plan] }), 'PLAN', plan.id)).toEqual({ approve: plan.id, next: 'SCRIPT' });
    const script = v('SCRIPT', 1, 'DRAFT');
    expect(decideApprove(snap({ versions: [v('PLAN', 1, 'APPROVED'), script] }), 'SCRIPT', script.id)).toEqual({
      approve: script.id,
      next: 'SCENES',
    });
  });

  test('장면을 승인하면 다음 단계가 없다(완료)', () => {
    const scenes = v('SCENES', 1, 'DRAFT');
    const s = snap({ versions: [v('PLAN', 1, 'APPROVED'), v('SCRIPT', 1, 'APPROVED'), scenes] });
    expect(decideApprove(s, 'SCENES', scenes.id)).toEqual({ approve: scenes.id, next: null });
  });

  test('STALE·SUPERSEDED·APPROVED 판은 승인하지 않는다', () => {
    const old = v('PLAN', 1, 'SUPERSEDED');
    const cur = v('PLAN', 2, 'APPROVED');
    const stale = v('SCRIPT', 1, 'STALE');
    const s = snap({ versions: [old, cur, stale] });
    expect(refusal(() => decideApprove(s, 'PLAN', old.id))).toContain('이전 버전');
    expect(refusal(() => decideApprove(s, 'PLAN', cur.id))).toContain('이미 승인');
    expect(refusal(() => decideApprove(s, 'SCRIPT', stale.id))).toContain('이전 단계에 새 버전이 저장되어');
  });

  test('이전 버전 승인 거절 글은 지금 할 수 있는 것을 말한다(이전 단계가 승인 전이면 그 승인, 승인됐으면 다시 만들기·피드백)', () => {
    const stale = v('SCRIPT', 1, 'STALE');
    const draftPlan = snap({ versions: [v('PLAN', 1, 'SUPERSEDED'), v('PLAN', 2, 'DRAFT'), stale] });
    const blocked = refusal(() => decideApprove(draftPlan, 'SCRIPT', stale.id));
    expect(blocked).toContain('기획의 새 버전을 승인하면 대본을 새로 만듭니다');
    expect(blocked).not.toContain('다시 만들기');
    const approvedPlan = snap({ versions: [v('PLAN', 2, 'APPROVED'), stale] });
    expect(refusal(() => decideApprove(approvedPlan, 'SCRIPT', stale.id))).toContain('「다시 만들기」나 피드백');
  });

  test('없는 판이나 다른 단계의 판은 거부한다', () => {
    const plan = v('PLAN', 1, 'DRAFT');
    expect(refusal(() => decideApprove(snap({ versions: [plan] }), 'SCRIPT', plan.id))).toContain('찾을 수 없습니다');
    expect(refusal(() => decideApprove(snap(), 'PLAN', 999))).toContain('찾을 수 없습니다');
  });

  test('단계 작업이 도는 동안에는 승인하지 않는다', () => {
    const plan = v('PLAN', 1, 'DRAFT');
    const s = snap({ versions: [plan], activeJobs: [{ id: 4, kind: 'REVISE' }] });
    expect(refusal(() => decideApprove(s, 'PLAN', plan.id))).toContain('#4');
  });
});

describe('피드백', () => {
  test('현재 버전(DRAFT·APPROVED·STALE)에는 피드백을 남겨 다시 하기를 접수한다', () => {
    const plan = v('PLAN', 1, 'APPROVED');
    const script = v('SCRIPT', 2, 'STALE');
    const s = snap({ versions: [plan, script] });
    expect(decideFeedback(s, 'PLAN', plan.id)).toEqual({ versionId: plan.id });
    expect(decideFeedback(s, 'SCRIPT', script.id)).toEqual({ versionId: script.id });
    const draft = v('PLAN', 1, 'DRAFT');
    expect(decideFeedback(snap({ versions: [draft] }), 'PLAN', draft.id)).toEqual({ versionId: draft.id });
  });

  test('이전 버전에는 피드백하지 않는다', () => {
    const old = v('PLAN', 1, 'SUPERSEDED');
    const s = snap({ versions: [old, v('PLAN', 2, 'DRAFT')] });
    expect(refusal(() => decideFeedback(s, 'PLAN', old.id))).toContain('이전 버전');
  });

  test('이전 단계가 승인되지 않은 뒤 단계 판에는 피드백하지 않는다', () => {
    const script = v('SCRIPT', 1, 'STALE');
    const s = snap({ versions: [v('PLAN', 2, 'DRAFT'), script] });
    expect(refusal(() => decideFeedback(s, 'SCRIPT', script.id))).toContain('기획');
  });

  test('단계 작업이 도는 동안에는 피드백을 받지 않는다', () => {
    const plan = v('PLAN', 1, 'DRAFT');
    expect(refusal(() => decideFeedback(snap({ versions: [plan], activeJobs: [{ id: 2, kind: 'PLAN' }] }), 'PLAN', plan.id))).toContain(
      '#2',
    );
  });
});

describe('분류와 목표 길이 바꾸기', () => {
  test('단계 작업이 없으면 바꾼다(자료 분석 작업은 막지 않는다)', () => {
    expect(() => decideSettings(snap())).not.toThrow();
    expect(() => decideSettings(snap({ versions: [v('PLAN', 1, 'APPROVED')], activeJobs: [{ id: 3, kind: 'MATERIAL' }] }))).not.toThrow();
  });

  test('단계 작업(기획, 대본, 장면, 다시 하기)이 줄에 있거나 도는 동안에는 받지 않는다', () => {
    for (const kind of ['PLAN', 'SCRIPT', 'SCENES', 'REVISE'] as const) {
      expect(refusal(() => decideSettings(snap({ activeJobs: [{ id: 4, kind }] })))).toContain('#4');
    }
  });
});

describe('프로젝트 단계와 검토 대기', () => {
  test('판이 없으면 자료 분석 단계', () => {
    expect(projectStage(snap())).toBe('MATERIAL');
  });

  test('기획 작업이 돌거나 기획 판이 있으면 기획 단계', () => {
    expect(projectStage(snap({ activeJobs: [{ id: 1, kind: 'PLAN' }] }))).toBe('PLAN');
    expect(projectStage(snap({ versions: [v('PLAN', 1, 'DRAFT')] }))).toBe('PLAN');
  });

  test('승인한 만큼 다음 단계, 장면까지 승인하면 완료', () => {
    expect(projectStage(snap({ versions: [v('PLAN', 1, 'APPROVED')] }))).toBe('SCRIPT');
    expect(projectStage(snap({ versions: [v('PLAN', 1, 'APPROVED'), v('SCRIPT', 1, 'APPROVED')] }))).toBe('SCENES');
    expect(projectStage(snap({ versions: [v('PLAN', 1, 'APPROVED'), v('SCRIPT', 1, 'APPROVED'), v('SCENES', 1, 'APPROVED')] }))).toBe(
      'DONE',
    );
  });

  test('기획을 다시 수정하면 기획 단계로 돌아간다', () => {
    const s = snap({
      versions: [v('PLAN', 1, 'SUPERSEDED'), v('PLAN', 2, 'DRAFT'), v('SCRIPT', 1, 'STALE'), v('SCENES', 1, 'STALE')],
    });
    expect(projectStage(s)).toBe('PLAN');
  });

  test('현재 버전이 DRAFT면 검토 대기', () => {
    expect(reviewPending(snap({ versions: [v('PLAN', 1, 'DRAFT')] }))).toBe(true);
    expect(reviewPending(snap({ versions: [v('PLAN', 1, 'APPROVED'), v('SCRIPT', 1, 'STALE')] }))).toBe(false);
  });

  test('현재 버전은 SUPERSEDED가 아닌 가장 높은 판', () => {
    const cur = v('PLAN', 3, 'DRAFT');
    expect(currentVersion(snap({ versions: [v('PLAN', 1, 'SUPERSEDED'), cur, v('PLAN', 2, 'SUPERSEDED')] }), 'PLAN')).toBe(cur);
    expect(currentVersion(snap(), 'SCENES')).toBeNull();
  });
});
