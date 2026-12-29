import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import { AutoLimit } from '@forgestead/agent-core/auto/limits.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { PlanView } from '../src/api/plan.ts';
import { loadConfig } from '../src/config/config.ts';
import { createHandler, type Handler } from '../src/http/app.ts';
import { planRoutes } from '../src/http/plan-routes.ts';
import { type IssueSession, sessionRef } from '../src/issue/session.ts';
import { IssueSessionStore } from '../src/issue/session-store.ts';
import { parseDraft } from '../src/plan/draft.ts';
import { PlanService } from '../src/plan/service.ts';
import { PlanStore } from '../src/plan/store.ts';
import { result } from './support/issue-harness.ts';
import { type ResearchHarness, researchHarness } from './support/research-harness.ts';

const DRAFT = `# 알림을 묶어 보낸다
## 요약
두 단계로 나눴습니다.
## 이슈
### 1. 알림을 모으는 큐를 더한다
#### 요구 사항
- 5분 동안 모은다
\`\`\`md
## 이슈
### 본문의 예시
\`\`\`
### 2. 화면에 묶음을 보인다
#### 배경
큐의 결과를 쓴다`;

const REPO = 'acme/batch';

interface PlanHarness extends ResearchHarness {
  plans: PlanService;
  sessions: IssueSessionStore;
  /** 등록한 이슈의 제목 */
  created: { title: string; body: string }[];
  started: number[];
  /** PR 번호 → GitHub 의 상태 */
  pulls: Map<number, string>;
  /** 통합 화면이 막는 이유 */
  hold: PaceHold | null;
  /** 다음 이슈 등록을 거부하는 이유 */
  refuse: string | null;
  view(id: number): PlanView;
  /** 첫 이슈를 진행 중인 계획 */
  running(): Promise<number>;
  finish(number: number, patch: Partial<IssueSession>): void;
}

let h: PlanHarness;
afterEach(() => h?.close());

function harness(): PlanHarness {
  const base = researchHarness();
  const sessions = new IssueSessionStore(base.database.db);
  let saved: string | null = null;
  const x = {
    ...base,
    sessions,
    created: [],
    started: [],
    pulls: new Map<number, string>(),
    refuse: null,
    hold: null,
  } as unknown as PlanHarness;
  x.plans = new PlanService({
    store: new PlanStore(base.database.db),
    research: base.service,
    sessions,
    issues: {
      enabled: () => true,
      createIssue: async (project, title, body) => {
        if (x.refuse !== null) {
          return { ok: false, result: x.refuse };
        }
        x.created.push({ title: title!, body: body! });
        const n = 10 + x.created.length;
        sessions.insertIgnore({
          projectPath: project!,
          issueNumber: n,
          issueTitle: title,
          issueUrl: null,
          defaultBranch: 'main',
          state: 'NEW',
        });
        return { ok: true, ref: `${project}#${n}`, url: `https://github.com/${project}/issues/${n}`, result: '' };
      },
      startIssue: async (_project, n) => {
        x.started.push(n);
        x.finish(n, { state: 'NEW', lastError: null });
        return { ok: true, added: false, result: '' };
      },
    },
    github: {
      issue: () => Promise.reject(new Error('부르지 않는다')),
      pullStatus: async (_repo, n) => {
        const state = x.pulls.get(n) ?? 'OPEN';
        return { state, merged: state === 'MERGED' } as never;
      },
    },
    projects: { projects: () => [REPO], devBranch: async () => 'main' },
    notifications: base.notifications,
    pace: { hold: () => x.hold },
    limit: new AutoLimit({
      read: () => saved,
      write: (v) => {
        saved = v;
      },
      startedSince: (at) => new PlanStore(base.database.db).startedSince(at),
      unit: '개',
    }),
    now: () => base.clock.now,
  });
  x.view = (id) => x.plans.view(id)!;
  x.finish = (n, patch) => {
    const s = sessions.findByIssue(REPO, n)!;
    Object.assign(s, patch);
    sessions.update(s);
  };
  x.running = async () => {
    x.agent.script.push(result(DRAFT));
    const id = await x.plans.create(REPO, '알림이 너무 많다');
    await x.settle();
    await x.plans.tick();
    await x.plans.approve(id);
    return id;
  };
  return x;
}

describe('초안 읽기', () => {
  test('제목, 요약, 이슈를 나누고 코드 블록 안의 제목은 본문으로 둔다', () => {
    const d = parseDraft(DRAFT);
    expect([d.title, d.summary]).toEqual(['알림을 묶어 보낸다', '두 단계로 나눴습니다.']);
    expect(d.issues.map((i) => i.title)).toEqual(['알림을 모으는 큐를 더한다', '화면에 묶음을 보인다']);
    expect(d.issues[0]!.body).toContain('### 본문의 예시');
  });

  test('형식이 아니면 이슈가 없다', () => {
    expect(parseDraft('죄송합니다. 할 수 없습니다.').issues).toEqual([]);
  });
});

describe('초안과 승인', () => {
  test('목표를 조사에 맡기고, 끝나면 승인을 기다린다. 승인 전에는 이슈를 등록하지 않는다', async () => {
    h = harness();
    h.agent.script.push(result(DRAFT));
    const id = await h.plans.create('ACME/batch', '알림이 너무 많다\n묶어서 보내고 싶다');
    expect(h.view(id)).toMatchObject({ state: 'DRAFTING', title: '알림이 너무 많다', project: REPO });
    await h.settle();
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'REVIEW', title: '알림을 묶어 보낸다', total: 2, finished: 0, current: null });
    expect(h.created).toEqual([]);
    expect(h.agent.requests[0]!.prompt).toContain('--- 목표 ---\n알림이 너무 많다');
    // 조사 완료 알림 대신 계획의 알림 하나만 남는다
    expect(h.notifications.recent().map((n) => [n.kind, n.level, n.link])).toEqual([['plan', 'wait', `/plan#p=${id}`]]);
  });

  test('의견을 주면 같은 세션에서 다시 나누고, 그것이 실패하면 앞의 초안을 둔다', async () => {
    h = harness();
    h.agent.script.push(result(DRAFT), result('# 하나로\n## 요약\n합쳤다\n## 이슈\n### 1. 한 번에 한다\n본문'), new Error('끊김'));
    const id = await h.plans.create(REPO, '목표');
    await h.settle();
    await h.plans.tick();
    await expect(h.plans.revise(id, ' ')).rejects.toThrow('바꿀 내용을 입력하세요.');
    await h.plans.revise(id, '하나로 합쳐 줘');
    await h.settle();
    await h.plans.tick();
    expect(h.agent.requests[1]).toMatchObject({ resume: true, sessionId: h.agent.requests[0]!.sessionId });
    expect(h.agent.requests[1]!.prompt).toContain('1. 알림을 모으는 큐를 더한다');
    expect(h.view(id).issues.map((i) => i.title)).toEqual(['한 번에 한다']);

    await h.plans.revise(id, '더 나눠 줘');
    await h.settle();
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'REVIEW', total: 1 });
    expect(h.view(id).note).toStartWith('다시 나누지 못했습니다');
  });

  test('이슈가 없는 답이면 실패로 두고, 다시 시도할 수 있다', async () => {
    h = harness();
    h.agent.script.push(result('모르겠습니다'), result(DRAFT));
    const id = await h.plans.create(REPO, '목표');
    await h.settle();
    await h.plans.tick();
    expect(h.view(id).state).toBe('FAILED');
    await h.plans.revise(id, '');
    await h.settle();
    await h.plans.tick();
    expect(h.view(id).state).toBe('REVIEW');
  });

  test('승인 전에만 이슈를 고친다', async () => {
    h = harness();
    h.agent.script.push(result(DRAFT));
    const id = await h.plans.create(REPO, '목표');
    await h.settle();
    await h.plans.tick();
    await expect(h.plans.editIssues(id, [])).rejects.toThrow('이슈는 1~20개여야 합니다.');
    await h.plans.editIssues(id, [{ title: ' 둘째 ', body: 'b' }]);
    await h.plans.approve(id);
    expect(h.created.map((i) => i.title)).toEqual(['둘째']);
    await expect(h.plans.editIssues(id, [{ title: 'x', body: '' }])).rejects.toThrow('승인하기 전에만');
  });

  test('받을 수 없는 목표', async () => {
    h = harness();
    await expect(h.plans.create('other/repo', '목표')).rejects.toThrow('대상 프로젝트를 선택하세요.');
    await expect(h.plans.create(REPO, ' ')).rejects.toThrow('목표를 입력하세요.');
  });
});

describe('순서대로 진행', () => {
  test('통합 화면이 막는 동안에는 다음 이슈를 스스로 시작하지 않고, 사용자가 누른 것은 시작한다', async () => {
    h = harness();
    h.hold = { kind: 'paused', text: '일시정지했습니다.' };
    const id = await h.running();
    expect(h.created).toHaveLength(1);
    h.finish(11, { state: 'DONE', mergedAt: new Date() });
    await h.plans.tick();
    expect(h.created).toHaveLength(1);
    expect(h.view(id)).toMatchObject({ state: 'RUNNING', finished: 1, waiting: '일시정지했습니다.', note: null });
    // 다음 이슈를 맡은 세션은 아직 없고, 끝난 이슈의 세션은 계획의 것으로 남는다
    const first = h.sessions.findByIssue(REPO, 11)!.id;
    expect(h.plans.list().plans[0]).toMatchObject({ currentSession: null, sessionIds: [first] });
    h.hold = null;
    await h.plans.tick();
    expect(h.created).toHaveLength(2);
    expect(h.view(id).waiting).toBeNull();
    const second = h.sessions.findByIssue(REPO, 12)!.id;
    expect(h.plans.list().plans[0]).toMatchObject({ currentSession: { id: second, state: 'NEW' }, sessionIds: [first, second] });
  });

  test('하루 한도를 채우면 다음 이슈를 기다리고, 한도를 올리면 이어 간다', async () => {
    h = harness();
    h.plans.saveLimits({ hours: null, daily: 1 });
    const id = await h.running();
    h.finish(11, { state: 'DONE', mergedAt: new Date() });
    await h.plans.tick();
    expect(h.created).toHaveLength(1);
    expect(h.plans.limits().today).toBe(1);
    expect(h.view(id).waiting).toBe('오늘 한도(1개)를 모두 채웠습니다. 내일 이어 갑니다.');
    h.plans.saveLimits({ hours: null, daily: 2 });
    await h.plans.tick();
    expect(h.created).toHaveLength(2);
    expect(() => h.plans.saveLimits({ daily: 0 })).toThrow();
  });

  test('첫 이슈만 등록하고, 병합된 뒤 다음 이슈를 등록하고, 모두 끝나면 완료한다', async () => {
    h = harness();
    const id = await h.running();
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.body).toEndWith('계획: 알림을 묶어 보낸다 (1/2)');
    h.finish(11, { state: 'FIXING' });
    await h.plans.tick();
    expect(h.created).toHaveLength(1);

    h.finish(11, { state: 'DONE', mergedAt: new Date() });
    await Promise.all([h.plans.tick(), h.plans.tick()]); // 겹쳐 불러도 한 번만 등록한다
    expect(h.created.map((i) => i.title)).toEqual(['알림을 모으는 큐를 더한다', '화면에 묶음을 보인다']);
    expect(h.view(id)).toMatchObject({ state: 'RUNNING', finished: 1, current: '화면에 묶음을 보인다' });

    h.finish(12, { state: 'DONE', mergedAt: new Date() });
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'DONE', finished: 2 });
    expect(h.notifications.recent()[0]).toMatchObject({ kind: 'plan', level: 'ok' });
  });

  test('PR 만 올리고 끝난 이슈는 사람이 병합할 때까지 기다린다. GitHub 은 5분마다 본다', async () => {
    h = harness();
    const id = await h.running();
    h.finish(11, { state: 'DONE', prNumber: 7 });
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'RUNNING', finished: 0 });
    expect(h.view(id).note).toContain('PR 병합을 기다립니다');
    h.pulls.set(7, 'MERGED');
    await h.plans.tick();
    expect(h.created).toHaveLength(1);
    h.clock.now += 5 * 60_000;
    await h.plans.tick();
    expect(h.created).toHaveLength(2);
    expect(h.view(id).note).toBeNull();
  });

  test('실패하면 멈추고, 이어서 진행하면 그 이슈를 다시 시작한다', async () => {
    h = harness();
    const id = await h.running();
    h.finish(11, { state: 'FAILED', lastError: '빌드 실패' });
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'PAUSED', held: false, note: '#11 이슈 실패: 빌드 실패' });
    await h.plans.resume(id);
    expect(h.started).toEqual([11]);
    expect(h.view(id).state).toBe('RUNNING');
  });

  test('PR 이 병합되지 않고 닫히면 멈추고, 건너뛰면 다음 이슈로 간다', async () => {
    h = harness();
    const id = await h.running();
    h.finish(11, { state: 'DONE', prNumber: 7 });
    h.pulls.set(7, 'CLOSED');
    await h.plans.tick();
    expect(h.view(id).note).toContain('병합되지 않고 닫혔습니다');
    await h.plans.skip(id);
    expect(h.view(id).issues.map((i) => i.state)).toEqual(['SKIPPED', 'RUNNING']);
  });

  test('이슈 화면에서 다시 시작하면 멈춘 계획도 이어진다. 사용자가 멈춘 계획은 그대로다', async () => {
    h = harness();
    const id = await h.running();
    h.finish(11, { state: 'ABORTED' });
    await h.plans.tick();
    h.finish(11, { state: 'ANALYZING' });
    await h.plans.tick();
    expect(h.view(id).state).toBe('RUNNING');

    await h.plans.pause(id);
    await expect(h.plans.skip(id)).rejects.toThrow('진행 중인 이슈입니다');
    await h.plans.tick();
    expect(h.view(id)).toMatchObject({ state: 'PAUSED', held: true });
    h.finish(11, { state: 'DONE', mergedAt: new Date() });
    await h.plans.tick();
    expect(h.created).toHaveLength(1);
    await h.plans.resume(id);
    expect(h.created).toHaveLength(2);
  });

  test('등록을 거부당하면 이유를 남기고 멈추고, 이어서 진행하면 다시 등록한다', async () => {
    h = harness();
    h.refuse = '이슈 등록 실패: 403';
    const id = await h.running();
    expect(h.view(id)).toMatchObject({ state: 'PAUSED', note: '이슈 등록 실패: 403' });
    h.refuse = null;
    await h.plans.resume(id);
    expect(h.created).toHaveLength(1);
    expect(h.started).toEqual([]);
  });

  test('닫으면 더 등록하지 않고, 진행 중인 세션은 두고, 초안이 돌고 있으면 중단한다', async () => {
    h = harness();
    const id = await h.running();
    await h.plans.close(id);
    h.finish(11, { state: 'DONE', mergedAt: new Date() });
    await h.plans.tick();
    expect(h.view(id).state).toBe('CLOSED');
    expect(h.created).toHaveLength(1);
    expect(sessionRef(h.sessions.findByIssue(REPO, 11)!)).toBe('acme/batch#11');
    await expect(h.plans.close(id)).rejects.toThrow('이미 끝난 계획입니다.');
  });
});

describe('API', () => {
  test('만들기, 조회, 고치기, 거부', async () => {
    h = harness();
    const handler: Handler = createHandler(loadConfig({}, new Map(), h.attachRoot), { routes: [planRoutes(h.plans)] });
    const call = async (path: string, init?: RequestInit) => handler(new Request(`http://127.0.0.1:8777${path}`, init));
    const post = (path: string, body: Record<string, string> = {}) => call(path, { method: 'POST', body: new URLSearchParams(body) });
    h.agent.script.push(result(DRAFT));
    const made = (await (await post('/api/plans', { project: REPO, goal: '목표' })).json()) as { ok: boolean; id: number };
    expect(made.ok).toBe(true);
    await h.settle();
    await h.plans.tick();
    const list = (await (await call('/api/plans')).json()) as { enabled: boolean; projects: string[]; plans: unknown[] };
    expect([list.enabled, list.projects, list.plans.length]).toEqual([true, [REPO], 1]);
    const saved = await call(`/api/plans/${made.id}/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issues: [{ title: '하나', body: '' }] }),
    });
    expect(await saved.json()).toEqual({ ok: true, result: '이슈 목록을 저장했습니다.' });
    expect(await (await post(`/api/plans/${made.id}/resume`)).json()).toEqual({ ok: false, result: '일시정지한 계획이 아닙니다.' });
    expect(await (await post(`/api/plans/${made.id}/approve`)).json()).toMatchObject({ ok: true });
    expect(await (await call(`/api/plans/${made.id}`)).json()).toMatchObject({ state: 'RUNNING', issues: [{ title: '하나', number: 11 }] });
    expect((await call('/api/plans/99')).status).toBe(404);
  });
});
