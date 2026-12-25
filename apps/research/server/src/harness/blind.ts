import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { HarnessBlindRow, HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';
import { agentGuide, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { PATHS } from './governance.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import { bringResults } from './kept.ts';
import { blindPrompt, systemPrompt } from './prompts.ts';

/**
 * 결론을 가린 검증의 첫 차례. 작업을 시작할 때의 연구 폴더에 원시 결과만 더한 폴더를 만들고, 검증 에이전트가 거기서 값을 낸다.
 * 만든 쪽의 글과 작업 트리, git 기록은 열지 않는다(`roles.ts` 의 `blind`).
 */

/** 큰 파일은 지문을 크기와 시각으로 낸다. */
const HASH_MAX = 5 * 1024 * 1024;

/** 원시 결과를 두는 자리(`governance/paths.json` 의 `results`). 없으면 빈 목록. */
export function resultPaths(text: string | null): string[] {
  try {
    const { results } = JSON.parse(text ?? '{}') as { results?: unknown };
    return Array.isArray(results) ? results.filter((p): p is string => typeof p === 'string' && p !== '') : [];
  } catch {
    return [];
  }
}

/** 자리를 적지 않은 연구(새 연구 시작하기로 만들지 않은 것)에서 원시 결과로 보는 폴더 이름. */
const RESULT_DIR = /(^|\/)(results|experiments)\//;

/** 바뀐 파일 가운데 원시 결과. 실험의 결과 폴더는 git 이 무시해도 넣는다. 적은 자리가 없으면 폴더 이름으로 가린다. */
export function rawResults(changed: readonly string[], results: readonly string[], runs: readonly HarnessRunRow[]): string[] {
  const dirs = runs.map((r) => r.runDir);
  const under = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
  const files = changed.filter(
    (p) => (results.length === 0 ? RESULT_DIR.test(p) : results.some((d) => under(p, d))) && !dirs.some((d) => under(p, d)),
  );
  return [...new Set([...dirs, ...files])].sort();
}

/** 원시 결과가 있거나, 있는 결과에서 결론을 내는 분석 작업이면 먼저 계산한다. */
export function needsBlind(task: Pick<HarnessTaskRow, 'role'>, raw: readonly string[]): boolean {
  return raw.length > 0 || task.role === 'analysis';
}

/** 원시 결과의 지문. 수정 차례에서 결과가 그대로면 앞서 계산한 값을 다시 쓴다. */
function rawKey(root: string, raw: readonly string[]): string {
  const hash = createHash('sha256');
  for (const rel of raw) {
    const abs = join(root, rel);
    if (!existsSync(abs)) {
      continue;
    }
    const files = statSync(abs).isDirectory()
      ? [...new Bun.Glob('**/*').scanSync({ cwd: abs, onlyFiles: true, dot: true })].sort().map((f) => join(rel, f))
      : [rel];
    for (const file of files) {
      const path = join(root, file);
      const stat = statSync(path);
      hash.update(`${file}\0${stat.size}\0`);
      hash.update(stat.size > HASH_MAX ? String(stat.mtimeMs) : readFileSync(path));
    }
  }
  return hash.digest('hex').slice(0, 32);
}

/** 먼저 계산한 값을 얻는다. 필요 없는 작업이면 null, 검증 에이전트가 기록 없이 끝나면 던진다. */
export async function blindCheck(c: HarnessContext, task: HarnessTaskRow, job: Job, ctx: JobContext): Promise<HarnessBlindRow | null> {
  const s = c.store;
  const root = c.projects.requireFolder(task.projectId).root;
  const wt = task.worktree ?? root;
  const base = task.baseSha ?? 'origin/main';
  const runs = s.taskRuns(task.id);
  const changed = await c.git.namesBetween(wt, base, task.headSha ?? 'HEAD');
  const raw = rawResults(changed, resultPaths(await c.git.show(wt, 'origin/main', PATHS)), runs);
  if (!needsBlind(task, raw)) {
    return null;
  }
  const key = rawKey(wt, raw);
  const before = s.latestBlind(task.id);
  if (before?.key === key) {
    return before;
  }
  const tree = join(c.home, 'worktrees', `p${task.projectId}`, `t${task.id}-blind`);
  await c.git.removeWorktree(root, tree);
  await c.git.addDetached(root, tree, base);
  try {
    for (const rel of raw) {
      const from = join(wt, rel);
      if (existsSync(from)) {
        mkdirSync(dirname(join(tree, rel)), { recursive: true });
        cpSync(from, join(tree, rel), { recursive: true });
      }
    }
    await bringResults(c, task, tree);
    let row: HarnessBlindRow | null = null;
    const host: HarnessToolHost = {
      ...refusingHost('먼저 계산하는 차례에는 쓸 수 없는 도구입니다.'),
      findPapers: (q) => c.findPapers(task.projectId, q),
      recordBlind: (r) => {
        if (row !== null) {
          throw new Error('계산한 값은 한 번만 냅니다.');
        }
        if (r.values.length === 0 && r.blocked === '') {
          throw new Error('값을 하나도 내지 못했으면 blocked에 이유를 적으세요.');
        }
        row = s.addBlind({ taskId: task.id, iteration: task.iteration, key, ...r, jobId: job.id });
        return '받았습니다. 제출 내용과의 비교는 다음 차례에서 합니다. 이제 끝내면 됩니다.';
      },
    };
    await runAgent(c, ctx, {
      role: 'verifier',
      blind: { hide: [root, wt] },
      projectId: task.projectId,
      cwd: tree,
      prompt: blindPrompt(
        task,
        raw,
        runs.map((r) => c.runs.statusText(r.id, 0)),
      ),
      appendSystemPrompt: systemPrompt('verifier', await agentGuide(c, root, 'verifier'), await mainSnapshot(c, root)),
      host,
      session: null,
      allowProtected: false,
    });
    const recorded = row as HarnessBlindRow | null;
    if (recorded === null) {
      throw new Error('검증 에이전트가 계산한 값(record_blind) 없이 끝났습니다.');
    }
    return recorded;
  } finally {
    await c.git.removeWorktree(root, tree).catch((e: unknown) => {
      log.warn(`작업 #${task.id} 의 검증 폴더를 치우지 못했습니다: ${(e as Error).message}`);
    });
  }
}
