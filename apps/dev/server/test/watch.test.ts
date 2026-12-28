import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { githubConfig } from '../src/config/github.ts';
import { openMemoryDatabase } from '../src/db/open.ts';
import { GitHubClient } from '../src/issue/github-client.ts';
import type { DependencyAlert, Deployment, UpdatePull, WorkflowRun } from '../src/issue/github-delivery.ts';
import { GitHubError } from '../src/issue/github-shared.ts';
import { IssueSessionStore } from '../src/issue/session-store.ts';
import { Notifications } from '../src/notify/notifications.ts';
import { WatchService } from '../src/watch/service.ts';
import { CandidateStore } from '../src/watch/store.ts';
import { FakeGitHubServer, json } from './support/fake-github.ts';

const REPO = 'acme/shop';
const MINUTE = 60_000;

describe('GitHub 읽기', () => {
  let server: FakeGitHubServer;
  beforeEach(() => {
    server = new FakeGitHubServer();
  });
  afterEach(() => server.close());
  const delivery = () => new GitHubClient(githubConfig('test-token', server.url, true)).delivery;
  const at = (path: string, body: unknown, status = 200) => server.on(`GET /repos/acme/shop/${path}`, json(status, JSON.stringify(body)));

  test('배포: 환경마다 마지막 배포의 마지막 상태를 읽고 미리보기는 뺀다', async () => {
    at('deployments', [
      { id: 3, environment: 'production', sha: 'c3', created_at: 't3' },
      { id: 4, environment: 'Preview', sha: 'c4' },
      { id: 5, environment: 'review-app', transient_environment: true },
      { id: 2, environment: 'production', sha: 'c2' },
      { id: 1, environment: 'staging', sha: 'c1', created_at: 't1' },
    ]);
    at('deployments/3/statuses', [
      { id: 10, state: 'in_progress' },
      { id: 12, state: 'failure', log_url: 'https://ci.example/12', description: '시간 초과', created_at: 't12' },
    ]);
    at('deployments/1/statuses', []);
    expect(await delivery().deployments(REPO)).toEqual([
      { id: 3, environment: 'production', sha: 'c3', state: 'failed', url: 'https://ci.example/12', description: '시간 초과', at: 't12' },
      { id: 1, environment: 'staging', sha: 'c1', state: 'running', url: null, description: '', at: 't1' },
    ]);
  });

  test('실행: 워크플로마다 마지막으로 끝난 것을 고르고 PR 과 취소한 실행은 뺀다', async () => {
    const run = (id: number, workflow_id: number, status: string, conclusion: string | null, event = 'push') => ({
      id,
      workflow_id,
      name: `w${workflow_id}`,
      status,
      conclusion,
      event,
    });
    at('actions/runs', {
      workflow_runs: [
        run(9, 1, 'in_progress', null),
        run(8, 1, 'completed', 'cancelled'),
        run(7, 1, 'completed', 'failure'),
        run(6, 1, 'completed', 'success'),
        run(5, 2, 'completed', 'failure', 'pull_request'),
        run(4, 2, 'completed', 'success'),
        run(3, 3, 'queued', null),
      ],
    });
    const got = await delivery().latestRuns(REPO, 'main');
    expect(got.map((r) => [r.id, r.state])).toEqual([
      [7, 'failed'],
      [4, 'ok'],
      [3, 'running'],
    ]);
    expect(server.last.pathAndQuery).toContain('branch=main');
  });

  test('실패한 작업과 단계를 고른다', async () => {
    at('actions/runs/7/jobs', {
      jobs: [
        { id: 1, name: 'lint', conclusion: 'success' },
        {
          id: 2,
          name: 'test',
          conclusion: 'failure',
          steps: [
            { name: 'checkout', conclusion: 'success' },
            { name: 'bun test', conclusion: 'failure' },
          ],
        },
      ],
    });
    expect(await delivery().failedJobs(REPO, 7)).toEqual([{ id: 2, name: 'test', step: 'bun test' }]);
  });

  test('릴리스가 없으면 null, 보안 알림이 꺼져 있으면 빈 목록, 권한이 없으면 오류', async () => {
    expect(await delivery().latestRelease(REPO)).toBeNull();
    at('dependabot/alerts', { message: 'Dependabot alerts are disabled for this repository.' }, 403);
    expect(await delivery().dependencyAlerts(REPO)).toEqual([]);
    at('dependabot/alerts', { message: 'Resource not accessible by personal access token' }, 403);
    await expect(delivery().dependencyAlerts(REPO)).rejects.toBeInstanceOf(GitHubError);
  });

  test('업데이트 봇의 PR 만 고른다', async () => {
    at('pulls', [
      { number: 1, title: '기능', user: { login: 'kim' } },
      { number: 2, title: 'bump hono', html_url: 'u2', user: { login: 'dependabot[bot]' } },
    ]);
    expect(await delivery().updatePulls(REPO)).toEqual([{ number: 2, title: 'bump hono', url: 'u2' }]);
  });
});

describe('이슈 후보', () => {
  let database: ReturnType<typeof openMemoryDatabase>;
  let sessions: IssueSessionStore;
  let notifications: Notifications;
  let service: WatchService;
  let now: number;
  let runs: WorkflowRun[];
  let deployments: Deployment[] | GitHubError;
  let alerts: DependencyAlert[];
  let updates: UpdatePull[];
  let created: { title: string; body: string; start: boolean }[];
  let refuse: string | null;
  let reads: number;

  const run = (id: number, state: WorkflowRun['state'], patch: Partial<WorkflowRun> = {}): WorkflowRun => ({
    id,
    workflowId: 1,
    name: 'ci',
    branch: 'main',
    sha: 'abcdef1234',
    title: '주문 검색',
    state,
    url: `https://github.com/acme/shop/actions/runs/${id}`,
    at: new Date(now).toISOString(),
    ...patch,
  });
  const deployment = (id: number, state: Deployment['state']): Deployment => ({
    id,
    environment: 'production',
    sha: 'abcdef1234',
    state,
    url: null,
    description: '',
    at: new Date(now).toISOString(),
  });
  const alert = (name: string, severity = 'high'): DependencyAlert => ({
    name,
    ecosystem: 'npm',
    severity,
    summary: '취약점',
    patched: '2.0.0',
    url: 'https://github.com/a',
  });
  const candidates = () => service.overview().candidates.map((c) => c.title);
  const check = async (minutes = 15) => {
    now += minutes * MINUTE;
    await service.tick();
  };

  beforeEach(() => {
    database = openMemoryDatabase();
    now = Date.parse('2026-12-25T00:00:00Z');
    sessions = new IssueSessionStore(database.db, () => now);
    notifications = new Notifications(database.db, () => now);
    runs = [];
    deployments = [];
    alerts = [];
    updates = [];
    created = [];
    refuse = null;
    reads = 0;
    service = new WatchService({
      store: new CandidateStore(database.db, () => now),
      sessions,
      notifications,
      issues: {
        enabled: () => true,
        createIssue: async (project, title, body, start) => {
          if (refuse !== null) {
            return { ok: false, result: refuse };
          }
          created.push({ title: title!, body: body!, start });
          const n = 40 + created.length;
          sessions.insertIgnore({
            projectPath: project!,
            issueNumber: n,
            issueTitle: title,
            issueUrl: null,
            defaultBranch: 'main',
            state: 'NEW',
          });
          return { ok: true, ref: `${project}#${n}`, url: '', result: '이슈를 등록했습니다.' };
        },
      },
      projects: { projects: () => [REPO], devBranch: async () => 'main', deployBranch: async () => 'main' },
      github: {
        jobLogTail: async () => '```\nexpected 1',
        delivery: {
          latestRelease: async () => {
            reads++;
            return { tag: 'v1.0.0', url: 'https://github.com/r', at: null };
          },
          commitsSince: async () => 4,
          deployments: async () => {
            if (deployments instanceof GitHubError) {
              throw deployments;
            }
            return deployments;
          },
          latestRuns: async (_repo, branch) => runs.filter((r) => r.branch === branch),
          failedJobs: async () => [{ id: 1, name: 'test', step: 'bun test' }],
          dependencyAlerts: async () => alerts,
          updatePulls: async () => updates,
        },
      },
      now: () => now,
    });
  });
  afterEach(() => database.close());

  const merge = (number: number) => {
    const s = sessions.findByIssue(REPO, number)!;
    Object.assign(s, { state: 'DONE', mergedAt: new Date(now) });
    sessions.update(s);
  };

  test('실패한 CI 를 후보로 내고, 고르기 전에는 등록하지 않는다', async () => {
    runs = [run(7, 'failed')];
    await check();
    expect(candidates()).toEqual(['CI 실패 수정: ci (main)']);
    expect(created).toEqual([]);
    expect(notifications.recent().map((n) => [n.kind, n.title])).toEqual([['watch', `CI 실패: ${REPO}`]]);
    const { body, id } = service.overview().candidates[0]!;
    expect(body).toContain('- 실패한 작업: test / bun test');
    // 로그 안의 울타리보다 긴 울타리로 감싼다
    expect(body).toContain('````text\n```\nexpected 1\n````');
    await service.pick(id);
    expect(created).toEqual([{ title: 'CI 실패 수정: ci (main)', body, start: true }]);
    expect(candidates()).toEqual([]);
    await expect(service.pick(id)).rejects.toThrow('이미 처리했거나');
  });

  test('다른 플랫폼이 보낸 일은 고를 때까지 남고, 보낸 곳은 등록할 본문에 넣지 않는다', async () => {
    const sent = { kind: 'issue', title: '캐시 정책 적용', body: 'LRU 로 바꾼다', place: REPO, from: '연구 「캐시」' } as const;
    expect(service.receiveOptions()).toEqual({ places: [REPO], blocked: null });
    await service.receive(sent);
    await expect(service.receive(sent)).rejects.toThrow('이미 보낸');
    await expect(service.receive({ ...sent, place: 'acme/other' })).rejects.toThrow('대상 프로젝트');
    await check();
    const [c] = service.overview().candidates;
    expect(c).toMatchObject({ kind: 'sent', title: sent.title, from: sent.from });
    expect(created).toEqual([]);
    await service.pick(c!.id);
    expect(created).toEqual([{ title: sent.title, body: sent.body, start: true }]);
    await service.receive(sent);
    expect(candidates()).toEqual([sent.title]);
  });

  test('실패가 이어지면 후보 하나를 새 실행으로 고치고, 성공하면 없앤다', async () => {
    runs = [run(7, 'failed')];
    await check();
    runs = [run(8, 'failed')];
    await check();
    expect(service.overview().candidates.map((c) => c.url)).toEqual(['https://github.com/acme/shop/actions/runs/8']);
    expect(notifications.recent()).toHaveLength(1);
    runs = [run(9, 'ok')];
    await check();
    expect(candidates()).toEqual([]);
  });

  test('닫은 후보는 성공한 뒤 다시 실패해야 나온다', async () => {
    runs = [run(7, 'failed')];
    await check();
    await service.dismiss(service.overview().candidates[0]!.id);
    runs = [run(8, 'failed')];
    await check();
    expect(candidates()).toEqual([]);
    runs = [run(9, 'ok')];
    await check();
    runs = [run(10, 'failed')];
    await check();
    expect(candidates()).toHaveLength(1);
  });

  test('고른 이슈를 병합한 뒤에도 배포가 실패하면 다시 낸다', async () => {
    deployments = [deployment(1, 'failed')];
    await check();
    await service.pick(service.overview().candidates[0]!.id);
    await check();
    expect(candidates()).toEqual([]);
    merge(41);
    await check(3);
    expect(candidates()).toEqual([]);
    deployments = [deployment(2, 'running')];
    await check(3);
    expect(candidates()).toEqual([]);
    deployments = [deployment(2, 'failed')];
    await check(3);
    expect(candidates()).toEqual(['배포 실패 수정: production']);
  });

  test('배포가 도는 중이거나 읽지 못하면 후보를 그대로 두고, 읽지 못한 것을 알린다', async () => {
    deployments = [deployment(1, 'failed')];
    await check();
    deployments = [deployment(2, 'running')];
    await check();
    expect(candidates()).toHaveLength(1);
    deployments = new GitHubError('NOT_ACCESSIBLE', 403, '권한 없음');
    await check();
    expect(candidates()).toHaveLength(1);
    expect(service.overview().projects[0]).toMatchObject({ unreadable: ['deployments'], error: null });
  });

  test('한도나 연결 실패면 앞의 값을 두고 이유를 보인다', async () => {
    deployments = [deployment(1, 'ok')];
    await check();
    deployments = new GitHubError('NETWORK', -1, '연결 실패');
    await check();
    expect(service.overview().projects[0]).toMatchObject({
      error: '연결 실패',
      deployments: [{ state: 'ok' }],
      release: { unreleased: 4 },
    });
  });

  test('의존성은 하나로 묶고, 닫은 뒤에는 새 패키지가 생겨야 다시 낸다', async () => {
    alerts = [alert('hono', 'low'), alert('vite', 'critical')];
    updates = [{ number: 3, title: 'bump hono', url: 'u' }];
    await check();
    expect(candidates().sort()).toEqual(['보안 알림이 있는 의존성 2개 업데이트', '의존성 업데이트 PR 1개 반영']);
    const c = service.overview().candidates.find((x) => x.title.startsWith('보안'))!;
    expect(c.body.indexOf('vite')).toBeLessThan(c.body.indexOf('hono'));
    await service.dismiss(c.id);
    updates = [];
    alerts = [alert('hono')];
    await check();
    expect(candidates()).toEqual([]);
    alerts = [alert('hono'), alert('react')];
    await check();
    expect(candidates()).toEqual(['보안 알림이 있는 의존성 2개 업데이트']);
  });

  test('오래된 실패는 후보로 내지 않는다', async () => {
    runs = [run(7, 'failed', { at: '2026-10-01T00:00:00Z' })];
    await check();
    expect(candidates()).toEqual([]);
  });

  test('15분마다, 병합한 뒤에는 3분마다 확인하고, 요청하면 바로 확인한다', async () => {
    await check();
    await check(3);
    expect(reads).toBe(1);
    await service.checkNow();
    expect(reads).toBe(2);
    deployments = [deployment(1, 'failed')];
    await service.checkNow();
    await service.pick(service.overview().candidates[0]!.id);
    merge(41);
    await check(3);
    expect(reads).toBe(4);
  });

  test('등록이 거부되면 후보가 남는다', async () => {
    runs = [run(7, 'failed')];
    await check();
    refuse = '이슈 등록 실패';
    await expect(service.pick(service.overview().candidates[0]!.id)).rejects.toThrow('이슈 등록 실패');
    await Bun.sleep(0);
    expect(candidates()).toHaveLength(1);
  });
});
