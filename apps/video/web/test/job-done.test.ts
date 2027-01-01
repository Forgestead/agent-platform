import type { JobView } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { isOnScreen, jobDone, JobWatch } from '../src/lib/job-done.ts';

const job = (over: Partial<JobView> = {}): JobView => ({
  id: 9,
  projectId: 1,
  kind: 'PLAN',
  stage: 'PLAN',
  episodeId: null,
  title: '기획 만들기',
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

describe('끝난 작업의 알림', () => {
  test('판을 남긴 단계 작업: 「기획 새 버전(v1)을 만들었습니다」와 그 단계 화면', () => {
    expect(jobDone(job({ result: { saved: true, versionId: 4, version: 1, text: '' } }))).toEqual({
      jobId: 9,
      projectId: 1,
      route: { screen: 'plan', projectId: 1 },
      kind: 'ok',
      text: '기획 새 버전(v1)을 만들었습니다.',
    });
  });

  test('내용 검증은 지적 수를 알리고, 그사이 내용이 바뀌어 그만둔 것은 알리지 않는다', () => {
    const check = { kind: 'CHECK', stage: 'SCRIPT', title: '내용 검증: 대본 v1' } as const;
    expect(jobDone(job({ ...check, result: { findings: 2 } }))).toMatchObject({
      route: { screen: 'script' },
      text: '내용 검증: 대본 v1: 지적 2개',
    });
    expect(jobDone(job({ ...check, result: { skipped: true } }))).toBeNull();
  });

  test('채팅의 답은 채팅 패널에서 본다', () => {
    expect(jobDone(job({ kind: 'CHAT', stage: null }))).toMatchObject({ chat: true, text: '채팅에 답이 왔습니다.' });
  });

  test('다시 하기는 수정한 단계의 화면으로 간다', () => {
    const done = jobDone(
      job({ kind: 'REVISE', stage: 'SCENES', title: '피드백 반영: 장면 v1 피드백', result: { saved: true, version: 2 } }),
    );
    expect(done).toMatchObject({ route: { screen: 'scenes' }, text: '장면 새 버전(v2)을 만들었습니다.' });
  });

  test('판 없이 질문만 남긴 작업은 그렇게 알린다', () => {
    const done = jobDone(job({ kind: 'REVISE', stage: 'SCRIPT', result: { saved: false, questions: 2 } }));
    expect(done).toMatchObject({ route: { screen: 'script' }, kind: '', text: '대본 작업이 새 버전 없이 「확인할 것」 2개를 남겼습니다.' });
  });

  test('자료 분석은 파일 이름과 자료 화면', () => {
    const done = jobDone(job({ kind: 'MATERIAL', stage: null, title: '자료 분석: 발표자료.pdf' }));
    expect(done).toMatchObject({ route: { screen: 'materials' }, kind: 'ok', text: '자료 분석이 끝났습니다: 발표자료.pdf' });
  });

  test('실패는 이유와 함께(긴 이유는 줄인다)', () => {
    expect(jobDone(job({ status: 'FAILED', error: '저장 도구를 부르지 않았습니다.' }))).toMatchObject({
      kind: 'err',
      route: { screen: 'plan' },
      text: '기획 만들기 작업이 실패했습니다: 저장 도구를 부르지 않았습니다.',
    });
    expect(jobDone(job({ status: 'FAILED', error: null }))!.text).toBe('기획 만들기 작업이 실패했습니다.');
    const long = jobDone(job({ status: 'FAILED', error: `가\n${'나'.repeat(300)}` }))!.text;
    expect(long.endsWith('…')).toBe(true);
    expect([...long].length).toBeLessThan(150);
  });

  test('실행 중인 작업과 사람이 중단한 작업은 알리지 않는다', () => {
    expect(jobDone(job({ status: 'RUNNING' }))).toBeNull();
    expect(jobDone(job({ status: 'QUEUED' }))).toBeNull();
    expect(jobDone(job({ status: 'ABORTED' }))).toBeNull();
  });
});

describe('지금 보는 화면인가', () => {
  test('같은 프로젝트의 같은 화면만 참', () => {
    const done = { route: { screen: 'plan', projectId: 1 } } as const;
    expect(isOnScreen({ screen: 'plan', projectId: 1 }, done)).toBe(true);
    expect(isOnScreen({ screen: 'script', projectId: 1 }, done)).toBe(false);
    expect(isOnScreen({ screen: 'plan', projectId: 2 }, done)).toBe(false);
    expect(isOnScreen({ screen: 'board' }, done)).toBe(false);
  });

  test('영상 작업은 그 영상의 단계로 가고, 그 영상이나 재생목록을 보고 있으면 알리지 않는다', () => {
    const done = jobDone(job({ kind: 'RENDER', stage: null, episodeId: 7, title: '영상 만들기' }))!;
    const at = { screen: 'video', projectId: 1, episodeId: 7, step: 'making' } as const;
    expect(done.route).toEqual(at);
    expect(isOnScreen({ ...at, step: 'topic' }, done)).toBe(true);
    expect(isOnScreen({ ...at, episodeId: 8 }, done)).toBe(false);
    expect(isOnScreen({ screen: 'playlist', projectId: 1 }, done)).toBe(true);
    expect(isOnScreen({ screen: 'materials', projectId: 1 }, done)).toBe(false);
  });
});

describe('작업 지켜보기', () => {
  test('끝남은 한 번만 알린다(같은 끝남 이벤트가 또 와도)', () => {
    const watch = new JobWatch();
    expect(watch.see(job({ status: 'QUEUED' }))).toBeNull();
    expect(watch.see(job({ status: 'RUNNING' }))).toBeNull();
    expect(watch.see(job({ status: 'DONE', result: { saved: true, version: 1 } }))).toMatchObject({
      text: '기획 새 버전(v1)을 만들었습니다.',
    });
    expect(watch.see(job({ status: 'DONE', result: { saved: true, version: 1 } }))).toBeNull();
  });

  test('도는 것을 보지 못한 작업의 끝남도 알린다(화면을 연 뒤 바로 끝난 작업)', () => {
    const watch = new JobWatch();
    expect(watch.see(job({ id: 3, status: 'FAILED', error: '이유' }))).toMatchObject({ jobId: 3, kind: 'err' });
  });

  test('줄에 있는 것으로 본 작업은 끝난 것을 볼 때까지 기억한다(다시 붙었을 때 다시 읽는다)', () => {
    const watch = new JobWatch();
    watch.see(job({ id: 1, status: 'QUEUED' }));
    watch.see(job({ id: 2, status: 'RUNNING' }));
    expect(watch.watching()).toEqual([1, 2]);
    // 끊긴 동안 1번이 끝났다: 다시 읽은 상태를 넣으면 알린다
    expect(watch.see(job({ id: 1, status: 'DONE', result: { saved: true, version: 3 } }))).toMatchObject({
      jobId: 1,
      text: '기획 새 버전(v3)을 만들었습니다.',
    });
    expect(watch.watching()).toEqual([2]);
    // 중단은 알리지 않지만 더 지켜보지도 않는다
    expect(watch.see(job({ id: 2, status: 'ABORTED' }))).toBeNull();
    expect(watch.watching()).toEqual([]);
  });
});
