import type { JobKind } from '@api/research.ts';
import type { JobStatus, JobView } from '@api/views.ts';
import { expect, test } from 'bun:test';

import {
  HeldNotices,
  isViewing,
  jobHref,
  jobNotice,
  JobWatch,
  quietOnScreen,
  runningText,
  titleWithUnseen,
} from '../src/lib/job-notice.ts';

const job = (id: number, kind: JobKind, status: JobStatus, extra: Partial<JobView> = {}): JobView => ({
  id,
  projectId: 1,
  kind,
  title: `${kind} 제목`,
  referenceId: null,
  experimentId: null,
  status,
  error: null,
  answer: null,
  createdAt: 0,
  quiet: false,
  startedAt: null,
  finishedAt: null,
  costUsd: null,
  inputTokens: 0,
  outputTokens: 0,
  ...extra,
});

test('도는 것을 본 작업이 끝났을 때만 알린다(RUNNING -> DONE, FAILED, ABORTED)', () => {
  const w = new JobWatch();
  expect(w.ended(job(1, 'ANALYZE', 'QUEUED'), [])).toBe(false);
  expect(w.ended(job(1, 'ANALYZE', 'RUNNING'), [])).toBe(false);
  expect(w.ended(job(1, 'ANALYZE', 'DONE'), [])).toBe(true);
  // 같은 끝 알림이 다시 와도 한 번만
  expect(w.ended(job(1, 'ANALYZE', 'DONE'), [])).toBe(false);
  for (const end of ['FAILED', 'ABORTED'] as const) {
    const id = end === 'FAILED' ? 2 : 3;
    w.ended(job(id, 'EXP_RUN', 'RUNNING'), []);
    expect(w.ended(job(id, 'EXP_RUN', end), [])).toBe(true);
  }
});

test('줄 선 채로 끝난 작업(접수하자마자 중단)은 알리지 않는다', () => {
  const w = new JobWatch();
  w.ended(job(4, 'SEARCH', 'QUEUED'), []);
  expect(w.ended(job(4, 'SEARCH', 'ABORTED'), [])).toBe(false);
  // 처음 보는 작업의 끝 알림(다른 창에서 돈 것을 놓쳤다)도 알리지 않는다
  expect(w.ended(job(5, 'SEARCH', 'DONE'), [])).toBe(false);
});

test('화면을 열 때 이미 돌던 작업은 작업 줄 목록으로 안다', () => {
  const w = new JobWatch();
  const active = [job(6, 'EXP_RUN', 'RUNNING'), job(7, 'COMPARE', 'QUEUED')];
  expect(w.ended(job(6, 'EXP_RUN', 'DONE'), active)).toBe(true);
  expect(w.ended(job(7, 'COMPARE', 'ABORTED'), active)).toBe(false);
  // 목록이 끝난 상태로 바뀐 뒤의 겹친 알림
  expect(w.ended(job(6, 'EXP_RUN', 'DONE'), [job(6, 'EXP_RUN', 'DONE')])).toBe(false);
});

test('연결이 끊긴 사이 RUNNING 이 된 작업: 다시 읽은 작업 줄의 RUNNING 이 옛 QUEUED 를 이긴다', () => {
  const w = new JobWatch();
  w.ended(job(8, 'EXP_RUN', 'QUEUED'), []);
  // (끊김) 그 사이 돌기 시작했고, 다시 붙어 읽은 작업 줄에는 RUNNING 으로 있다
  expect(w.ended(job(8, 'EXP_RUN', 'DONE'), [job(8, 'EXP_RUN', 'RUNNING')])).toBe(true);
  // 반대로 본 것이 RUNNING 이고 목록이 아직 옛 QUEUED 여도 알린다
  w.ended(job(9, 'ANALYZE', 'RUNNING'), []);
  expect(w.ended(job(9, 'ANALYZE', 'DONE'), [job(9, 'ANALYZE', 'QUEUED')])).toBe(true);
});

test('다시 붙으면 본 상태를 다시 읽은 작업 줄로 새로 맞춘다', () => {
  const w = new JobWatch();
  w.ended(job(10, 'ANALYZE', 'QUEUED'), []);
  w.sync([job(10, 'ANALYZE', 'RUNNING'), job(11, 'SEARCH', 'QUEUED')]);
  // 그 뒤의 끝 알림은 그때 넘긴 목록이 비어 있어도(아직 다시 읽기 전) 맞춘 상태로 판단한다
  expect(w.ended(job(10, 'ANALYZE', 'DONE'), [])).toBe(true);
  expect(w.ended(job(11, 'SEARCH', 'ABORTED'), [])).toBe(false);
});

test('탭이 가려진 사이 끝난 알림은 쥐었다가 돌아오면 내놓는다(실패 먼저 고르고 온 차례로)', () => {
  const held = new HeldNotices<{ readonly id: number; readonly err: boolean }>((n) => n.err, 3);
  expect(held.size).toBe(0);
  expect(held.release()).toEqual({ shown: [], more: 0 });
  for (const [id, err] of [
    [1, false],
    [2, true],
    [3, false],
    [4, false],
    [5, true],
  ] as const) {
    held.hold({ id, err });
  }
  expect(held.size).toBe(5);
  // 실패 둘(2, 5)과 가장 최근 완료 하나(4)를 온 차례로, 나머지는 수만
  const out = held.release();
  expect(out.shown.map((n) => n.id)).toEqual([2, 4, 5]);
  expect(out.more).toBe(2);
  // 내놓으면 비운다
  expect(held.size).toBe(0);
  expect(held.release().shown).toEqual([]);
});

test('지금 그 결과가 보이는 화면인지: 경로와 화면을 고르는 쿼리(tab, id, ref)가 같다(대화의 job 은 강조뿐이라 보지 않는다)', () => {
  expect(isViewing('/chat?job=12', '/chat')).toBe(true);
  expect(isViewing('/chat?job=12', '/chat?job=9')).toBe(true);
  expect(isViewing('/experiments?id=4', '/experiments?id=4')).toBe(true);
  expect(isViewing('/experiments?id=4', '/experiments')).toBe(false);
  expect(isViewing('/experiments?id=4', '/experiments?id=5')).toBe(false);
  // 처음 세운 계획(실험 id 없음)은 목록에 카드로 나온다. 다른 실험의 상세를 보고 있으면 보이지 않는다
  expect(isViewing('/experiments', '/experiments')).toBe(true);
  expect(isViewing('/experiments', '/experiments?id=5')).toBe(false);
  expect(isViewing('/literature?tab=library&ref=9', '/literature?tab=library')).toBe(false);
  expect(isViewing('/literature?tab=library&ref=9', '/literature?ref=9')).toBe(true);
  expect(isViewing('/literature?tab=library', '/literature')).toBe(false);
  expect(isViewing('/literature?tab=compare', '/literature?tab=compare')).toBe(true);
  expect(isViewing('/literature?tab=compare', '/literature')).toBe(true);
  // 작업과 에이전트 실험의 상세는 현황, 실험 목록과 다른 화면이다
  expect(isViewing('/', '/?task=3')).toBe(false);
  expect(isViewing('/', '/?view=paper')).toBe(false);
  expect(isViewing('/?view=paper', '/?view=paper')).toBe(true);
  expect(isViewing('/', '/?decide=approval-1')).toBe(false);
  expect(isViewing('/experiments', '/experiments?run=2')).toBe(false);
  // 화면을 고르지 않는 쿼리는 보지 않는다
  expect(isViewing('/literature?tab=search', '/literature?tab=search&kw=vit')).toBe(true);
  expect(isViewing('/', '/')).toBe(true);
  expect(isViewing('/', '/experiments')).toBe(false);
  expect(isViewing('/chat?job=3', '/chat/')).toBe(true);
});

test('지금 보는 화면의 완료 알림만 토스트를 건너뛴다(실패, 중단, 다른 프로젝트, 다른 화면은 띄운다)', () => {
  const done = jobNotice(job(12, 'CHAT_RUN', 'DONE', { title: '대화(실행): 표를 그려 줘' }), null);
  expect(quietOnScreen(done, true, '/chat')).toBe(true);
  expect(quietOnScreen(done, true, '/experiments?id=4')).toBe(false);
  // 다른 프로젝트의 작업은 같은 주소여도 지금 화면에 보이지 않는다
  expect(quietOnScreen(done, false, '/chat')).toBe(false);
  // 실패와 중단은 이유를 보이지 않는 화면(비교, 검색)이 있어 늘 띄운다
  const failed = jobNotice(job(13, 'COMPARE', 'FAILED', { error: '한도 초과' }), null);
  expect(quietOnScreen(failed, true, '/literature?tab=compare')).toBe(false);
  const aborted = jobNotice(job(14, 'CHAT', 'ABORTED'), null);
  expect(quietOnScreen(aborted, true, '/chat')).toBe(false);
});

test('누르면 가는 곳: 작업 종류마다 그 기록이 보이는 화면', () => {
  expect(jobHref(job(1, 'OVERVIEW', 'DONE'))).toBe('/');
  expect(jobHref(job(1, 'STATUS', 'DONE'))).toBe('/');
  expect(jobHref(job(1, 'ANALYZE', 'DONE', { referenceId: 9 }))).toBe('/literature?tab=library&ref=9');
  expect(jobHref(job(1, 'ANALYZE', 'DONE'))).toBe('/literature?tab=library');
  expect(jobHref(job(1, 'COMPARE', 'DONE'))).toBe('/literature?tab=compare');
  expect(jobHref(job(1, 'SEARCH', 'DONE'))).toBe('/literature?tab=search');
  expect(jobHref(job(12, 'CHAT', 'DONE'))).toBe('/chat?job=12');
  expect(jobHref(job(13, 'CHAT_RUN', 'FAILED'))).toBe('/chat?job=13');
  expect(jobHref({ ...job(1, 'CHAT', 'DONE'), kind: 'H_MANAGER' })).toBe('/chat');
  expect(jobHref({ ...job(1, 'CHAT', 'DONE'), kind: 'H_WORK' })).toBe('/');
  expect(jobHref(job(1, 'EXP_PLAN', 'DONE'))).toBe('/experiments');
  expect(jobHref(job(1, 'EXP_PLAN', 'DONE', { experimentId: 4 }))).toBe('/experiments?id=4');
  expect(jobHref(job(1, 'EXP_RUN', 'DONE', { experimentId: 4 }))).toBe('/experiments?id=4');
});

test('알림 글: 종류, 결과, 제목(제목 앞의 종류 머리는 뗀다). 실패는 이유 한 줄을 붙인다', () => {
  expect(jobNotice(job(1, 'ANALYZE', 'DONE', { title: '논문 분석: attention.pdf', referenceId: 2 }), null)).toEqual({
    text: '논문 분석 완료: attention.pdf',
    kind: 'ok',
    href: '/literature?tab=library&ref=2',
  });
  const failed = jobNotice(
    job(2, 'EXP_RUN', 'FAILED', { title: '실험 실행: Batch 64', experimentId: 3, error: `메모리 부족\n${'x'.repeat(300)}` }),
    null,
  );
  expect(failed.kind).toBe('err');
  expect(failed.text).toBe('실험 실행 실패: Batch 64\n메모리 부족');
  const aborted = jobNotice(job(3, 'CHAT_RUN', 'ABORTED', { title: '대화(실행): 표를 다시 그려 줘' }), '다른 연구');
  expect(aborted).toMatchObject({ kind: 'warn', text: '대화(실행) 중단: 표를 다시 그려 줘 · 다른 연구' });
  // 긴 이유는 앞 100자만
  const long = jobNotice(job(4, 'SEARCH', 'FAILED', { title: '문헌 검색: vit', error: '가'.repeat(400) }), null);
  expect([...long.text.split('\n')[1]!].length).toBe(101);
});

test('탭 제목 표시: 못 본 끝난 작업 수를 앞에 붙이고, 없으면 그대로', () => {
  expect(titleWithUnseen('현황 · ViT · Research Agent', 0)).toBe('현황 · ViT · Research Agent');
  expect(titleWithUnseen('현황 · ViT · Research Agent', 2)).toBe('(2) 현황 · ViT · Research Agent');
});

test('위 막대의 도는 작업: 종류와 제목, 여럿이면 가장 먼저 시작한 것', () => {
  expect(runningText([])).toBeNull();
  expect(runningText([job(1, 'SEARCH', 'QUEUED')])).toBeNull();
  const jobs = [
    job(1, 'SEARCH', 'QUEUED', { title: '문헌 검색: vit' }),
    job(2, 'EXP_RUN', 'RUNNING', { title: '실험 실행: LR sweep', startedAt: 50 }),
    job(3, 'ANALYZE', 'RUNNING', { title: '논문 분석: a.pdf', startedAt: 10 }),
  ];
  expect(runningText(jobs)).toEqual({ label: '논문 분석', title: 'a.pdf' });
});

test('제목이 종류 이름과 같은 작업(현황 정리)은 같은 글을 두 번 적지 않는다', () => {
  expect(runningText([job(1, 'STATUS', 'RUNNING', { title: '현황 정리' })])).toEqual({ label: '현황 정리', title: '' });
  expect(jobNotice(job(1, 'STATUS', 'DONE', { title: '현황 정리' }), null).text).toBe('현황 정리 완료');
  expect(jobNotice(job(1, 'STATUS', 'FAILED', { title: '현황 정리', error: '한도' }), '다른 연구').text).toBe(
    '현황 정리 실패 · 다른 연구\n한도',
  );
});
