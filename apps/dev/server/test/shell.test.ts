import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { contrast, readTokenBlocks } from '@forgestead/agent-core/product/tokens.ts';
import { parseHarness, parseManifest, parseStatus } from '@forgestead/contract/parse.ts';
import { blockedOnPhone } from '@forgestead/contract/phone.ts';
import type { PushKind } from '@forgestead/contract/status.ts';
import { afterAll, describe, expect, test } from 'bun:test';

import type { IssueSessionView } from '../src/api/agent.ts';
import type { WorkspaceRow } from '../src/api/lists.ts';
import type { PlanView } from '../src/api/plan.ts';
import { createServices } from '../src/boot/services.ts';
import { loadConfig } from '../src/config/config.ts';
import { openMemoryDatabase } from '../src/db/open.ts';
import { createHandler } from '../src/http/app.ts';
import type { Notice } from '../src/notify/notifications.ts';
import { STARTED_TITLE } from '../src/ops/alerts.ts';
import { manifest } from '../src/shell/manifest.ts';
import { phonePush, shellStatus, type StatusInput } from '../src/shell/status.ts';

const root = mkdtempSync(join(tmpdir(), 'dev-agent-shell-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const AT = '2026-12-23T04:00:00.000Z';
const EMPTY: StatusInput = {
  limit: { active: false, until: null, untilText: null, lastHitAt: null, message: null },
  sessions: [],
  busyIds: [],
  asks: [],
  plans: [],
  candidates: [],
  workspaces: [],
  talks: [],
  maintain: { enabled: false, reason: '' },
  inbox: [],
  plan: null,
  hold: null,
};
const session = (id: number, state: string, flags: Partial<IssueSessionView>): IssueSessionView =>
  ({
    id,
    projectPath: 'acme/shop',
    issueNumber: id,
    issueTitle: `이슈 ${id}`,
    state,
    updatedAt: AT,
    waiting: false,
    active: true,
    pending: false,
    ...flags,
  }) as IssueSessionView;
const inbox = (id: number, n: Partial<Notice>): Notice => ({
  id,
  kind: 'issue',
  level: 'info',
  title: '알림',
  body: null,
  link: null,
  createdAt: new Date(AT),
  ...n,
});

function build(input: Partial<StatusInput>) {
  const parsed = parseStatus(shellStatus({ ...EMPTY, ...input }, new Date(AT)));
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  return parsed.value;
}

test('소개서와 상태를 두 주소로 준다', async () => {
  const config = loadConfig({ ISSUE_ENABLED: 'false', FORGESTEAD_PEERS: 'off' }, new Map(), root);
  const database = openMemoryDatabase();
  const services = createServices(config, database);
  try {
    const handler = createHandler(config, { status: services.status, routes: services.routes });
    const get = async (path: string): Promise<unknown> => (await handler(new Request(`http://127.0.0.1:${config.port}${path}`))).json();
    expect(parseManifest(await get('/api/shell/manifest'))).toMatchObject({ ok: true, value: { id: 'dev', version: config.version } });
    expect(parseHarness(await get('/api/shell/harness'))).toMatchObject({ ok: true, value: { mcp: [] } });
    expect(parseStatus(await get('/api/shell/status'))).toMatchObject({
      ok: true,
      value: { health: { state: 'ok' }, turns: [], jobs: [] },
    });
  } finally {
    services.stop();
    database.close();
  }
});

test('폰에서 설정과 폴더 등록을 막고, 일과 작업 공간의 대화는 연다', () => {
  const { phone } = manifest('1.0.0');
  const blocked = (path: string): boolean => blockedOnPhone(phone, 'POST', path);
  for (const path of [
    '/api/maintain/ask',
    '/api/system/restart',
    '/api/mcp-servers',
    '/api/workspaces',
    '/api/workspaces/3',
    '/api/workspaces/turns/3/revert',
  ]) {
    expect([path, blocked(path)]).toEqual([path, true]);
  }
  for (const path of [
    '/api/workspaces/3/ask',
    '/api/workspaces/attach',
    '/api/workspaces/approvals/3',
    '/api/workspaces/turns/3/abort',
    '/api/agent/reply',
    '/api/research',
    '/api/research/attach',
    '/api/routines',
  ]) {
    expect([path, blocked(path)]).toEqual([path, false]);
  }
});

describe('상태', () => {
  test('배포와 CI 의 이슈 후보는 저장소마다 확인할 일 하나로 내고, 의존성은 내지 않는다', () => {
    const c = (id: number, kind: 'deploy' | 'ci' | 'dependency') =>
      ({ id, project: 'acme/shop', kind, title: `후보 ${id}`, body: '', url: null, from: null, at: AT }) as const;
    expect(build({ candidates: [c(3, 'ci'), c(2, 'deploy'), c(1, 'dependency')] }).turns).toEqual([
      { id: 'candidate-3', title: '후보 3 외 1건', href: '/home', at: AT, ask: '이슈 후보 확인', place: 'acme/shop' },
    ]);
    expect(build({ candidates: [c(1, 'dependency')] }).turns).toEqual([]);
  });

  test('사람을 기다리는 이슈는 내 차례, 답을 받아 도는 중이면 도는 작업', () => {
    const got = build({
      busyIds: [2],
      sessions: [
        session(1, 'DESIGN_WAIT', { waiting: true }),
        session(2, 'REVIEW_WAIT', { waiting: true }),
        session(3, 'NEW', { pending: true, active: false }),
        session(4, 'DONE', { active: false }),
      ],
    });
    expect(got.turns).toEqual([
      { id: 'issue-1-DESIGN_WAIT', title: '이슈 1', href: '/agent#s=1', at: AT, ask: '설계 확인', place: 'acme/shop#1' },
    ]);
    expect(got.jobs.map((j) => [j.id, j.state])).toEqual([
      ['issue-2', 'running'],
      ['issue-3', 'queued'],
    ]);
  });

  test('계획은 목표 단위로 내고, 계획의 이슈를 저장소로 다시 내지 않는다', () => {
    const plan = (id: number, state: PlanView['state'], more: Partial<PlanView> = {}): PlanView => ({
      id,
      project: 'acme/shop',
      title: `계획 ${id}`,
      goal: '',
      summary: '',
      state,
      note: null,
      held: false,
      waiting: null,
      finished: 0,
      total: 2,
      current: null,
      currentSession: null,
      sessionIds: [],
      jobId: id,
      issues: [],
      createdAt: AT,
      updatedAt: AT,
      ...more,
    });
    const step = { id: 1, title: '이슈 1', body: '', state: 'RUNNING', number: 1, url: null } as const;
    const got = build({
      sessions: [session(1, 'MERGE_WAIT', { waiting: true })],
      plans: [
        plan(1, 'RUNNING', { finished: 1, current: '이슈 1', issues: [{ ...step, session: { id: 1, state: 'MERGE_WAIT', prUrl: null } }] }),
        plan(2, 'REVIEW'),
        plan(3, 'DRAFTING'),
        plan(4, 'PAUSED', { held: true, current: '이슈 1' }),
        plan(5, 'PAUSED', { note: '실패', current: '이슈 1' }),
      ],
    });
    const byId = new Map(got.projects?.map((p) => [p.id, p]));
    expect([...byId.keys()].sort()).toEqual(['plan-1', 'plan-2', 'plan-3', 'plan-4', 'plan-5']);
    expect(byId.get('plan-1')).toMatchObject({ step: 2, now: '이슈 2/2 · 이슈 1', next: { text: '병합 확인', href: '/agent#s=1' } });
    expect(byId.get('plan-2')).toMatchObject({ step: 1, next: { text: '계획 승인', href: '/plan#p=2' } });
    expect(byId.get('plan-4')).toMatchObject({ now: '일시정지 · 이슈 1/2 · 이슈 1', next: null });
    expect(got.turns.map((t) => t.ask).sort()).toEqual(['계획 승인', '계획 확인', '병합 확인']);
    expect(got.jobs.map((j) => j.id)).toEqual(['plan-3']);
  });

  test('프로젝트: 저장소마다 사람을 기다리는 이슈의 단계를 보이고, 끝난 이슈만 있으면 내지 않는다', () => {
    const later = '2026-12-23T05:00:00.000Z';
    const got = build({
      busyIds: [2],
      sessions: [
        session(1, 'FIXING', { updatedAt: later }),
        session(2, 'REVIEW_WAIT', { waiting: true }),
        session(3, 'MERGE_WAIT', { waiting: true }),
        session(4, 'NEW', { projectPath: 'acme/shop-admin', pending: true, active: false }),
        session(5, 'DONE', { projectPath: 'acme/old', active: false }),
      ],
    });
    const steps = ['분석', '개발', '검증', 'PR', '병합'];
    expect(got.projects).toEqual([
      {
        id: 'repo-acme/shop',
        title: 'acme/shop',
        href: '/agent#s=3',
        at: later,
        steps,
        step: 4,
        now: '#3 이슈 3 외 2건',
        next: { text: '병합 확인', href: '/agent#s=3', mine: true },
        auto: null,
      },
      {
        id: 'repo-acme/shop-admin',
        title: 'acme/shop-admin',
        href: '/agent#s=4',
        at: AT,
        steps,
        step: 0,
        now: '#4 이슈 4',
        next: null,
        auto: null,
      },
    ]);
  });

  test('프로젝트: 작업 공간은 단계 없이, 두 주 넘게 쓰지 않은 것은 뺀다', () => {
    const row = { id: 1, name: '블로그', runningThread: null, waiting: 0 } as WorkspaceRow;
    const talk = { workspaceId: 1, workspace: '블로그', id: 7, turns: 1, title: '글 고치기', state: 'DONE', updatedAt: AT };
    const got = build({
      workspaces: [row, { ...row, id: 2, name: '옛것' }, { ...row, id: 3, name: '빈 것' }, { ...row, id: 4, runningThread: 9, waiting: 1 }],
      talks: [
        talk,
        { ...talk, id: 6, title: '앞 대화' },
        { ...talk, workspaceId: 2, id: 8, updatedAt: '2026-12-01T00:00:00.000Z' },
        { ...talk, workspaceId: 4, id: 9, title: '배포 확인' },
      ],
    });
    expect(got.projects).toMatchObject([
      { title: '블로그', steps: [], step: null, now: '최근 대화: 글 고치기', next: null, href: '/workspace#w=1&t=7' },
      { id: 'workspace-4', now: '배포 확인', next: { text: '실행 확인', mine: true } },
    ]);
  });

  test('작업 공간: 실행 확인을 기다리면 내 차례, 아니면 도는 작업', () => {
    const row = { id: 1, name: '블로그', runningThread: 7, waiting: 1 } as WorkspaceRow;
    const talks = [{ workspaceId: 1, workspace: '블로그', id: 7, turns: 1, title: '글 고치기', state: 'RUNNING', updatedAt: AT }];
    const got = build({
      workspaces: [row, { ...row, id: 2, runningThread: 8, waiting: 0 }, { ...row, id: 3, runningThread: null }],
      talks,
    });
    expect(got.turns).toMatchObject([{ title: '글 고치기', href: '/workspace#w=1&t=7', ask: '실행 확인', place: '블로그' }]);
    expect(got.jobs).toMatchObject([{ title: '블로그', state: 'running' }]);
  });

  test('알림: 화면 주소가 아닌 링크는 첫 화면으로, 한도는 쉬는 중으로', () => {
    const got = build({
      limit: { ...EMPTY.limit, active: true, message: '5시간 한도' },
      inbox: [
        inbox(1, { link: '#maintain', level: 'err' }),
        inbox(2, { link: '/agent#ref=a', level: 'wait' }),
        inbox(3, { title: STARTED_TITLE }),
      ],
    });
    expect(got.health).toEqual({ state: 'limited', message: '5시간 한도' });
    expect(got.notices.map((n) => [n.href, n.level])).toEqual([
      ['/home', 'error'],
      ['/agent#ref=a', 'info'],
    ]);
  });

  test('폰으로 보낼 갈래와 종류: 큰 일의 끝과 오류만 보내고, 재촉과 작은 작업은 보내지 않는다', () => {
    const cases: readonly [string, string, string, string | null, PushKind?][] = [
      ['issue', 'wait', '⏰ a/b#1 설계안 확인을 4시간째 기다리고 있습니다.', null],
      ['issue', 'info', 'PR 올림 a/b#1', null, 'done'],
      ['issue', 'ok', '완료 a/b#1', '이슈 완료', 'done'],
      ['issue', 'err', '실패 a/b#1', '이슈 실패', 'done'],
      ['issue', 'warn', 'Claude 사용량 한도', null],
      ['issue', 'warn', '예상하지 못한 병합 a/b#1', '예상하지 못한 병합', 'note'],
      ['issue', 'warn', '중단 a/b#1 (사용자 요청)', null],
      ['issue', 'wait', '설계안 a/b#1', null],
      ['workspace', 'ok', '블로그 완료', null, 'done'],
      ['workspace', 'err', '블로그 실패', '코드 실패', 'done'],
      ['workspace', 'warn', '블로그 확인 필요', null],
      ['research', 'ok', '리서치 #1 완료', null, 'done'],
      ['research', 'warn', '리서치 #1 중단', null],
      ['research', 'err', "루틴 'a' 접수 실패", '루틴 접수 실패', 'note'],
      ['system', 'err', '오류: 이슈 에이전트 멈춤', null],
      ['system', 'err', '오류: DB', '플랫폼 오류', 'note'],
      ['system', 'warn', '설정 변경', null],
      ['maintain', 'ok', '플랫폼 관리 완료', null],
    ];
    expect(cases.map(([kind, level, title]) => phonePush({ kind, level, title }))).toEqual(
      cases.map(([, , , push, pushKind]) => ({ push, ...(pushKind === undefined ? {} : { pushKind }) })),
    );
  });
});

test('구독 사용률을 알면 낸다. 모르면 칸이 없다', () => {
  expect(build({}).usage).toBeUndefined();
  const fiveHour = { percent: 104, resetsAt: '2026-11-12T05:00:00.123456+00:00', resetsAtText: null };
  const plan = {
    fiveHour,
    sevenDay: { percent: 10, resetsAt: null, resetsAtText: null },
    limits: [],
    fetchedAt: AT,
    source: 'api' as const,
  };
  expect(build({ plan }).usage).toEqual({
    at: AT,
    windows: [
      { id: '5h', percent: 100, resetsAt: '2026-11-12T05:00:00.123Z' },
      { id: '7d', percent: 10, resetsAt: null },
    ],
  });
  expect(build({ plan: { ...plan, sevenDay: null } }).usage?.windows).toHaveLength(1);
});

test('소개서의 포인트 색은 화면의 --accent 와 같고, 글자와 단추로 읽을 수 있다', () => {
  const blocks = readTokenBlocks(readFileSync(join(import.meta.dir, '../../web/src/styles/ui.css'), 'utf8'));
  for (const theme of ['dark', 'light'] as const) {
    const token = (name: string): string => blocks[theme].get(name) ?? '';
    expect(manifest('1.0.0').accent?.[theme]).toBe(token('--accent'));
    expect(contrast(token('--accent'), token('--surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--accent'), token('--accent-ink'))).toBeGreaterThanOrEqual(theme === 'light' ? 4.5 : 3);
  }
});
