import { sh } from './git.ts';

export type ChecksState = 'pending' | 'success' | 'failure' | 'none';

/** PR 만들기, 검사 상태, 병합. 실제는 이 PC 의 `gh api`(사용자의 gh 로그인), 시험은 가짜. */
export interface GitHost {
  createPr(slug: string, input: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>;
  checks(slug: string, sha: string): Promise<ChecksState>;
  /** 병합한다. 못 하면 이유를 던진다. */
  merge(slug: string, prNumber: number, title: string): Promise<void>;
  /** 이 폴더로 비공개 저장소를 만들어 `origin` 으로 잇고 지금 브랜치를 올린다. */
  createRepo(root: string, name: string): Promise<void>;
}

async function gh(args: readonly string[], cwd: string): Promise<string> {
  const r = await sh(['gh', 'api', ...args], cwd, 120_000);
  if (r.code !== 0) {
    throw new Error(`GitHub 요청 실패(gh api ${args[0]}): ${(r.err || r.out).trim().slice(0, 500)}`);
  }
  return r.out;
}

/** check-runs 와 commit status 를 합친 상태. 하나라도 실패면 failure, 하나라도 도는 중이면 pending. */
export function combineChecks(
  runs: readonly { status: string; conclusion: string | null }[],
  statuses: readonly { state: string }[],
): ChecksState {
  if (runs.length === 0 && statuses.length === 0) {
    return 'none';
  }
  const bad = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'error']);
  if (runs.some((r) => r.conclusion !== null && bad.has(r.conclusion)) || statuses.some((s) => bad.has(s.state))) {
    return 'failure';
  }
  if (runs.some((r) => r.status !== 'completed') || statuses.some((s) => s.state === 'pending')) {
    return 'pending';
  }
  return 'success';
}

export class GhCli implements GitHost {
  readonly #cwd: string;

  constructor(cwd: string) {
    this.#cwd = cwd;
  }

  async createPr(
    slug: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<{ number: number; url: string }> {
    const out = await gh(
      [
        `repos/${slug}/pulls`,
        '-f',
        `title=${input.title}`,
        '-f',
        `head=${input.head}`,
        '-f',
        `base=${input.base}`,
        '-f',
        `body=${input.body}`,
        '--jq',
        '[.number, .html_url] | @tsv',
      ],
      this.#cwd,
    );
    const [num, url] = out.trim().split('\t');
    return { number: Number(num), url: url ?? '' };
  }

  async checks(slug: string, sha: string): Promise<ChecksState> {
    const runs = JSON.parse(
      await gh([`repos/${slug}/commits/${sha}/check-runs?per_page=100`, '--jq', '[.check_runs[] | {status, conclusion}]'], this.#cwd),
    ) as { status: string; conclusion: string | null }[];
    const statuses = JSON.parse(await gh([`repos/${slug}/commits/${sha}/status`, '--jq', '[.statuses[] | {state}]'], this.#cwd)) as {
      state: string;
    }[];
    return combineChecks(runs, statuses);
  }

  async merge(slug: string, prNumber: number, title: string): Promise<void> {
    await gh(['-X', 'PUT', `repos/${slug}/pulls/${prNumber}/merge`, '-f', 'merge_method=merge', '-f', `commit_title=${title}`], this.#cwd);
  }

  async createRepo(root: string, name: string): Promise<void> {
    const r = await sh(['gh', 'repo', 'create', name, '--private', '--source=.', '--remote=origin', '--push'], root, 300_000);
    if (r.code === 127) {
      throw new Error('GitHub CLI(gh)가 없습니다. 설치하고 gh auth login으로 로그인한 뒤 다시 시도해 주세요.');
    }
    if (r.code !== 0) {
      throw new Error((r.err || r.out).trim().slice(0, 500));
    }
  }
}
