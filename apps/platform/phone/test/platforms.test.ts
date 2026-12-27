import { describe, expect, test } from 'bun:test';

import {
  confirmOf,
  devHomeView,
  type DevSession,
  issueAction,
  loadDevHome,
  noticeHref,
  openReview,
  replyDelivered,
  schedule,
} from '../src/lib/dev.ts';
import type { Get } from '../src/lib/home.ts';
import {
  type ChatTurn,
  jobTitle,
  loadResearchHome,
  loopBadge,
  projectTab,
  recapLines,
  runBadge,
  stepTones,
  taskBadge,
  turnsAsFlow,
} from '../src/lib/research.ts';
import {
  changeHref,
  type Episode,
  episodeActions,
  type Lecture,
  lectureTodo,
  loadVideoHome,
  splitBlocked,
  stageOfView,
  viewOf,
} from '../src/lib/video.ts';

/** 경로마다 정한 답. 없는 경로는 404 처럼 던진다 */
function table(replies: Readonly<Record<string, unknown>>): { readonly get: Get; readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    get: <T>(path: string) => {
      asked.push(path);
      return path in replies ? Promise.resolve(replies[path] as T) : Promise.reject(new Error(`없음: ${path}`));
    },
  };
}

const session = (x: Partial<DevSession>): DevSession => ({
  id: 1,
  projectPath: 'acme/shop',
  issueNumber: 7,
  issueTitle: '제목',
  issueUrl: null,
  state: 'DESIGN_WAIT',
  designText: '설계',
  changeSummary: '요약',
  prUrl: null,
  headSha: null,
  waitReason: '이유',
  lastError: null,
  updatedAt: '2026-12-22T00:00:00Z',
  waiting: true,
  active: true,
  ...x,
});

describe('개발', () => {
  test('확인 대기의 글과 단추. 병합은 온전한 head 가 있을 때만', () => {
    expect(confirmOf(session({}))).toEqual({ text: '설계', action: 'proceed' });
    expect(confirmOf(session({ state: 'REVIEW_WAIT' }))).toEqual({ text: '요약', action: 'proceed' });
    expect(confirmOf(session({ state: 'MERGE_WAIT', headSha: 'a'.repeat(40) }))).toEqual({ text: '이유', action: 'merge' });
    expect(confirmOf(session({ state: 'MERGE_WAIT', headSha: 'abc' }))?.action).toBeNull();
    expect(confirmOf(session({ waiting: false }))).toBeNull();
    expect(confirmOf(session({ state: 'FIXING' }))).toBeNull();
  });

  test('병합 대기에 남은 리뷰 지적은 마지막 리뷰의 것만 알린다', () => {
    const s = session({ state: 'MERGE_WAIT', headSha: 'a'.repeat(40) });
    const f = { file: 'a.ts', line: 3, severity: 'important', summary: '틀림', inRange: true };
    const old = { round: 1, headSha: 'b'.repeat(40), findings: [f] };
    expect(openReview(s, [{ round: 2, headSha: s.headSha!, findings: [f, { ...f, severity: 'nit' }] }, old])).toEqual({
      title: '병합을 막는 리뷰 지적 1건이 남아 있습니다. 병합하기 전에 확인해 주세요.',
      findings: ['a.ts:3 — 틀림'],
    });
    expect(openReview(s, [old])?.title).toContain('이전 커밋의 리뷰');
    expect(openReview(s, [{ round: 2, headSha: s.headSha!, findings: [] }, old])).toBeNull();
    expect(openReview(s, undefined)).toBeNull(); // 리뷰 기록을 주지 않는 이전 버전
    expect(openReview(session({}), [old])).toBeNull();
  });

  test('답이 전달됐는지는 dev 의 글로 가린다', () => {
    expect(replyDelivered({ result: 'acme/shop#7 에 답변을 전달했습니다: 진행' }).ok).toBe(true);
    expect(replyDelivered({ result: '기다리는 세션이 없습니다.' }).ok).toBe(false);
    expect(replyDelivered(null).ok).toBe(false);
  });

  test('이슈에서 할 수 있는 것', () => {
    const list = { ok: true, target: true, archived: false, label: 'ai-fix', issues: [] } as const;
    const issue = { iid: 1, title: '', labels: [] };
    expect(issueAction(list, issue)).toEqual({ kind: 'start', again: false });
    expect(issueAction(list, { ...issue, sessionId: 3 })).toEqual({ kind: 'start', again: true });
    expect(issueAction(list, { ...issue, sessionId: 3, active: true })).toEqual({ kind: 'open', sessionId: 3 });
    expect(issueAction(list, { ...issue, blocked: '작성자' })).toEqual({ kind: 'none', why: '작성자' });
    expect(issueAction({ ...list, archived: true }, issue).kind).toBe('none');
    expect(issueAction({ ...list, target: false }, issue).kind).toBe('none');
  });

  test('루틴의 요일', () => {
    expect(schedule({ enabled: true, days: ['MON', 'FRI'], runAt: '08:00' })).toBe('월, 금 08:00');
    expect(schedule({ enabled: true, days: [], runAt: '08:00' })).toBe('매일 08:00');
    expect(schedule({ enabled: false, days: [], runAt: '08:00' })).toBe('예약 꺼짐');
  });

  test('홈: 답을 처리하는 세션은 확인할 일이 아니고, 실행 확인을 기다리는 작업 공간은 확인할 일이다', () => {
    const v = devHomeView(
      {
        enabled: true,
        busyIds: [2],
        sessions: [session({}), session({ id: 2 }), session({ id: 3, state: 'DONE', waiting: false, active: false })],
      },
      null,
      {
        enabled: true,
        workspaces: [
          { id: 1, name: 'app', path: '/a', mode: 'ask', exists: true, runningThread: 4, waiting: 1 },
          { id: 2, name: '쉼', path: '/b', mode: 'ask', exists: true, runningThread: null, waiting: 0 },
        ],
      },
    );
    expect(v.todo.map((i) => i.href)).toEqual(['#/dev/session/1', '#/dev/space/1/4']);
    expect(v.live.map((i) => i.key)).toEqual(['s2']);
    expect(v.recent.map((i) => i.key)).toEqual(['s3']);
  });

  test('질의나 작업 공간을 읽지 못해도 이슈는 보인다', async () => {
    const { get } = table({ '/api/agent/overview?limit=50': { enabled: true, busyIds: [], sessions: [session({})] } });
    expect((await loadDevHome(get)).todo).toHaveLength(1);
  });
});

describe('연구', () => {
  const job = { id: 1, projectId: 1, experimentId: null, error: null, answer: null, createdAt: 1, finishedAt: null };
  test('작업 이름에서 종류를 뺀다', () => {
    expect(jobTitle({ kind: 'EXP_RUN', title: '실험 실행: 실험 001 실행' })).toBe('실험 001 실행');
    expect(jobTitle({ kind: 'STATUS', title: '' })).toBe('현황 정리');
  });
  test('탭: 없앤 작업과 연구실의 옛 주소는 현황으로 연다', () => {
    expect([undefined, 'jobs', 'lab', 'experiments', 'chat'].map(projectTab)).toEqual([
      'overview',
      'overview',
      'overview',
      'experiments',
      'chat',
    ]);
  });
  test('작업의 단계와 색, 검증 표시를 주지 않는 옛 연구 플랫폼', () => {
    expect(stepTones(1, 'VERIFYING')).toEqual(['done', 'run', 'muted', 'muted']);
    expect(stepTones(1, 'ESCALATED')).toEqual(['done', 'wait', 'muted', 'muted']);
    expect(stepTones(3, 'MERGED')).toEqual(['done', 'done', 'done', 'done']);
    expect(taskBadge({ state: 'PUBLISHING', tone: 'ok' })).toBe('done');
    expect(taskBadge({ state: 'PUBLISHING' })).toBe('run');
    // 끝난 실행은 검증을 통과했을 때만 초록이다
    expect(runBadge({ state: 'DONE', stateLabel: '완료', check: { label: '검증 전', tone: 'plain' } })).toEqual({
      label: '검증 전',
      tone: 'muted',
    });
    expect(runBadge({ state: 'DONE', stateLabel: '완료' })).toEqual({ label: '완료', tone: 'muted' });
    expect(turnsAsFlow([{ jobId: 4 } as ChatTurn]).items[0]).toMatchObject({ type: 'turn', key: 'turn-4', handoff: null });
  });
  test('지난번 이후를 몇 줄로 적는다', () => {
    const lines = recapLines({
      days: 1,
      claims: [
        { id: 'H1', title: '지연 시간', from: 'OPEN', to: 'SUPPORTED' },
        { id: 'H2', title: '그대로', from: 'OPEN', to: 'OPEN' },
      ],
      tasks: [{ id: 1, title: '분석', label: '검증 통과' }],
      runs: { done: 2, failed: 0 },
      decisions: [],
      findings: ['새 발견'],
      papers: 1,
    });
    expect(lines).toEqual(['H1 지연 시간: 아직 모름에서 근거 있음', '작업 1건, 실험 완료 2건, 새 문헌 1편', '새 발견']);
  });

  test('자동 진행의 배지', () => {
    const at = (mode: string, hold: { text: string } | null = null) => loopBadge({ mode, current: null, hold }).label;
    expect([at('OFF'), at('ON'), at('PAUSED'), at('ON', { text: '오늘 한도' })]).toEqual(['꺼짐', '진행 중', '일시정지', '대기 중']);
  });
  test('홈: 승인할 실험과 결정할 일은 확인할 일, 대화는 끝난 작업에 없다', async () => {
    const { get } = table({
      '/api/projects': [{ id: 1, name: 'MSA', stage: 'TOPIC', question: null, missing: false }],
      '/api/jobs/active': { jobs: [{ ...job, id: 9, kind: 'ANALYZE', title: '논문', status: 'RUNNING' }] },
      '/api/projects/1/jobs?limit=8': [
        { ...job, id: 2, kind: 'CHAT_RUN', title: '물음', status: 'DONE' },
        { ...job, id: 3, kind: 'SEARCH', title: '찾기', status: 'FAILED' },
      ],
      '/api/projects/1/experiments': [
        { id: 5, no: 1, title: 'ECE', status: 'PLANNED', createdAt: 3 },
        { id: 6, no: 2, title: '끝', status: 'DONE', createdAt: 3 },
      ],
      '/api/projects/1/harness/approvals': [
        { id: 1, title: '기준', kindLabel: '판정 기준', state: 'PENDING', createdAt: 4 },
        { id: 2, title: '지난', kindLabel: '규칙', state: 'APPROVED', createdAt: 4 },
      ],
    });
    const v = await loadResearchHome(get);
    expect(v.todo.map((i) => [i.title, i.href])).toEqual([
      ['실험 01: ECE', '#/research/1/experiments'],
      ['기준', '#/research/1'],
    ]);
    expect(v.live.map((i) => i.key)).toEqual(['j9']);
    expect(v.recent.map((i) => i.key)).toEqual(['j3']);
  });
});

describe('영상', () => {
  const episode = (x: Partial<Episode>): Episode =>
    ({
      id: 1,
      number: 1,
      title: '큰 그림',
      goal: '',
      targetSec: 180,
      status: 'PLANNED',
      visual: null,
      videoSec: null,
      youtube: null,
      error: null,
      createdAt: 1,
      ...x,
    }) as Episode;
  const visual = { title: '', scenes: [] } as unknown as Episode['visual'];
  const lecture = (episodes: readonly Episode[], approve = true): Lecture =>
    ({ settings: { approveTopics: approve, approveScripts: approve, autoUpload: false }, episodes }) as Lecture;
  const youtube = (privacy: string) => ({ url: 'https://youtu.be/x', privacy }) as unknown as Episode['youtube'];

  test('편의 단추: 첫째가 다음에 할 일이다', () => {
    expect(episodeActions(episode({}), true)).toEqual(['write']);
    expect(episodeActions(episode({ status: 'WRITTEN', visual }), true)).toEqual(['render', 'write']);
    expect(episodeActions(episode({ status: 'RENDERED', visual, videoSec: 170 }), true)[0]).toBe('upload');
    expect(episodeActions(episode({ status: 'RENDERED', visual, videoSec: 170 }), false)).toEqual(['rerender', 'write']);
    expect(episodeActions(episode({ status: 'UPLOADED', visual, videoSec: 170, youtube: youtube('private') }), true)[0]).toBe('publish');
    const scheduled = { ...youtube('private')!, publishAt: 1 };
    expect(episodeActions(episode({ status: 'UPLOADED', visual, videoSec: 170, youtube: scheduled }), true).slice(0, 2)).toEqual([
      'unschedule',
      'publish',
    ]);
    expect(episodeActions(episode({ status: 'UPLOADED', visual, videoSec: 170, youtube: youtube('public') }), true)[0]).toBe('unpublish');
    expect(episodeActions(episode({ status: 'RENDERING', visual }), true)).toEqual([]);
  });

  test('주제를 나눌 수 없는 이유', () => {
    expect(splitBlocked(lecture([]), 0, false)).toContain('노트');
    expect(splitBlocked(lecture([]), 1, true)).toContain('끝난 뒤');
    expect(splitBlocked(lecture([]), 1, false)).toBeNull();
    expect(splitBlocked(lecture([episode({ status: 'WRITTEN', visual })]), 1, false)).toContain('대본을 쓴');
  });

  test('자동으로 넘어가게 둔 것은 확인할 일이 아니다', () => {
    const p = { id: 2, name: '운영체제' } as never;
    const eps = [episode({}), episode({ id: 2, status: 'WRITTEN' }), episode({ id: 3, status: 'UPLOADED', youtube: youtube('private') })];
    expect(lectureTodo(p, lecture(eps)).map((i) => i.label)).toEqual(['주제 승인', '대본 승인', '보고 공개']);
    expect(lectureTodo(p, lecture(eps, false)).map((i) => i.label)).toEqual(['보고 공개']);
  });

  test('홈: 판 승인과 질문, 강의 하나를 못 읽어도 나머지는 보인다', async () => {
    const { get, asked } = table({
      '/api/projects': [
        { id: 1, name: '발표', category: 'TALK', reviewPending: true, openQuestions: 0, createdAt: 1 },
        { id: 2, name: '강의', category: 'LECTURE', reviewPending: false, openQuestions: 0, createdAt: 1 },
      ],
      '/api/jobs?limit=30': [{ id: 1, projectId: 1, kind: 'PLAN', title: '기획', status: 'QUEUED', createdAt: 1, finishedAt: null }],
    });
    const v = await loadVideoHome(get);
    expect(v.todo.map((i) => i.label)).toEqual(['버전 승인']);
    expect(v.live).toHaveLength(1);
    expect(asked).toContain('/api/projects/2/lecture');
  });

  test('채팅: 고친 것은 그 보기로, 폰에 없는 화면이면 프로젝트로 간다', () => {
    expect(changeHref(3, 'scenes')).toBe('#/video/3/scenes');
    expect(changeHref(3, 'lecture')).toBe('#/video/3/lecture');
    expect(changeHref(3, 'finish')).toBe('#/video/3');
    expect([viewOf('chat'), stageOfView('lecture'), stageOfView('script')]).toEqual([null, null, 'SCRIPT']);
  });

  test('홈: 도는 채팅을 누르면 채팅으로 간다', async () => {
    const job = { id: 9, projectId: 3, kind: 'CHAT', title: '채팅: 몇 편이야?', status: 'RUNNING', createdAt: 1, finishedAt: null };
    const v = await loadVideoHome(table({ '/api/projects': [], '/api/jobs?limit=30': [job] }).get);
    expect(v.live.map((i) => i.href)).toEqual(['#/video/3/chat']);
  });
});

test('개발 알림의 주소를 폰 화면으로 바꾼다', () => {
  const list = [session({ id: 5 })];
  expect(noticeHref('/agent#ref=acme%2Fshop%237', list)).toBe('#/dev/session/5');
  expect(noticeHref('/agent#ref=acme%2Fshop%238', list)).toBeNull();
  expect(noticeHref('/research#r=3', list)).toBe('#/dev/ask/3');
  expect(noticeHref('/workspace#w=2&t=9', list)).toBe('#/dev/space/2/9');
  expect([noticeHref('/settings#s=system', list), noticeHref('#maintain', list), noticeHref(null, list)]).toEqual([null, null, null]);
});
