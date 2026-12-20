import { describe, expect, test } from 'bun:test';
import { abortOutcome, activityRows, approveOutcome, loadActivity, type ActivityJob } from '../src/lib/activity';
import {
  issueRows,
  issuesPath,
  projectRows,
  routineRows,
  startConfirmText,
  startFields,
  startOutcome,
  type DevOpenIssue,
} from '../src/lib/dev-start';
import { notificationScreen } from '../src/lib/push-route';

function job(over: Partial<ActivityJob>): ActivityJob {
  return { id: 1, projectId: 1, kind: 'ANALYZE', title: '작업', status: 'DONE', error: null, createdAt: 100, finishedAt: 200, ...over };
}

describe('research, video 작업 화면', () => {
  test('도는 작업을 먼저, 그다음 최근에 끝난 순으로. 같은 id 는 한 번만', () => {
    const rows = activityRows(
      'research',
      [{ id: 1, name: '내 연구' }],
      [
        job({ id: 1, finishedAt: 300 }),
        job({ id: 2, status: 'RUNNING', finishedAt: null, createdAt: 50, kind: 'EXP_RUN' }),
        job({ id: 3, status: 'FAILED', error: '샌드박스 없음', finishedAt: 400 }),
        job({ id: 1, finishedAt: 300 }),
        job({ id: 4, projectId: 9, title: ' ' }),
      ],
    );
    expect(rows.map((r) => r.id)).toEqual([2, 3, 1, 4]);
    expect(rows[0]).toMatchObject({ meta: '내 연구, 실험 실행', statusLabel: '도는 중', tone: 'run', abortable: true });
    expect(rows[1]).toMatchObject({ tone: 'fail', hint: '샌드박스 없음', abortable: false });
    expect(rows[3]).toMatchObject({ title: '논문 분석', meta: '프로젝트 #9, 논문 분석' });
  });

  test('video 의 판을 만든 작업은 PC 에서 승인하라고 안내한다', () => {
    const [plan, material] = activityRows('video', [{ id: 1, name: '영상' }], [job({ id: 1, kind: 'PLAN', finishedAt: 500 }), job({ id: 2, kind: 'MATERIAL' })]);
    expect(plan).toMatchObject({ tone: 'confirm', statusLabel: '완료' });
    expect(plan!.hint).toContain('PC 화면');
    expect(material).toMatchObject({ tone: 'done', hint: null, meta: '영상, 자료 분석' });
  });

  test('research 는 프로젝트마다 작업과 승인 대기 실험을 읽는다', async () => {
    const asked: string[] = [];
    const answers: Record<string, unknown> = {
      '/api/projects': [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
      '/api/projects/1/jobs?limit=10': [job({ id: 11, projectId: 1 })],
      '/api/projects/2/jobs?limit=10': [job({ id: 21, projectId: 2, kind: 'EXP_PLAN' })],
      '/api/projects/1/experiments': [],
      '/api/projects/2/experiments': [
        { id: 5, no: 3, title: '학습률', hypothesis: '작으면 낫다', status: 'PLANNED' },
        { id: 6, no: 4, title: '끝난 것', hypothesis: '', status: 'DONE' },
      ],
    };
    const view = await loadActivity('research', (path) => {
      asked.push(path);
      return Promise.resolve(answers[path]);
    });
    expect(asked[0]).toBe('/api/projects');
    expect(asked.slice(1, 3)).toEqual(['/api/projects/2/jobs?limit=10', '/api/projects/2/experiments']);
    expect(view.experiments).toEqual([{ id: 5, title: '실험 03: 학습률', project: 'B', hypothesis: '작으면 낫다' }]);
    expect(view.rows.map((r) => r.id).sort()).toEqual([11, 21]);
  });

  test('video 는 프로젝트 목록과 전체 작업 목록 둘만 읽는다', async () => {
    const asked: string[] = [];
    const view = await loadActivity('video', (path) => {
      asked.push(path);
      return Promise.resolve(path === '/api/projects' ? [{ id: 1, name: '영상' }] : [job({ kind: 'SCRIPT' })]);
    });
    expect(asked).toEqual(['/api/projects', '/api/jobs?limit=50']);
    expect(view.rows[0]!.meta).toBe('영상, 대본');
    expect(view.experiments).toEqual([]);
  });

  test('중단, 승인 응답 읽기', () => {
    expect(abortOutcome({ aborted: true }).ok).toBe(true);
    expect(abortOutcome({ ok: true, aborted: false }).ok).toBe(false);
    expect(approveOutcome({ id: 42, kind: 'EXP_RUN' })).toMatchObject({ ok: true });
    expect(approveOutcome(null).ok).toBe(false);
  });
});

describe('dev 작업 시작', () => {
  const list = (issues: DevOpenIssue[], over: { target?: boolean; archived?: boolean } = {}) =>
    ({ ok: true, project: 'acme/shop', target: over.target ?? true, archived: over.archived ?? false, label: 'ai-fix', issues }) as const;
  const issue = (over: Partial<DevOpenIssue>): DevOpenIssue => ({ iid: 1, title: '버튼', labels: [], author: 'kim', ...over });

  test('시작 버튼 규칙은 dev 화면과 같다', () => {
    const rows = issueRows(
      list([
        issue({ iid: 1 }),
        issue({ iid: 2, state: 'FAILED', sessionId: 9 }),
        issue({ iid: 3, state: 'DESIGN_WAIT', active: true }),
        issue({ iid: 4, state: 'DONE' }),
        issue({ iid: 5, blocked: '신뢰하지 않는 작성자' }),
      ]),
    );
    expect(rows.map((r) => r.action)).toEqual(['시작', '다시 시작', null, null, null]);
    expect(rows[1]!.meta).toBe('지난 세션: 실패, kim');
    expect(rows[2]!.meta).toBe('세션 진행 중, kim');
    expect(rows[4]!.blocked).toBe('신뢰하지 않는 작성자');
    expect(issueRows(list([issue({})], { archived: true }))[0]!.disabled).toBe(true);
  });

  test('확인 글: 다시 시작은 기록이 지워지고, 대상이 아니면 추가된다고 적는다', () => {
    const [first, again] = issueRows(list([issue({ iid: 1 }), issue({ iid: 2, state: 'FAILED' })]));
    expect(startConfirmText('acme/shop', true, first!)).toBe('acme/shop#1 를 시작할까요?');
    const text = startConfirmText('acme/shop', false, again!);
    expect(text).toContain('처음부터 다시');
    expect(text).toContain('기록은 지워집니다');
    expect(text).toContain('대상에 추가');
  });

  test('요청과 응답', () => {
    expect(issuesPath('acme/shop')).toBe('/api/issues-list?project=acme%2Fshop');
    expect(startFields('acme/shop', 3)).toEqual({ project: 'acme/shop', number: 3 });
    expect(startOutcome({ ok: true, added: false, result: 'shop#3 시작' })).toEqual({ ok: true, message: 'shop#3 시작' });
    expect(startOutcome({ ok: false, result: '' })).toEqual({ ok: false, message: '알 수 없는 응답입니다.' });
    expect(projectRows({ enabled: true, projects: [{ path: 'a/b', error: '조회 실패' }, { path: 'c/d', id: 1, webUrl: 'u', defaultBranch: 'main' }] })).toEqual([
      { path: 'a/b', error: '조회 실패' },
      { path: 'c/d', error: null },
    ]);
  });

  test('루틴 줄: 요일과 시각, 꺼졌으면 꺼짐', () => {
    const base = { id: 1, name: '아침', question: '새 논문', days: ['MON', 'WED'], runAt: '09:00', enabled: true, lastRunAt: null, nextRunAt: null };
    expect(routineRows({ routines: [base, { ...base, id: 2, enabled: false }, { ...base, id: 3, days: [] }] }).map((r) => r.schedule)).toEqual([
      '월 수 09:00',
      '예약 꺼짐',
      '요일 없음',
    ]);
  });
});

describe('알림을 눌렀을 때 열 화면', () => {
  test('dev 는 확인 대기, research, video 는 작업 화면. 모르는 값은 열지 않는다', () => {
    expect(notificationScreen({ screen: 'confirm' })).toBe('/confirm');
    expect(notificationScreen({ screen: 'activity', platform: 'video' })).toBe('/activity?platform=video');
    expect(notificationScreen({ screen: 'activity', platform: 'dev' })).toBeNull();
    expect(notificationScreen({ screen: 'x' })).toBeNull();
  });
});
