import type { StageName } from '@api/stage-data.ts';
import type { JobView, QuestionView, StageView, VersionView } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { jobNoticeOf } from '../src/review/job-notice.ts';

const version = (over: Partial<VersionView> = {}): VersionView => ({
  id: 11,
  stage: 'SCRIPT',
  version: 1,
  status: 'DRAFT',
  data: { sections: [] } as unknown as VersionView['data'],
  feedback: null,
  jobId: 5,
  createdAt: 0,
  diff: { fromVersion: null, added: 0, removed: 0, changed: 0, items: {} },
  check: null,
  markdownPath: 'outputs/script-v1.md',
  ...over,
});

const job = (over: Partial<JobView> = {}): JobView => ({
  id: 9,
  projectId: 1,
  kind: 'REVISE',
  stage: 'SCRIPT',
  episodeId: null,
  title: '피드백 반영: 대본 v1 피드백',
  status: 'DONE',
  error: null,
  result: null,
  createdAt: 0,
  startedAt: 0,
  finishedAt: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 },
  costUsd: null,
  ...over,
});

const view = (v: VersionView, over: Partial<StageView> = {}, stage: StageName = 'SCRIPT'): StageView => ({
  projectId: 1,
  stage,
  versions: [v],
  currentId: v.id,
  questions: [],
  upstream: { plan: null, script: null },
  actions: { approve: null, feedback: null, run: null },
  activeJob: null,
  lastJob: null,
  ...over,
});

const FEEDBACK = { text: '도입을 줄여 주세요', comments: [{ item: 'section:intro', text: '10초로' }], at: 1 };

describe('판 화면의 작업 알림', () => {
  test('다시 하기가 질문만 남겼으면: 답한 뒤 다시 보내라는 안내와 보낸 피드백이 남은 곳', () => {
    const v = version({ feedback: FEEDBACK });
    const notice = jobNoticeOf(view(v, { lastJob: job({ result: { saved: false, questions: 2, text: '' } }) }), v);
    expect(notice).toMatchObject({ kind: 'asked', feedback: FEEDBACK, versionId: v.id });
    const text = notice?.kind === 'asked' ? notice.text : '';
    expect(text).toContain('「확인할 것」 2개');
    expect(text).toContain('답한 뒤 피드백을 다시 보내세요');
    expect(text).toContain('대본 v1에 남아 있습니다(검토 막대의 「이 버전에 남긴 피드백」)');
  });

  test('열린 질문이 남아 있으면 다시 보내기를 막고 「질문 N개에 먼저 답해 주세요」, 모두 답하면 연다', () => {
    const v = version({ feedback: FEEDBACK });
    const q = (id: number, status: QuestionView['status']): QuestionView => ({
      id,
      stage: 'SCRIPT',
      text: `질문 ${id}`,
      why: '이유',
      answer: status === 'ANSWERED' ? '답' : null,
      status,
      jobId: 9,
      createdAt: 0,
      answeredAt: status === 'ANSWERED' ? 1 : null,
    });
    const lastJob = job({ result: { saved: false, questions: 2 } });
    const open = jobNoticeOf(view(v, { lastJob, questions: [q(1, 'OPEN'), q(2, 'OPEN'), q(3, 'ANSWERED')] }), v);
    expect(open).toMatchObject({ kind: 'asked', resendBlocked: '질문 2개에 먼저 답해 주세요.' });
    const answered = jobNoticeOf(view(v, { lastJob, questions: [q(1, 'ANSWERED'), q(2, 'ANSWERED')] }), v);
    expect(answered).toMatchObject({ kind: 'asked', resendBlocked: null });
  });

  test('질문만 남긴 작업이라도 현재 판을 만든 작업(그 앞)이면 지난 일이다', () => {
    const v = version({ feedback: FEEDBACK, jobId: 9 });
    expect(jobNoticeOf(view(v, { lastJob: job({ id: 9, result: { saved: false, questions: 1 } }) }), v)).toBeNull();
  });

  test('판을 저장한 다시 하기나 지난 판을 볼 때는 안내하지 않는다', () => {
    const v = version({ feedback: FEEDBACK });
    expect(jobNoticeOf(view(v, { lastJob: job({ result: { saved: true, versionId: 12 } }) }), v)).toBeNull();
    const old = version({ id: 10, status: 'SUPERSEDED', feedback: FEEDBACK });
    const withOld = view(v, { versions: [v, old], lastJob: job({ result: { saved: false, questions: 1 } }) });
    expect(jobNoticeOf(withOld, old)).toBeNull();
  });

  test('이전 버전: 이전 단계에 새 버전이 저장되어 낡았고, 이전 단계의 새 판을 승인하면 바로 새로 만든다(다시 승인이 아니다)', () => {
    const v = version({ status: 'STALE' });
    const blocked = '기획이 승인되지 않았습니다.';
    const notice = jobNoticeOf(view(v, { actions: { approve: 'x', feedback: blocked, run: blocked } }), v);
    expect(notice).toMatchObject({ kind: 'stale', blocked });
    const text = notice?.kind === 'stale' ? notice.text : '';
    expect(text).toContain('이전 단계에 새 버전이 저장되어 이 대본(v1)은 업데이트가 필요합니다');
    expect(text).toContain('기획의 새 버전을 승인하면 대본을 바로 새로 만듭니다');
    expect(text).not.toContain('다시 승인');
  });

  test('이전 버전인데 이전 단계가 승인돼 있으면(자동 작업이 실패한 뒤 등) 다시 만들기·피드백을 권한다', () => {
    const v = version({ status: 'STALE', stage: 'SCENES' });
    const notice = jobNoticeOf(view(v, {}, 'SCENES'), v);
    expect(notice).toMatchObject({ kind: 'stale', blocked: null });
    expect(notice?.kind === 'stale' ? notice.text : '').toContain('대본은 승인돼 있습니다. 「다시 만들기」');
  });

  test('도는 작업이 먼저, 현재 판 뒤의 실패는 실패로', () => {
    const v = version();
    const running = job({ status: 'RUNNING' });
    expect(jobNoticeOf(view(v, { activeJob: running }), v)).toEqual({ kind: 'running', job: running });
    const failed = job({ status: 'FAILED', error: '시간 초과' });
    expect(jobNoticeOf(view(v, { lastJob: failed }), v)).toEqual({ kind: 'failed', job: failed });
  });
});
