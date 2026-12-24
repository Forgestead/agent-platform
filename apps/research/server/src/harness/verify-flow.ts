import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { type Comparison, type ReportIssue, ROLE_LABELS, type Submission } from '../api/harness.ts';
import type { HarnessBlindRow, HarnessReportRow, HarnessTaskRow } from '../db/schema.ts';
import { agentGuide, type AgentRunResult, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { blindCheck } from './blind.ts';
import { changedEvidence, evidenceDigest, evidenceIssues } from './evidence-check.ts';
import { EVIDENCE, parseEntries } from './governance.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import { systemPrompt, verifyPrompt } from './prompts.ts';

const DIFF_MAX = 60_000;

export interface Verified {
  /** 이번 차례의 보고서. 검증 에이전트가 보고서 없이 끝났으면 null. */
  readonly report: HarnessReportRow | null;
  /** 서버 점검에서 걸려 Claude 를 부르지 않았으면 null. */
  readonly run: AgentRunResult | null;
}

/** 작업 하나의 검증 한 차례: 서버 점검 -> 결론을 가리고 먼저 계산 -> 제출과 비교. */
export async function verifyTask(c: HarnessContext, task: HarnessTaskRow, job: Job, ctx: JobContext): Promise<Verified> {
  const s = c.store;
  const root = c.projects.requireFolder(task.projectId).root;
  const wt = task.worktree ?? root;
  const base = task.baseSha ?? 'origin/main';
  const head = task.headSha ?? 'HEAD';
  const snap = await mainSnapshot(c, root);
  const [before, after] = await Promise.all([base, head].map(async (rev) => parseEntries((await c.git.show(wt, rev, EVIDENCE)) ?? '')));
  const runs = s.taskRuns(task.id);
  const issues = evidenceIssues({
    before: before ?? [],
    after: after ?? [],
    snap,
    exploratoryDirs: s.exploratoryDirs(task.projectId),
    measured: s.measuredDirs(task.projectId),
    verified: s.verifiedDigests(task.projectId),
    owner: ROLE_LABELS[task.role],
  });
  if (issues.length > 0) {
    ctx.emit('INFO', `플랫폼 점검에서 ${issues.length}건이 걸려 작업자에게 돌려보냅니다.`);
    const report = s.addReport({
      taskId: task.id,
      iteration: task.iteration,
      verdict: 'fail',
      summary: '플랫폼 점검에서 규칙에 맞지 않는 근거 항목을 찾았습니다.',
      issues,
      rechecks: [],
      compared: [],
      jobId: job.id,
    });
    return { report, run: null };
  }

  const blind = await blindCheck(c, task, job, ctx);
  let filed: HarnessReportRow | null = null;
  const host: HarnessToolHost = {
    ...refusingHost('검증 에이전트는 쓸 수 없는 도구입니다.'),
    runStatus: (a) => c.runs.statusText(a.runId),
    findPapers: (q) => c.findPapers(task.projectId, q),
    fileReport: (r) => {
      if (filed !== null) {
        throw new Error('보고서는 한 번만 냅니다.');
      }
      requireCompared(blind, r.compared);
      const found = [...r.issues, ...mismatchIssues(r.compared, r.issues, ROLE_LABELS[task.role])];
      const verdict = found.length > 0 ? 'fail' : r.verdict;
      filed = s.addReport({ ...r, taskId: task.id, iteration: task.iteration, verdict, issues: found, jobId: job.id });
      return verdict === r.verdict ? '보고서를 받았습니다.' : '문제가 있어 fail 로 받았습니다(문제가 있으면 통과가 아닙니다).';
    },
  };
  const sub = task.submission as Submission | null;
  const run = await runAgent(c, ctx, {
    role: 'verifier',
    projectId: task.projectId,
    cwd: wt,
    prompt: verifyPrompt({
      task,
      submission: sub ?? { summary: '', claims: [], evidence: [], files: [], notes: '', followups: [], awaitRuns: [], responses: [] },
      diff: head === base ? null : await c.git.diff(wt, base, head, DIFF_MAX),
      previous: task.iteration === 0 ? null : s.latestReport(task.id, task.iteration - 1),
      runs: runs.map((r) => c.runs.statusText(r.id, 10)),
      blind,
    }),
    appendSystemPrompt: systemPrompt('verifier', await agentGuide(c, root, 'verifier'), snap),
    host,
    session: null,
    allowProtected: false,
  });
  const report = filed as HarnessReportRow | null;
  if (report?.verdict === 'pass') {
    s.addEvidenceChecks(
      task.projectId,
      changedEvidence(before ?? [], after ?? []).map((e) => ({ evidenceId: e.id, digest: evidenceDigest(e) })),
      { taskId: task.id, reportId: report.id },
    );
  }
  return { report, run };
}

/** 먼저 계산한 값은 하나도 빠짐없이 비교해야 한다. */
function requireCompared(blind: HarnessBlindRow | null, compared: readonly Comparison[]): void {
  const missing = (blind?.values ?? []).filter((v) => !compared.some((x) => x.name === v.name)).map((v) => v.name);
  if (missing.length > 0) {
    throw new Error(`먼저 계산한 값마다 비교를 적어야 합니다. compared에 없는 값: ${missing.join(', ')}`);
  }
}

/** 어긋난 값을 적고도 문제로 올리지 않았으면 서버가 올린다. */
function mismatchIssues(compared: readonly Comparison[], issues: readonly ReportIssue[], owner: string): ReportIssue[] {
  if (issues.length > 0) {
    return [];
  }
  return compared
    .filter((x) => !x.match)
    .map((x, i) => ({
      id: `M${i + 1}`,
      file: '',
      location: x.name,
      type: '수치 불일치',
      observed: `검증에서 계산한 값은 ${x.mine}, 제출한 값은 ${x.theirs}`,
      rule: 'R6',
      reason: x.note === '' ? '원시 결과에서 다시 계산한 값과 다르다' : x.note,
      owner,
      request: '원시 결과에서 다시 계산해 고치거나, 다른 까닭을 근거와 함께 적는다',
    }));
}
