import type { PlanData, ProjectSettings } from '@api/stage-data.ts';
import type { JobView, StageView, VersionView } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { redoFeedback, settingsNoticeOf, staleWarning } from '../src/screens/plan/settings-notice.ts';

const plan = (over: Partial<PlanData> = {}): PlanData => ({
  title: '기획',
  audience: '개발자',
  goal: '써 보게 한다',
  durationSec: 480,
  tone: '친근',
  keyMessages: ['빠르다'],
  sections: [{ id: 'intro', name: '도입', seconds: 480, summary: '인사', materials: [] }],
  madeWith: { category: 'LECTURE', targetSec: 480 },
  ...over,
});

const version = (data: PlanData, over: Partial<VersionView> = {}): VersionView => ({
  id: 11,
  stage: 'PLAN',
  version: 1,
  status: 'DRAFT',
  data,
  feedback: null,
  jobId: 5,
  createdAt: 0,
  diff: { fromVersion: null, added: 0, removed: 0, changed: 0, items: {} },
  markdownPath: 'outputs/plan.v1.md',
  ...over,
});

const view = (v: VersionView, over: Partial<StageView> = {}): StageView => ({
  projectId: 1,
  stage: 'PLAN',
  versions: [v],
  currentId: v.id,
  questions: [],
  upstream: { plan: null, script: null },
  actions: { approve: null, feedback: null, run: null },
  activeJob: null,
  lastJob: null,
  ...over,
});

const notice = (now: ProjectSettings, data: PlanData = plan()) => {
  const v = version(data);
  return settingsNoticeOf(now, view(v), v);
};

describe('기획 화면의 설정 어긋남 알림', () => {
  test('만들 때의 설정과 지금 설정이 같으면 알리지 않는다', () => {
    expect(notice({ category: 'LECTURE', targetSec: 480 })).toBeNull();
  });

  test('목표 길이가 기획의 길이와 어긋나면(±10% 밖) 둘을 함께 알린다', () => {
    const n = notice({ category: 'LECTURE', targetSec: 600 });
    expect(n?.lines).toEqual(['목표 길이 10분, 이 기획은 8분']);
    expect(n?.feedback).toContain('목표 길이 10분');
    expect(n?.feedback).toContain('8분');
  });

  test('목표가 바뀌어도 기획의 길이가 허용 폭 안이면 알리지 않는다', () => {
    expect(notice({ category: 'LECTURE', targetSec: 500 })).toBeNull();
    expect(notice({ category: 'LECTURE', targetSec: 533 })).toBeNull();
    expect(notice({ category: 'LECTURE', targetSec: 534 })?.lines).toHaveLength(1);
  });

  test('목표를 지우면(Claude 가 정함) 길이는 어긋난 것이 아니다', () => {
    expect(notice({ category: 'LECTURE', targetSec: null })).toBeNull();
  });

  test('분류가 바뀌면 지금 분류와 이 기획의 분류를 알린다', () => {
    const n = notice({ category: 'TALK', targetSec: 480 });
    expect(n?.lines).toEqual(['분류가 발표로 바뀌었습니다(이 기획은 강의)']);
    expect(n?.feedback).toContain('분류: 발표');
    expect(notice({ category: null, targetSec: 480 })?.lines).toEqual(['분류를 지웠습니다(이 기획은 강의)']);
  });

  test('분류와 목표 길이가 함께 어긋나면 두 줄', () => {
    const n = notice({ category: 'TALK', targetSec: 180 });
    expect(n?.lines).toEqual(['분류가 발표로 바뀌었습니다(이 기획은 강의)', '목표 길이 3분, 이 기획은 8분']);
    expect(n?.feedback.split('\n').length).toBeGreaterThanOrEqual(3);
  });

  test('설정이 찍히지 않은 옛 판은 분류 없이 만든 것으로 본다', () => {
    const old = plan({ madeWith: undefined });
    expect(notice({ category: null, targetSec: null }, old)).toBeNull();
    expect(notice({ category: 'LECTURE', targetSec: null }, old)?.lines).toEqual(['분류가 강의로 바뀌었습니다(이 기획은 분류 없음)']);
    expect(notice({ category: null, targetSec: 600 }, old)?.lines).toEqual(['목표 길이 10분, 이 기획은 8분']);
  });

  test('현재 판에서만, 이 단계 작업이 없을 때만 알린다(기획 화면만)', () => {
    const now: ProjectSettings = { category: 'TALK', targetSec: 600 };
    const current = version(plan());
    const past = version(plan(), { id: 10, status: 'SUPERSEDED' });
    expect(settingsNoticeOf(now, view(current, { versions: [current, past] }), past)).toBeNull();
    const running = { id: 9, status: 'RUNNING' } as JobView;
    expect(settingsNoticeOf(now, view(current, { activeJob: running }), current)).toBeNull();
    expect(settingsNoticeOf(now, view(current, { stage: 'SCRIPT' }), current)).toBeNull();
    expect(settingsNoticeOf(now, view(current), current)).not.toBeNull();
  });
});

describe('「지금 설정에 맞춰 다시 하기」가 보내는 것', () => {
  const n = { lines: ['목표 길이 5분, 이 기획은 10분'], feedback: '프로젝트 설정이 바뀌었습니다.\n- 목표 길이 5분' };

  test('검토 막대의 초안이 없으면 미리 채운 글만', () => {
    expect(redoFeedback(n, '', [])).toEqual({ text: n.feedback, comments: [] });
    expect(redoFeedback(n, '  \n ', [])).toEqual({ text: n.feedback, comments: [] });
  });

  test('전체 피드백 초안은 미리 채운 글 뒤에 붙이고, 항목 코멘트 초안은 함께 보낸다', () => {
    const comments = [{ item: 'meta:title', text: '제목을 짧게' }];
    expect(redoFeedback(n, ' 도입을 짧게 ', comments)).toEqual({ text: `${n.feedback}\n\n도입을 짧게`, comments });
  });
});

describe('뒤 단계가 낡게 되는 것을 묻는 글', () => {
  type Stages = Parameters<typeof staleWarning>[0];
  const stages = (over: Partial<Stages> = {}): Stages => ({
    PLAN: { version: 1, status: 'APPROVED' },
    SCRIPT: null,
    SCENES: null,
    ...over,
  });

  test('뒤 단계에 판이 없거나 이미 낡았으면 묻지 않는다', () => {
    expect(staleWarning(stages())).toBeNull();
    expect(staleWarning(stages({ SCRIPT: { version: 2, status: 'STALE' } }))).toBeNull();
  });

  test('대본, 장면의 현재 판이 있으면 그 판들이 낡은 판이 된다고 묻는다', () => {
    expect(staleWarning(stages({ SCRIPT: { version: 1, status: 'DRAFT' } }))).toBe(
      '새 기획 판이 저장되면 대본 1판이 낡은 판이 됩니다(앞 단계가 바뀌어 다시 만들어야 합니다).',
    );
    expect(staleWarning(stages({ SCRIPT: { version: 2, status: 'APPROVED' }, SCENES: { version: 1, status: 'DRAFT' } }))).toBe(
      '새 기획 판이 저장되면 대본 2판, 장면 1판이 낡은 판이 됩니다(앞 단계가 바뀌어 다시 만들어야 합니다).',
    );
  });
});
