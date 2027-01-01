import { describe, expect, test } from 'bun:test';

import {
  briefOf,
  type DevSession,
  issueAction,
  kindOf,
  mergeOf,
  noticeHref,
  openReview,
  type PlanRow,
  planWaits,
  replyDelivered,
  schedule,
  stepOf,
} from '../src/lib/dev.ts';
import { chipsOf, tasksOf } from '../src/lib/dev-tasks.ts';
import {
  type ChatTurn,
  claimLines,
  decisionsOf,
  jobTitle,
  loopBadge,
  projectTab,
  recapLines,
  rejectable,
  runBadge,
  stepTones,
  taskBadge,
  turnsAsFlow,
} from '../src/lib/research.ts';
import { changeHref, type Episode, episodeActions, type Lecture, splitBlocked, stageOfView, viewOf } from '../src/lib/video.ts';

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

const plan = (x: Partial<PlanRow>): PlanRow => ({
  id: 9,
  project: 'acme/shop',
  title: '주문 목록 개선',
  state: 'RUNNING',
  note: null,
  held: false,
  waiting: null,
  finished: 0,
  total: 3,
  current: '기간 검색',
  currentSession: { id: 1, state: 'DESIGN_WAIT' },
  sessionIds: [1],
  updatedAt: '2026-12-22T00:00:00Z',
  ...x,
});

describe('개발의 작업 목록', () => {
  const of = (sessions: readonly DevSession[], plans: readonly PlanRow[], busyIds: readonly number[] = []) =>
    tasksOf({ busyIds, sessions }, plans).map((t) => [t.key, t.group, t.meta, t.href]);

  test('계획과 그 이슈는 한 줄이고, 확인할 이슈가 있으면 그 이슈를 연다', () => {
    expect(of([session({}), session({ id: 2, state: 'FIXING', waiting: false })], [plan({})])).toEqual([
      ['p9', 'ask', '계획, 이슈 1/3', '#/dev/session/1'],
      ['s2', 'run', '이슈 #7', '#/dev/session/2'],
    ]);
    // 답을 보낸 직후(에이전트가 다시 도는 중)는 진행 중이다
    expect(of([session({})], [plan({})], [1])[0]).toEqual(['p9', 'run', '계획, 이슈 1/3', '#/dev/session/1']);
  });

  test('승인, 일시정지, PR 병합 대기는 계획을 연다', () => {
    const one = (x: Partial<PlanRow>) => of([], [plan({ currentSession: null, sessionIds: [], ...x })])[0];
    expect(one({ state: 'REVIEW' })).toEqual(['p9', 'ask', '계획, 이슈 3개', '#/dev/plan/9']);
    expect(one({ state: 'PAUSED', held: true })?.[1]).toBe('run');
    expect(one({ note: 'PR 병합을 기다립니다', currentSession: { id: 1, state: 'DONE' } })).toEqual([
      'p9',
      'ask',
      '계획, 이슈 1/3',
      '#/dev/plan/9',
    ]);
    expect(one({ state: 'DONE', finished: 3 })?.slice(1, 3)).toEqual(['done', '계획, 이슈 3/3']);
  });

  test('닫은 계획의 이슈는 진행 중일 때만 따로 보인다. 옛 개발 플랫폼은 계획과 이슈를 따로 보인다', () => {
    const closed = plan({ state: 'CLOSED', currentSession: null, sessionIds: [1, 2] });
    const sessions = [session({}), session({ id: 2, state: 'DONE', waiting: false, active: false })];
    expect(of(sessions, [closed]).map((t) => t[0])).toEqual(['s1', 'p9']);
    const { currentSession: _c, sessionIds: _s, ...old } = plan({});
    expect(of([session({})], [old]).map((t) => t.slice(0, 2))).toEqual([
      ['s1', 'ask'],
      ['p9', 'run'],
    ]);
  });

  test('프로젝트 줄: 전체가 맨 앞, 확인할 일이 있는 것이 그다음. 하나뿐이면 비어 있다', () => {
    const tasks = tasksOf(
      { busyIds: [], sessions: [session({}), session({ id: 2, projectPath: 'acme/api', state: 'FIXING', waiting: false })] },
      [],
    );
    expect(chipsOf(['acme/web', 'acme/api', 'acme/shop'], tasks, [{ project: 'acme/shop' }])).toEqual([
      { path: '', name: '전체', ask: 2, run: 1 },
      { path: 'acme/shop', name: 'shop', ask: 2, run: 0 },
      { path: 'acme/api', name: 'api', ask: 0, run: 1 },
      { path: 'acme/web', name: 'web', ask: 0, run: 0 },
    ]);
    expect(chipsOf(['acme/shop'], [], [])).toEqual([]);
    expect(chipsOf(['a/web', 'b/web'], [], []).map((c) => c.name)).toEqual(['전체', 'a/web', 'b/web']);
  });
});

describe('개발', () => {
  test('사람이 확인할 차례만 확인 화면이다', () => {
    const at = (x: Partial<DevSession>) => stepOf(session(x));
    expect([at({}), at({ state: 'REVIEW_WAIT' }), at({ state: 'MERGE_WAIT' }), at({ state: 'FIXING' }), at({ waiting: false })]).toEqual([
      'design',
      'review',
      'merge',
      null,
      null,
    ]);
  });

  test('설계: 답할 것과 핵심을 먼저, 나머지는 접는다. 코드 블록의 ## 는 제목이 아니다', () => {
    const text =
      '## 작업 유형\nfix\n\n## 원인\n이유\n```sh\n## 주석\n```\n\n## 수정 설계\n- 고침\n\n## 검증 방법\n시험\n\n## 확인 필요\n- 빼도 될까요?';
    const b = briefOf('design', text);
    expect(b.ask).toBe('- 빼도 될까요?');
    expect(b.main.map((p) => p.title)).toEqual(['수정 설계']);
    expect(b.rest[0]!.body).toContain('## 주석');
    expect([b.rest.map((p) => p.title), kindOf(text)]).toEqual([['원인', '검증 방법'], 'fix']);
    const v = briefOf(
      'design',
      '## 작업 유형\nfeature — x\n## 수정 설계\n1\n## 한눈에\n### 결론\n만듭니다\n### 달라지는 점\n- a | b | c\n## 확인 필요\n### 숨길까요?\n- 숨기기 (추천) | 1\n- 보이기 | 2',
    );
    expect(v.glance?.conclusion).toBe('만듭니다');
    expect(v.choices).toHaveLength(1);
    expect(v.rest).toEqual([]);
    expect(b.glance).toBeNull();
    expect(b.choices).toBeNull();
    expect(briefOf('design', '## 원인\n이유\n## 확인 필요\n- 없음').ask).toBeNull();
    // 모양이 다른 글은 줄이지 않고 그대로 보인다
    expect(briefOf('design', '그냥 글')).toEqual({
      ask: null,
      main: [{ title: '', body: '그냥 글' }],
      rest: [],
      glance: null,
      choices: null,
    });
    expect(briefOf('review', null).main).toEqual([]);
  });

  test('병합: 지금 head 의 결과만 쓰고, 막혔으면 이유를 준다', () => {
    const head = 'a'.repeat(40);
    const ci = (headSha: string, mergeState = 'CLEAN') =>
      JSON.stringify({
        headSha,
        mergeState,
        checks: [
          { name: 'test', outcome: 'pass' },
          { name: 'lint', outcome: 'fail' },
        ],
      });
    const mergeGate = JSON.stringify({
      headSha: head,
      items: [
        { key: 'ci', name: 'CI', ok: true },
        { key: 'risk', name: '위험', ok: false, detail: '인증' },
      ],
    });
    const m = mergeOf({ headSha: head, ciDetail: ci(head), mergeGate });
    expect([m.blocked, m.checks.map((c) => [c.name, c.state])]).toEqual([
      null,
      [
        ['lint', 'fail'],
        ['위험', 'wait'],
        ['test', 'ok'],
      ],
    ]);
    expect(mergeOf({ headSha: head, ciDetail: ci('b'.repeat(40)), mergeGate: '깨짐' })).toEqual({ blocked: null, checks: [] });
    expect(mergeOf({ headSha: head, ciDetail: ci(head, 'DIRTY') }).blocked).toContain('충돌');
    expect(mergeOf({ headSha: 'abc' }).blocked).not.toBeNull();
  });

  test('계획: 스스로 멈춘 것은 확인할 일이 아니다', () => {
    const p = {
      id: 1,
      project: '',
      title: '',
      note: null,
      held: false,
      waiting: null,
      finished: 0,
      total: 1,
      current: null,
      updatedAt: '',
    };
    expect([
      planWaits({ ...p, state: 'REVIEW' }),
      planWaits({ ...p, state: 'PAUSED' }),
      planWaits({ ...p, state: 'PAUSED', held: true }),
      planWaits({ ...p, state: 'RUNNING' }),
      planWaits({ ...p, state: 'RUNNING', note: 'PR 병합' }),
    ]).toEqual([true, true, false, false, true]);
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
    expect(lines).toEqual(['지연 시간: 아직 모름에서 근거 있음', '작업 1건, 실험 완료 2건, 새 문헌 1편', '새 발견']);
  });

  test('자동 진행의 배지', () => {
    const at = (mode: string, hold: { text: string } | null = null) => loopBadge({ mode, current: null, hold }).label;
    expect([at('OFF'), at('ON'), at('PAUSED'), at('ON', { text: '오늘 한도' })]).toEqual(['꺼짐', '진행 중', '일시정지', '대기 중']);
  });
  test('결정할 것: 승인, 방향 점검의 질문, 실험 계획을 한 목록으로. 정한 것은 뺀다', () => {
    const ask = {
      id: '17-0',
      stage: 'HYPOTHESIS',
      claims: [],
      question: '그대로 둘까요?',
      finding: '',
      recommend: 0,
      why: '이유. 더',
      facts: [],
      options: [{ label: '두기', effect: '' }],
      detail: '',
      answer: null,
    };
    const approval = {
      id: 9,
      kind: 'criteria',
      kindLabel: '판정 기준',
      title: '기준',
      reason: '첫 문장. 둘째',
      proposal: '',
      comment: null,
      createdAt: 1,
    };
    const list = decisionsOf(1, 'EXPERIMENT', {
      asks: [ask, { ...ask, id: '17-1', answer: { choice: 0, at: 1 } }],
      approvals: [
        { ...approval, state: 'PENDING' },
        { ...approval, id: 8, state: 'APPROVED' },
      ],
      waiting: { experiments: [{ id: 5, no: 1, title: 'ECE' }], runs: [] },
    });
    expect(list.map((d) => [d.tag, d.question, d.note, d.href])).toEqual([
      ['설계', '기준', '첫 문장.', '#/research/1/decide/approval-9'],
      ['가설', '그대로 둘까요?', '추천: 두기', '#/research/1/decide/ask-17-0'],
      ['설계', '「ECE」 실험을 시작할까요?', '실험 01의 계획이 나왔습니다', '#/research/1/experiment/5'],
    ]);
  });
  test('선택지가 있는 서버의 요청은 거절할 수 없다', () => {
    const options = [{ label: '가', effect: '' }];
    expect([rejectable({ kind: 'stuck', options }), rejectable({ kind: 'charter', options }), rejectable({ kind: 'stuck' })]).toEqual([
      false,
      true,
      true,
    ]);
  });
  test('주장은 쉬운 이름을 앞에. 이름이 없는 옛 점검은 기준 문서의 제목을 쓴다', () => {
    const claims = [
      { id: 'H1', title: '제목 하나', standing: 'MIXED' },
      { id: 'H2', title: '제목 둘', standing: 'OPEN' },
    ];
    const lines = claimLines(claims, { items: [{ claim: 'H1', title: null, name: { name: '미리 데우기', meaning: '뜻' } }] });
    expect(lines.map((c) => [c.name, c.meaning, c.label])).toEqual([
      ['미리 데우기', '뜻', '엇갈림'],
      ['제목 둘', '', '아직 모름'],
    ]);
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
    expect(splitBlocked(lecture([episode({ status: 'WRITTEN', visual })]), 1, false)).toContain('대본을 만든');
  });

  test('채팅: 고친 것은 그 보기로, 폰에 없는 화면이면 프로젝트로 간다', () => {
    expect(changeHref(3, 'scenes')).toBe('#/video/3/scenes');
    expect(changeHref(3, 'lecture')).toBe('#/video/3/lecture');
    expect(changeHref(3, 'finish')).toBe('#/video/3');
    expect([viewOf('chat'), stageOfView('lecture'), stageOfView('script')]).toEqual([null, null, 'SCRIPT']);
  });
});

test('개발 알림의 주소를 폰 화면으로 바꾼다', () => {
  const list = [session({ id: 5 })];
  expect(noticeHref('/agent#ref=acme%2Fshop%237', list)).toBe('#/dev/session/5');
  expect(noticeHref('/agent#ref=acme%2Fshop%238', list)).toBeNull();
  expect(noticeHref('/plan#p=7', list)).toBe('#/dev/plan/7');
  expect(noticeHref('/agent#p=7', list)).toBe('#/dev/plan/7');
  expect(noticeHref('/research#r=3', list)).toBe('#/dev/ask/3');
  expect(noticeHref('/workspace#w=2&t=9', list)).toBe('#/dev/space/2/9');
  expect([noticeHref('/settings#s=system', list), noticeHref('#maintain', list), noticeHref(null, list)]).toEqual([null, null, null]);
});
