import type { CiCheckView, CiDetail } from '../api/agent.ts';

/**
 * CI 판정의 순수 부분(설계서 §2): GraphQL `statusCheckRollup` 응답 읽기·쪽 합치기, rollup 판정, 워크플로 YAML 이
 * 이 PR 에서 도는지 맞추기, GHES GraphQL 주소, 로그 끝 자르기, 화면·프롬프트용 글.
 * 바깥 호출(GitHub API·git)은 `github-client.ts`·`git-runner.ts` 가 하고, 상태 전이는 `agent-context.ts` 가 한다.
 */

/** CheckRun·StatusContext 를 한 모양으로 읽은 체크 한 줄. */
export interface RollupCheck {
  /** CheckRun · StatusContext */
  readonly kind: 'run' | 'status';
  readonly name: string;
  /** CheckRun 만: QUEUED · IN_PROGRESS · COMPLETED … */
  readonly status: string | null;
  /** CheckRun: SUCCESS …, StatusContext: SUCCESS · PENDING · EXPECTED · FAILURE · ERROR */
  readonly conclusion: string | null;
  /** GraphQL isRequired */
  readonly required: boolean;
  /** detailsUrl · targetUrl */
  readonly url: string | null;
  /** CheckRun databaseId(Actions 면 작업 id) */
  readonly runId: number | null;
  /** CheckRun 만: 이 체크의 워크플로 실행이 아직 끝나지 않았다(뒤 작업의 체크가 더 생길 수 있다). 없으면 false 로 본다. */
  readonly suiteRunning?: boolean;
}

/** PR 상태와 마지막 커밋의 체크. */
export interface PullStatus {
  /** OPEN · CLOSED · MERGED */
  readonly state: string;
  readonly merged: boolean;
  readonly headRefOid: string;
  /** PR 의 기준 브랜치 이름(`baseRefName`, 3.7.0 — 자동 병합 관문이 세션의 기준 브랜치와 견준다). 읽지 못하면 null */
  readonly baseRef: string | null;
  readonly mergeStateStatus: string | null;
  readonly mergeCommitSha: string | null;
  /**
   * GitHub 이 병합을 끝낸 시각(`mergedAt`, 3.7.0). 응답을 받지 못한 자동 병합의 시도 기록이 남은 head 가 병합돼 있을 때, 그 시도의
   * 병합인지 그 뒤 사람이 GitHub 에서 한 병합인지 가른다(`#mergeKindOf`). 읽지 못하면 null — 빠지면(옛 시험 자료) 모름으로 본다.
   */
  readonly mergedAt?: Date | null;
  readonly checks: readonly RollupCheck[];
  /** 500개를 넘겨 다 읽지 못함 */
  readonly truncated: boolean;
  /** PR 은 읽었지만 응답에 오류가 섞여 체크를 믿을 수 없다(GraphQL 부분 오류 — 권한 부족 등). 그 오류 글(토큰 없음). 없으면 null 로 본다. */
  readonly checksError?: string | null;
}

/** GraphQL 한 쪽. `next` 는 다음 쪽 커서(없으면 null). */
export interface PullStatusPage {
  readonly status: PullStatus;
  readonly next: string | null;
}

export type CiVerdict =
  | { readonly kind: 'none' }
  | { readonly kind: 'pending'; readonly waiting: readonly string[] }
  | { readonly kind: 'success' }
  | { readonly kind: 'failure'; readonly failed: readonly RollupCheck[] };

/** GraphQL 한 번으로 PR 상태와 마지막 커밋의 체크를 읽는다(§2-2). contexts 는 100개씩 쪽을 넘긴다. */
export const PULL_STATUS_QUERY =
  'query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){' +
  'state merged mergedAt headRefOid baseRefName mergeStateStatus mergeCommit{oid} commits(last:1){nodes{commit{oid statusCheckRollup{state ' +
  'contexts(first:100,after:$cursor){pageInfo{hasNextPage endCursor} nodes{__typename ' +
  '... on CheckRun{name status conclusion isRequired(pullRequestNumber:$number) detailsUrl databaseId checkSuite{status workflowRun{id}}} ' +
  '... on StatusContext{context state isRequired(pullRequestNumber:$number) targetUrl}}}}}}}}}}';

/** contexts 를 읽는 쪽 수 상한(100개씩 — 정한 것 (q)). */
export const MAX_CONTEXT_PAGES = 5;

/** CI 가 있는데 체크가 하나도 안 생기면 이만큼 뒤 사람에게(§2-2). */
export const NO_RUN_MS = 10 * 60_000;

/** CI 가 없을 때 푸시 뒤 기다리는 시간(그사이 생긴 체크는 기다린다). */
export const NO_CI_GRACE_MS = 2 * 60_000;

export const LOG_TAIL_LINES = 200;

/** 로그를 받아 올 실패 체크 수(정한 것 (p)). */
export const MAX_FAILURE_LOGS = 3;

/** 이 파일이 있으면 「CI 있음」(§2-1 의 3). */
export const OTHER_CI_FILES: readonly string[] = ['Jenkinsfile', '.circleci/config.yml', '.travis.yml', 'azure-pipelines.yml'];

/** `checksError` 에 싣는 GraphQL 오류 글의 길이 상한. */
const MAX_ERROR_CHARS = 200;

const PASS_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

const PENDING_CONTEXT = new Set(['PENDING', 'EXPECTED']);

/**
 * GraphQL 응답 한 쪽을 읽는다. HTTP 200 이어도 PR 자체(`state`·`headRefOid`)를 읽지 못하면 던진다 — `errors` 가 있으면 그 글로.
 * PR 은 읽혔는데 `errors` 가 섞여 있으면(GraphQL 부분 오류 — 한 필드만 권한이 없어도 `data` 와 `errors` 가 함께 온다) 던지지 않고
 * 읽힌 것과 `checksError`(첫 오류 글)를 돌려준다: 병합·닫힘·head 변화는 그대로 보고, 체크 판정만 믿지 않게.
 * 마지막 커밋이 PR head 가 아니면(옛 커밋의 결과) 체크를 버린다(§2-2).
 */
export function parsePullStatusPage(body: unknown): PullStatusPage {
  if (!isRecord(body)) {
    throw new Error('GraphQL 응답 모양이 다릅니다');
  }
  let checksError: string | null = null;
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    const first: unknown = body.errors[0];
    const message = isRecord(first) && typeof first.message === 'string' ? first.message.trim() : '';
    checksError = (message === '' ? '알 수 없는 오류' : message).slice(0, MAX_ERROR_CHARS);
  }
  const data = isRecord(body.data) ? body.data : null;
  const repo = data !== null && isRecord(data.repository) ? data.repository : null;
  const pr = repo !== null && isRecord(repo.pullRequest) ? repo.pullRequest : null;
  if (pr === null || typeof pr.headRefOid !== 'string' || typeof pr.state !== 'string') {
    if (checksError !== null) {
      throw new Error(`GraphQL 오류: ${checksError}`);
    }
    throw new Error(pr === null ? 'PR 을 찾지 못했습니다' : 'GraphQL 응답 모양이 다릅니다');
  }
  const headRefOid = pr.headRefOid;
  const mergeCommit = isRecord(pr.mergeCommit) && typeof pr.mergeCommit.oid === 'string' ? pr.mergeCommit.oid : null;
  const commits = isRecord(pr.commits) && Array.isArray(pr.commits.nodes) ? pr.commits.nodes : [];
  const last: unknown = commits[commits.length - 1];
  const commit = isRecord(last) && isRecord(last.commit) ? last.commit : null;

  let checks: RollupCheck[] = [];
  let next: string | null = null;
  if (commit !== null && commit.oid === headRefOid && isRecord(commit.statusCheckRollup)) {
    const contexts = isRecord(commit.statusCheckRollup.contexts) ? commit.statusCheckRollup.contexts : null;
    const nodes = contexts !== null && Array.isArray(contexts.nodes) ? contexts.nodes : [];
    checks = nodes.map(readNode).filter((c): c is RollupCheck => c !== null);
    const info = contexts !== null && isRecord(contexts.pageInfo) ? contexts.pageInfo : null;
    next = info !== null && info.hasNextPage === true && typeof info.endCursor === 'string' ? info.endCursor : null;
  }
  return {
    status: {
      state: pr.state,
      merged: pr.merged === true,
      headRefOid,
      baseRef: typeof pr.baseRefName === 'string' && pr.baseRefName !== '' ? pr.baseRefName : null,
      mergeStateStatus: typeof pr.mergeStateStatus === 'string' ? pr.mergeStateStatus : null,
      mergeCommitSha: mergeCommit,
      mergedAt: dateOrNull(pr.mergedAt),
      checks,
      truncated: false,
      checksError,
    },
    next,
  };
}

function readNode(n: unknown): RollupCheck | null {
  if (!isRecord(n)) {
    return null;
  }
  if (n.__typename === 'CheckRun') {
    const url = str(n.detailsUrl);
    // 워크플로 실행이 딸린 suite 만 본다 — 실행이 없는 앱의 suite 는 QUEUED 로 영영 남기도 한다. suite 를 못 읽었으면 「끝남」으로 본다
    const suite = isRecord(n.checkSuite) ? n.checkSuite : null;
    return {
      kind: 'run',
      name: str(n.name) ?? '',
      status: str(n.status),
      conclusion: str(n.conclusion),
      required: n.isRequired === true,
      url,
      runId: jobIdOf(url) ?? safeId(n.databaseId),
      suiteRunning: suite !== null && isRecord(suite.workflowRun) && suite.status !== 'COMPLETED',
    };
  }
  if (n.__typename === 'StatusContext') {
    return {
      kind: 'status',
      name: str(n.context) ?? '',
      status: null,
      conclusion: str(n.state),
      required: n.isRequired === true,
      url: str(n.targetUrl),
      runId: null,
    };
  }
  return null;
}

/**
 * Actions 작업 id 를 체크의 주소(`…/actions/runs/<실행>/job/<작업>`)에서 읽는다. GraphQL 의 `databaseId` 는 32비트 Int 인데
 * 작업 id 는 그 범위를 넘으므로 주소를 먼저 보고 `databaseId` 는 그다음이다. Actions 주소가 아니면 null.
 */
export function jobIdOf(url: string | null): number | null {
  const m = url === null ? null : /\/actions\/runs\/\d+\/job\/(\d+)(?:[/?#]|$)/.exec(url);
  return m === null ? null : safeId(Number(m[1]));
}

function safeId(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** 실패한 체크가 모두 취소(CANCELLED)·낡음(STALE)인가 — 고칠 것이 없으므로 수정 회차를 쓰지 않고 사람에게 넘긴다. */
export function cancelledOnly(failed: readonly RollupCheck[]): boolean {
  return failed.length > 0 && failed.every((c) => c.kind === 'run' && (c.conclusion === 'CANCELLED' || c.conclusion === 'STALE'));
}

/** 쪽을 합친다: 첫 쪽의 PR 상태에 뒤 쪽의 체크를 잇는다. 어느 쪽에든 체크 오류가 있으면 남긴다(앞쪽 것 먼저). */
export function mergePages(first: PullStatus, more: readonly PullStatus[], truncated: boolean): PullStatus {
  const checksError = [first, ...more].map((p) => p.checksError ?? null).find((e) => e !== null) ?? null;
  return { ...first, checks: [...first.checks, ...more.flatMap((m) => m.checks)], truncated, checksError };
}

/** 체크 하나의 결과: 통과 · 진행 중 · 실패. */
export function checkOutcome(c: RollupCheck): 'pass' | 'pending' | 'fail' {
  if (c.kind === 'run') {
    if (c.status !== 'COMPLETED') {
      return 'pending';
    }
    return PASS_CONCLUSIONS.has(c.conclusion ?? '') ? 'pass' : 'fail';
  }
  if (c.conclusion === 'SUCCESS') {
    return 'pass';
  }
  return PENDING_CONTEXT.has(c.conclusion ?? '') ? 'pending' : 'fail';
}

/**
 * rollup 판정(§2-2): 필수 체크(보호 규칙의 이름 + GraphQL isRequired)가 있으면 그것만, 없으면 생긴 체크 전부를 본다.
 * 하나라도 실패면 실패, 아직 안 생긴 필수·진행 중이 있으면 진행 중, 다 읽지 못했으면(500개 넘음) 통과로 치지 않는다.
 * 통과한 체크라도 그 워크플로 실행이 끝나지 않았으면(`suiteRunning`) 진행 중이다 — Actions 는 작업이 시작될 때 체크를 만들어서,
 * `needs:` 로 이어진 뒤 작업의 체크가 아직 없는 틈에는 「있는 체크가 모두 통과」로 보인다.
 */
export function rollupVerdict(checks: readonly RollupCheck[], requiredNames: readonly string[], truncated: boolean): CiVerdict {
  const required = [...new Set([...requiredNames, ...checks.filter((c) => c.required).map((c) => c.name)])];
  if (checks.length === 0 && required.length === 0) {
    return truncated ? { kind: 'pending', waiting: [] } : { kind: 'none' };
  }
  const failed: RollupCheck[] = [];
  const waiting: string[] = [];
  // 기다릴 것: 필수가 있으면 그것들, 없으면 생긴 체크 전부(§2-2). 같은 이름이 여럿(다시 돌림)이면 진행 중 > 실패 > 통과 순으로 본다
  const names = required.length > 0 ? required : [...new Set(checks.map((c) => c.name))];
  for (const name of names) {
    const same = checks.filter((c) => c.name === name);
    if (same.length === 0) {
      waiting.push(name); // 아직 생기지 않은 필수 체크
      continue;
    }
    const outcomes = same.map(checkOutcome);
    if (outcomes.includes('pending')) {
      waiting.push(name);
    } else if (outcomes.includes('fail')) {
      failed.push(same.find((c) => checkOutcome(c) === 'fail')!);
    } else if (same.some((c) => c.suiteRunning === true)) {
      waiting.push(`${name} (워크플로 진행 중)`);
    }
  }
  // 하나라도 실패면 나머지를 기다리지 않는다 — 다음 푸시가 체크를 처음부터 다시 돌린다
  if (failed.length > 0) {
    return { kind: 'failure', failed };
  }
  if (waiting.length > 0 || truncated) {
    return { kind: 'pending', waiting };
  }
  return { kind: 'success' };
}

/** REST 주소 → GraphQL 주소. GHES 는 `…/api/v3` → `…/api/graphql`. */
export function graphqlUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, '');
  return base.endsWith('/api/v3') ? `${base.slice(0, -'/v3'.length)}/graphql` : `${base}/graphql`;
}

/** 글의 마지막 n 줄(끝의 빈 줄은 뺀다, 줄바꿈은 `\n`). */
export function tailLines(text: string, n: number): string {
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.slice(Math.max(0, lines.length - n)).join('\n');
}

/** 화면용 체크 줄. */
export function toCheckViews(checks: readonly RollupCheck[]): CiCheckView[] {
  return checks.map((c) => ({
    name: c.name,
    outcome: checkOutcome(c),
    status:
      c.kind === 'run' ? (c.status === 'COMPLETED' ? (c.conclusion ?? 'COMPLETED') : (c.status ?? 'PENDING')) : (c.conclusion ?? 'PENDING'),
    required: c.required,
    url: c.url,
  }));
}

/** 수정 프롬프트에 싣는 실패 글: 실패한 검사 명령 · 실패한 CI 체크 · 로그 끝. */
export function ciFailureText(detail: Pick<CiDetail, 'failure' | 'checks' | 'local'>): string {
  const out: string[] = [];
  if (detail.local !== null && !detail.local.ok) {
    out.push(`## 실패한 검사 명령: ${detail.local.command}\n\`\`\`text\n${tailLines(detail.local.output, LOG_TAIL_LINES)}\n\`\`\``);
  }
  const failed = detail.checks.filter((c) => c.outcome === 'fail');
  if (failed.length > 0) {
    out.push(
      `## 실패한 CI 체크\n${failed.map((c) => `- ${c.name} (${c.status}${c.required ? ', 필수' : ''})${c.url === null ? '' : ` ${c.url}`}`).join('\n')}`,
    );
  }
  for (const l of detail.failure?.logs ?? []) {
    if (l.tail !== null && l.tail.trim() !== '') {
      out.push(`## 로그 끝: ${l.name}\n\`\`\`text\n${l.tail}\n\`\`\``);
    }
  }
  return out.join('\n\n');
}

/** `issue_session.ci_detail` 을 읽는다. 모양이 틀리면 null. */
export function parseCiDetail(text: string | null | undefined): CiDetail | null {
  if (text === null || text === undefined || text === '') {
    return null;
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(v) || typeof v.headSha !== 'string' || !Array.isArray(v.checks)) {
    return null;
  }
  return v as unknown as CiDetail;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** GraphQL 의 DateTime(ISO 글) → Date. 글이 아니거나 읽지 못하면 null. */
function dateOrNull(v: unknown): Date | null {
  if (typeof v !== 'string' || v === '') {
    return null;
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : null;
}
