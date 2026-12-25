import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { ReceiveOptions, Transfer } from '@forgestead/contract/transfer.ts';

import type { CandidateKind, ProjectWatch, Unreadable, WatchOverview } from '../api/watch.ts';
import type { IssueAgentService } from '../issue/agent-service.ts';
import type { GitHubClient } from '../issue/github-client.ts';
import type { Deployment, GitHubDelivery, WorkflowRun } from '../issue/github-delivery.ts';
import { GitHubError } from '../issue/github-shared.ts';
import type { IssueProjects } from '../issue/projects.ts';
import type { IssueSessionStore } from '../issue/session-store.ts';
import type { Notifications } from '../notify/notifications.ts';
import { abbreviate } from '../research/texts.ts';
import { alertsBody, ciBody, deployBody, updatesBody } from './drafts.ts';
import type { Candidate, CandidateStore } from './store.ts';

export interface WatchServiceDeps {
  readonly store: CandidateStore;
  readonly issues: Pick<IssueAgentService, 'enabled' | 'createIssue'>;
  readonly sessions: Pick<IssueSessionStore, 'findByIssue' | 'recentLight'>;
  readonly github: Pick<GitHubClient, 'jobLogTail'> & {
    readonly delivery: Pick<
      GitHubDelivery,
      'latestRelease' | 'commitsSince' | 'deployments' | 'latestRuns' | 'failedJobs' | 'dependencyAlerts' | 'updatePulls'
    >;
  };
  readonly projects: Pick<IssueProjects, 'projects' | 'devBranch' | 'deployBranch'>;
  readonly notifications: Pick<Notifications, 'add'>;
  readonly now?: () => number;
}

const MINUTE = 60_000;
const CHECK_EVERY_MS = 15 * MINUTE;
/** 병합한 뒤 한 시간은 결과를 자주 본다 */
const AFTER_MERGE_MS = 60 * MINUTE;
const AFTER_MERGE_EVERY_MS = 3 * MINUTE;
/** 이보다 오래된 실패는 후보로 내지 않는다 */
const OLD_MS = 30 * 24 * 60 * MINUTE;
/** 의존성을 올려 병합한 뒤 GitHub 의 알림이 닫히기를 기다리는 시간 */
const ALERT_LAG_MS = 60 * MINUTE;
const LOG_LINES = 60;
const LOG_CHARS = 8000;
const TITLE_MAX = 200;
/** 다른 플랫폼이 보낸 후보의 이름. GitHub 에서 확인하는 문제가 아니라 저절로 사라지지 않는다 */
const SENT = 'sent:';

/** 지금 보이는 문제 하나 */
interface Problem {
  readonly kind: CandidateKind;
  readonly key: string;
  readonly ref: string;
  /** 생긴 시각(밀리초) */
  readonly at: number;
  readonly title: string;
  readonly url: string | null;
  readonly body: () => string | Promise<string>;
}

interface Found {
  readonly watch: ProjectWatch;
  readonly problems: readonly Problem[];
  /** 지금은 알 수 없는 문제의 이름인가. 읽지 못했거나 도는 중이면 후보를 그대로 둔다 */
  readonly unknown: (key: string) => boolean;
}

/**
 * 병합 뒤의 결과(릴리스, 배포, CI)와 의존성을 GitHub 에서 읽어 보여 주고, 고칠 것이 있으면 이슈 후보로 모은다.
 *
 * - 확인은 조회만 한다. GitHub 에 등록하고 이슈 에이전트를 시작하는 것은 사용자가 고른 후보뿐이다.
 * - 문제가 사라지면 후보도 사라진다. 닫은 후보는 같은 문제가 이어지는 동안 다시 내지 않는다.
 * - 고른 이슈를 병합했는데 그 뒤에도 실패하면 후보를 새로 낸다.
 */
export class WatchService {
  readonly #d: WatchServiceDeps;
  readonly #now: () => number;
  /** 저장소마다 마지막 확인. 재시작하면 다시 확인한다 */
  readonly #seen = new Map<string, ProjectWatch>();
  readonly #triedAt = new Map<string, number>();
  #line: Promise<unknown> = Promise.resolve();

  constructor(deps: WatchServiceDeps) {
    this.#d = deps;
    this.#now = deps.now ?? Date.now;
  }

  overview(): WatchOverview {
    const enabled = this.#d.issues.enabled();
    const paths = enabled ? this.#d.projects.projects() : [];
    return {
      enabled,
      projects: paths.map((p) => this.#seen.get(p) ?? empty(p)),
      candidates: this.#d.store.open(paths).map((c) => ({
        id: c.id,
        project: c.projectPath,
        kind: c.kind,
        title: c.title,
        body: c.body,
        url: c.url,
        from: c.kind === 'sent' ? c.ref : null,
        at: c.createdAt.toISOString(),
      })),
    };
  }

  /** 확인할 때가 된 저장소를 확인한다. 1분마다 부른다. */
  tick(): Promise<void> {
    return this.#check(false);
  }

  /** 모든 저장소를 지금 확인한다(화면의 「지금 확인」). */
  checkNow(): Promise<void> {
    if (!this.#d.issues.enabled()) {
      throw new InputError('이슈 에이전트가 꺼져 있습니다.');
    }
    return this.#check(true);
  }

  /** 후보를 GitHub 이슈로 등록하고 이슈 에이전트를 시작한다. */
  pick(id: number): Promise<string> {
    return this.#serial(async () => {
      const c = this.#need(id);
      const r = await this.#d.issues.createIssue(c.projectPath, c.title, c.body, true);
      if (!r.ok) {
        throw new InputError(r.result);
      }
      const issueNumber = Number(r.ref.slice(r.ref.lastIndexOf('#') + 1));
      this.#d.store.update(id, { state: 'PICKED', issueNumber });
      return r.result;
    });
  }

  /** 다른 플랫폼에서 보낼 수 있는 저장소 */
  receiveOptions(): ReceiveOptions {
    if (!this.#d.issues.enabled()) {
      return { places: [], blocked: '개발 플랫폼의 이슈 에이전트가 비활성화되어 있습니다. 설정에서 GitHub를 연결하고 활성화하세요.' };
    }
    const places = this.#d.projects.projects();
    return { places, blocked: places.length > 0 ? null : '개발 플랫폼의 설정에서 대상 프로젝트를 먼저 추가하세요.' };
  }

  /** 다른 플랫폼이 보낸 할 일을 후보로 둔다. GitHub 등록은 사용자가 고를 때 한다. */
  receive({ title, body, place, from }: Transfer): Promise<string> {
    return this.#serial(() => {
      const { places, blocked } = this.receiveOptions();
      if (blocked !== null) {
        throw new InputError(blocked);
      }
      const projectPath = places?.find((p) => p === place);
      if (projectPath === undefined) {
        throw new InputError('대상 프로젝트를 선택하세요.');
      }
      // 보낸 곳은 `ref` 에만 둔다. 저장소가 공개일 수 있어 등록할 본문에 섞지 않는다
      if (this.#d.store.open([projectPath]).some((c) => c.kind === 'sent' && c.title === title && c.body === body)) {
        throw new InputError('이미 보낸 이슈 후보입니다.');
      }
      this.#d.store.insert({ projectPath, kind: 'sent', key: `${SENT}${crypto.randomUUID()}`, ref: from, title, body, url: null });
      return `${projectPath}의 이슈 후보로 보냈습니다.`;
    });
  }

  dismiss(id: number): Promise<void> {
    return this.#serial(() => {
      this.#need(id);
      this.#d.store.update(id, { state: 'DISMISSED' });
    });
  }

  #need(id: number): Candidate {
    const c = this.#d.store.find(id);
    if (c === null || c.state !== 'OPEN' || c.endedAt !== null) {
      throw new InputError('이미 처리했거나 해결된 후보입니다.');
    }
    return c;
  }

  #check(all: boolean): Promise<void> {
    return this.#serial(async () => {
      if (!this.#d.issues.enabled()) {
        return;
      }
      const now = this.#now();
      const merged = new Set(
        this.#d.sessions
          .recentLight(100)
          .filter((s) => s.mergedAt !== null && now - s.mergedAt.getTime() < AFTER_MERGE_MS)
          .map((s) => s.projectPath),
      );
      for (const path of this.#d.projects.projects()) {
        const every = merged.has(path) ? AFTER_MERGE_EVERY_MS : CHECK_EVERY_MS;
        if (!all && now - (this.#triedAt.get(path) ?? -Infinity) < every) {
          continue;
        }
        this.#triedAt.set(path, now);
        try {
          const found = await this.#read(path);
          await this.#reconcile(path, found);
          this.#seen.set(path, found.watch);
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e);
          log.warn(`배포와 점검 확인 실패 ${path}: ${error}`);
          this.#seen.set(path, { ...(this.#seen.get(path) ?? empty(path)), error });
        }
      }
    });
  }

  // ---------------------------------------------------------------- 읽기

  async #read(path: string): Promise<Found> {
    const { delivery } = this.#d.github;
    const unreadable: Unreadable[] = [];
    /** 권한이 없는 것은 비우고 넘어간다. 한도나 연결 실패는 이번 확인을 그만둔다 */
    const optional = async <T>(what: Unreadable, read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'NOT_ACCESSIBLE') {
          unreadable.push(what);
          return null;
        }
        throw e;
      }
    };
    const dev = await this.#d.projects.devBranch(path);
    const deploy = await this.#d.projects.deployBranch(path);
    const release = await delivery.latestRelease(path);
    const unreleased = release === null ? null : await delivery.commitsSince(path, release.tag, dev);
    const branches = [...new Set([dev, deploy])];
    const runs = await optional('actions', async () => {
      const out: { readonly key: string; readonly run: WorkflowRun }[] = [];
      for (const b of branches) {
        out.push(...(await delivery.latestRuns(path, b)).map((run) => ({ key: `ci:${run.workflowId}:${b}`, run })));
      }
      if (release !== null && !branches.includes(release.tag)) {
        // 태그는 릴리스마다 바뀌므로 이름에 넣지 않는다. 다음 릴리스가 성공하면 풀린다
        out.push(...(await delivery.latestRuns(path, release.tag)).map((run) => ({ key: `ci:${run.workflowId}:release`, run })));
      }
      return out;
    });
    const deployments = await optional('deployments', () => delivery.deployments(path));
    const alerts = await optional('alerts', () => delivery.dependencyAlerts(path));
    const updates = await delivery.updatePulls(path);

    const recent = (p: Problem): boolean => this.#now() - p.at < OLD_MS;
    const problems: Problem[] = [
      ...(deployments ?? []).filter((d) => d.state === 'failed').map(deployProblem),
      ...(runs ?? []).filter(({ run }) => run.state === 'failed').map(({ key, run }) => this.#ciProblem(path, key, run)),
    ].filter(recent);
    if (alerts !== null && alerts.length > 0) {
      const names = [...new Set(alerts.map((a) => a.name))].sort();
      problems.push({
        kind: 'dependency',
        key: 'dependency:alerts',
        ref: names.join(' '),
        at: this.#now() - ALERT_LAG_MS,
        title: `보안 알림이 있는 의존성 ${names.length}개 업데이트`,
        url: alerts.length === 1 ? alerts[0]!.url : null,
        body: () => alertsBody(alerts),
      });
    }
    if (updates.length > 0) {
      problems.push({
        kind: 'dependency',
        key: 'dependency:updates',
        ref: updates.map((u) => u.number).join(' '),
        at: this.#now() - ALERT_LAG_MS,
        title: `의존성 업데이트 PR ${updates.length}개 반영`,
        url: updates.length === 1 ? updates[0]!.url : null,
        body: () => updatesBody(updates),
      });
    }

    const running = new Set([
      ...(deployments ?? []).filter((d) => d.state === 'running').map((d) => `deploy:${d.environment}`),
      ...(runs ?? []).filter(({ run }) => run.state === 'running').map(({ key }) => key),
    ]);
    return {
      watch: {
        project: path,
        checkedAt: new Date(this.#now()).toISOString(),
        error: null,
        release: release === null ? null : { ...release, unreleased },
        deployments: (deployments ?? []).map(({ environment, state, url, sha, at }) => ({ environment, state, url, sha, at })),
        ci: (runs ?? []).map(({ run: { name, branch, state, url, at } }) => ({ name, branch, state, url, at })),
        unreadable,
      },
      problems,
      unknown: (key) =>
        key.startsWith(SENT) ||
        running.has(key) ||
        (key.startsWith('ci:') && runs === null) ||
        (key.startsWith('deploy:') && deployments === null) ||
        (key === 'dependency:alerts' && alerts === null),
    };
  }

  #ciProblem(path: string, key: string, run: WorkflowRun): Problem {
    return {
      kind: 'ci',
      key,
      ref: String(run.id),
      at: Date.parse(run.at),
      title: abbreviate(`CI 실패 수정: ${run.name} (${run.branch})`, TITLE_MAX),
      url: run.url,
      body: async () => {
        const jobs = await this.#d.github.delivery.failedJobs(path, run.id);
        const first = jobs[0];
        const tail = first === undefined ? null : await this.#d.github.jobLogTail(path, first.id, LOG_LINES);
        return ciBody(run, jobs, first === undefined || tail === null ? null : { job: first.name, tail: tail.slice(-LOG_CHARS) });
      },
    };
  }

  // ---------------------------------------------------------------- 후보

  async #reconcile(path: string, found: Found): Promise<void> {
    const { store } = this.#d;
    const ended = { endedAt: new Date(this.#now()) };
    const live = new Map(store.live(path).map((c) => [c.key, c]));
    const fresh: Candidate[] = [];
    for (const p of found.problems) {
      const c = live.get(p.key);
      live.delete(p.key);
      if (c !== undefined && !this.#again(c, p)) {
        if (c.state === 'OPEN' && c.ref !== p.ref) {
          store.update(c.id, { ref: p.ref, title: p.title, url: p.url, body: await p.body() });
        }
        continue;
      }
      const body = await p.body();
      if (c !== undefined) {
        store.update(c.id, ended);
      }
      fresh.push(store.insert({ projectPath: path, kind: p.kind, key: p.key, ref: p.ref, title: p.title, url: p.url, body }));
    }
    for (const c of live.values()) {
      if (!found.unknown(c.key)) {
        store.update(c.id, ended);
      }
    }
    if (fresh.length > 0) {
      this.#announce(path, fresh);
    }
  }

  /** 이미 고르거나 닫은 후보인데 다시 내야 하는가 */
  #again(c: Candidate, p: Problem): boolean {
    if (c.state === 'PICKED') {
      const merged = c.issueNumber === null ? null : (this.#d.sessions.findByIssue(c.projectPath, c.issueNumber)?.mergedAt ?? null);
      return merged !== null && p.at > merged.getTime();
    }
    if (c.state === 'DISMISSED' && p.kind === 'dependency') {
      // 닫을 때 없던 패키지나 PR 이 생겼다
      const known = new Set(c.ref.split(' '));
      return p.ref.split(' ').some((x) => !known.has(x));
    }
    return false;
  }

  #announce(path: string, fresh: readonly Candidate[]): void {
    const has = (kind: CandidateKind): boolean => fresh.some((c) => c.kind === kind);
    const head = has('deploy') ? '배포 실패' : has('ci') ? 'CI 실패' : '의존성 업데이트';
    this.#d.notifications.add(
      'watch',
      has('deploy') || has('ci') ? 'err' : 'info',
      `${head}: ${path}`,
      `이슈 후보: ${fresh.map((c) => c.title).join(', ')}`,
      '/home',
    );
  }

  /** 확인과 화면의 요청이 겹쳐 같은 후보를 두 번 등록하지 않게 한 줄로 세운다. */
  #serial<T>(run: () => T | Promise<T>): Promise<T> {
    const next = this.#line.then(run);
    this.#line = next.catch(() => undefined);
    return next;
  }
}

const empty = (project: string): ProjectWatch => ({
  project,
  checkedAt: null,
  error: null,
  release: null,
  deployments: [],
  ci: [],
  unreadable: [],
});

function deployProblem(d: Deployment): Problem {
  return {
    kind: 'deploy',
    key: `deploy:${d.environment}`,
    ref: String(d.id),
    at: Date.parse(d.at),
    title: abbreviate(`배포 실패 수정: ${d.environment}`, TITLE_MAX),
    url: d.url,
    body: () => deployBody(d),
  };
}
