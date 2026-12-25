import type { RunState } from '../api/watch.ts';
import type { GitHubHttp, Json } from './github-http.ts';
import { GitHubError, isRecord, issueNumber, MAX_PER_PAGE, ownerRepo, records, seg, text } from './github-shared.ts';

/** 마지막 릴리스(초안과 사전 릴리스는 빼고) */
export interface Release {
  readonly tag: string;
  readonly url: string;
  readonly at: string | null;
}

export interface Deployment {
  readonly id: number;
  readonly environment: string;
  readonly sha: string;
  readonly state: RunState;
  readonly url: string | null;
  readonly description: string;
  readonly at: string;
}

export interface WorkflowRun {
  readonly id: number;
  readonly workflowId: number;
  readonly name: string;
  readonly branch: string;
  readonly sha: string;
  readonly title: string;
  readonly state: RunState;
  readonly url: string;
  readonly at: string;
}

export interface FailedJob {
  readonly id: number;
  readonly name: string;
  readonly step: string | null;
}

export interface DependencyAlert {
  readonly name: string;
  readonly ecosystem: string;
  readonly severity: string;
  readonly summary: string;
  readonly patched: string;
  readonly url: string;
}

export interface UpdatePull {
  readonly number: number;
  readonly title: string;
  readonly url: string;
}

const RUN_FAILED: ReadonlySet<string> = new Set(['failure', 'timed_out', 'startup_failure']);
const DEPLOY_STATES: Readonly<Record<string, RunState>> = { success: 'ok', failure: 'failed', error: 'failed', inactive: 'off' };
/** PR 마다 생기는 미리보기 환경. 병합 뒤의 배포가 아니다 */
const PREVIEW = /(^|[^a-z])(preview|pr[-_ ]?\d+)/i;
const UPDATE_BOTS: ReadonlySet<string> = new Set(['dependabot[bot]', 'renovate[bot]']);
/** 한 저장소에서 상태를 볼 환경 수 */
const MAX_ENVIRONMENTS = 6;

/** 병합 뒤의 결과 읽기: 릴리스, 배포, 워크플로 실행, 의존성. 모두 조회만 한다. */
export class GitHubDelivery {
  readonly #c: GitHubHttp;

  constructor(c: GitHubHttp) {
    this.#c = c;
  }

  async latestRelease(repo: string): Promise<Release | null> {
    try {
      const b = await this.#get(repo, 'releases/latest');
      const tag = text(b, 'tag_name', '');
      return tag === '' ? null : { tag, url: text(b, 'html_url', ''), at: text(b, 'published_at', '') || null };
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) {
        return null;
      }
      throw e;
    }
  }

  /** `base` 뒤로 `head` 에 쌓인 커밋 수. 알 수 없으면 null */
  async commitsSince(repo: string, base: string, head: string): Promise<number | null> {
    try {
      // 바뀐 파일 목록은 첫 쪽에만 온다. 수만 필요하므로 둘째 쪽을 받는다
      const b = await this.#get(repo, `compare/${seg(base)}...${seg(head)}?per_page=1&page=2`);
      return isRecord(b) && typeof b.ahead_by === 'number' ? b.ahead_by : null;
    } catch {
      return null;
    }
  }

  /** 환경마다 마지막 배포와 그 상태. PR 미리보기는 뺀다. */
  async deployments(repo: string): Promise<Deployment[]> {
    const newest = new Map<string, Json>();
    for (const d of records(await this.#get(repo, `deployments?per_page=${MAX_PER_PAGE}`))) {
      const environment = text(d, 'environment', '');
      if (typeof d.id !== 'number' || d.transient_environment === true || PREVIEW.test(environment)) {
        continue;
      }
      const seen = newest.get(environment);
      if (seen === undefined || d.id > (seen.id as number)) {
        newest.set(environment, d);
      }
    }
    const out: Deployment[] = [];
    for (const [environment, d] of [...newest].slice(0, MAX_ENVIRONMENTS)) {
      const id = d.id as number;
      const statuses = records(await this.#get(repo, `deployments/${issueNumber(id)}/statuses?per_page=${MAX_PER_PAGE}`));
      // 문서가 순서를 정하지 않아 번호가 가장 큰 것을 마지막 상태로 본다
      const last = statuses.reduce<Json | null>((a, b) => (a === null || Number(b.id) > Number(a.id) ? b : a), null);
      out.push({
        id,
        environment,
        sha: text(d, 'sha', ''),
        state: DEPLOY_STATES[text(last, 'state', '')] ?? 'running',
        url: httpsUrl(text(last, 'log_url', '')) ?? httpsUrl(text(last, 'environment_url', '')),
        description: text(last, 'description', ''),
        at: text(last, 'created_at', text(d, 'created_at', '')),
      });
    }
    return out;
  }

  /**
   * 브랜치나 태그에서 워크플로마다 마지막으로 끝난 실행. PR 의 실행과, 취소했거나 건너뛴 실행은 뺀다.
   * 끝난 것이 없고 도는 것만 있으면 그것을 낸다.
   */
  async latestRuns(repo: string, branch: string): Promise<WorkflowRun[]> {
    const body = await this.#get(repo, `actions/runs?branch=${seg(branch)}&per_page=50`);
    const runs = (isRecord(body) ? records(body.workflow_runs) : [])
      .filter((r) => !text(r, 'event', '').startsWith('pull_request'))
      .flatMap((r) => runOf(r, branch))
      .sort((a, b) => b.id - a.id);
    const out = new Map<number, WorkflowRun>();
    for (const r of runs) {
      const kept = out.get(r.workflowId);
      if (kept === undefined || (kept.state === 'running' && r.state !== 'running')) {
        out.set(r.workflowId, r);
      }
    }
    return [...out.values()];
  }

  async failedJobs(repo: string, runId: number): Promise<FailedJob[]> {
    const body = await this.#get(repo, `actions/runs/${issueNumber(runId)}/jobs?per_page=${MAX_PER_PAGE}`);
    return (isRecord(body) ? records(body.jobs) : []).flatMap((j) => {
      if (typeof j.id !== 'number' || !RUN_FAILED.has(text(j, 'conclusion', ''))) {
        return [];
      }
      const step = records(j.steps).find((s) => RUN_FAILED.has(text(s, 'conclusion', '')));
      return [{ id: j.id, name: text(j, 'name', ''), step: step === undefined ? null : text(step, 'name', '') }];
    });
  }

  /** 고친 버전이 나온 열린 보안 알림. 저장소가 알림을 꺼 두었으면 빈 목록 */
  async dependencyAlerts(repo: string): Promise<DependencyAlert[]> {
    let body: unknown;
    try {
      body = await this.#get(repo, `dependabot/alerts?state=open&has=patch&per_page=${MAX_PER_PAGE}`);
    } catch (e) {
      if (e instanceof GitHubError && e.status === 403 && e.message.includes('disabled')) {
        return [];
      }
      throw e;
    }
    return records(body).map((a) => {
      const pkg = isRecord(a.dependency) ? a.dependency.package : null;
      const patched = isRecord(a.security_vulnerability) ? a.security_vulnerability.first_patched_version : null;
      return {
        name: text(pkg, 'name', '?'),
        ecosystem: text(pkg, 'ecosystem', ''),
        severity: text(a.security_advisory, 'severity', ''),
        summary: text(a.security_advisory, 'summary', ''),
        patched: text(patched, 'identifier', ''),
        url: text(a, 'html_url', ''),
      };
    });
  }

  /** Dependabot 과 Renovate 가 연 PR */
  async updatePulls(repo: string): Promise<UpdatePull[]> {
    return records(await this.#get(repo, `pulls?state=open&per_page=${MAX_PER_PAGE}`))
      .filter((p) => UPDATE_BOTS.has(text(p.user, 'login', '')) && typeof p.number === 'number')
      .map((p) => ({ number: p.number as number, title: text(p, 'title', ''), url: text(p, 'html_url', '') }));
  }

  async #get(repo: string, path: string): Promise<unknown> {
    const [o, r] = ownerRepo(repo);
    return (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/${path}`)).body;
  }
}

function runOf(r: Json, branch: string): WorkflowRun[] {
  if (typeof r.id !== 'number' || typeof r.workflow_id !== 'number') {
    return [];
  }
  const conclusion = text(r, 'conclusion', '');
  const state: RunState | null =
    text(r, 'status', '') !== 'completed' ? 'running' : conclusion === 'success' ? 'ok' : RUN_FAILED.has(conclusion) ? 'failed' : null;
  if (state === null) {
    return [];
  }
  return [
    {
      id: r.id,
      workflowId: r.workflow_id,
      name: text(r, 'name', '워크플로'),
      branch,
      sha: text(r, 'head_sha', ''),
      title: text(r, 'display_title', ''),
      state,
      url: text(r, 'html_url', ''),
      at: text(r, 'updated_at', text(r, 'created_at', '')),
    },
  ];
}

/** 배포 도구가 적은 주소는 https 만 링크로 쓴다 */
function httpsUrl(url: string): string | null {
  return url.startsWith('https://') ? url : null;
}
