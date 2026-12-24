import type { Submission } from '../api/harness.ts';
import type { HarnessTaskRow } from '../db/schema.ts';
import { type HarnessContext, mainSnapshot } from './agent-run.ts';
import { judgeCriteria } from './goal.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import { fixPrompt, hookPrompt, rejectedProtectedPrompt, runsDonePrompt, startPrompt } from './prompts.ts';

/** 작업자 차례의 종류. */
export type WorkMode = 'start' | 'fix' | 'hook' | 'runs-done' | 'rejected';

export interface WorkInput {
  readonly projectId: number;
  readonly taskId: number;
  readonly mode: WorkMode;
  /** hook: 훅 출력, rejected: 되돌릴 파일 목록과 사람 말. */
  readonly note?: string;
  /** 끊긴 차례를 이어서 한다. */
  readonly resumed?: boolean;
}

/** 차례의 종류에 맞는 지시. */
export function workPrompt(c: HarnessContext, task: HarnessTaskRow, input: WorkInput): string {
  switch (input.mode) {
    case 'start':
      return startPrompt(task);
    case 'fix': {
      const report = c.store.latestReport(task.id, task.iteration - 1);
      return report === null ? startPrompt(task) : fixPrompt(task, report);
    }
    case 'hook':
      return hookPrompt(task, input.note ?? '');
    case 'rejected':
      return rejectedProtectedPrompt(
        task,
        (input.note ?? '').split('\n').filter((l) => l !== ''),
        null,
      );
    case 'runs-done': {
      const ids = (task.submission as Submission | null)?.awaitRuns ?? [];
      return runsDonePrompt(
        task,
        ids.map((id) => c.runs.statusText(id)),
      );
    }
  }
}

/** 작업자가 부르는 도구: 제출, 실험 시작과 상태, 서재 조회. */
export function workerHost(c: HarnessContext, task: HarnessTaskRow, onSubmit: (s: Submission) => void): HarnessToolHost {
  return {
    ...refusingHost('이 역할은 쓸 수 없는 도구입니다.'),
    findPapers: (q) => c.findPapers(task.projectId, q),
    findRecords: (q) => c.findRecords(task.projectId, q),
    submitWork: (sub) => {
      for (const id of sub.awaitRuns) {
        const run = c.store.run(id);
        if (run.taskId !== task.id) {
          throw new Error(`실행 ${id} 은 이 작업의 실행이 아닙니다.`);
        }
      }
      const leaked = c.comments.leaked(task.projectId, `${sub.summary}\n${sub.notes}`);
      if (leaked !== null) {
        throw new Error(leaked);
      }
      onSubmit(sub);
      return '받았습니다. 플랫폼이 커밋하고 검증에 넘깁니다. 이제 끝내면 됩니다.';
    },
    startRun: async (a) => {
      const current = c.store.task(task.id);
      if (current.worktree === null || current.branch === null) {
        throw new Error('작업 트리가 없습니다.');
      }
      const judge = judgeCriteria(await mainSnapshot(c, c.projects.requireFolder(task.projectId).root), task.claims);
      if (a.purpose === 'judge' && (judge.claims.length === 0 || judge.missing.length > 0)) {
        throw new Error(
          judge.claims.length === 0
            ? '이 작업이 받치는 하위 주장이 없어 판정할 수 없습니다. purpose를 explore로 하세요.'
            : `확정된 판정 기준이 없는 주장입니다: ${judge.missing.join(', ')}. 기준을 확정한 뒤 판정하거나 purpose를 explore로 하세요(R3).`,
        );
      }
      const run = await c.runs.start({
        projectId: task.projectId,
        taskId: task.id,
        worktree: current.worktree,
        branch: current.branch,
        sha: current.headSha ?? current.baseSha ?? 'HEAD',
        executorSetting: c.store.settings(task.projectId).executor,
        profile: a.profile,
        purpose: a.purpose,
        claims: judge.claims,
        criteria: judge.criteria,
        params: a.params,
        push: async () => {
          // 원격 실행은 커밋된 코드로 돈다: 지금까지의 변경을 커밋해 올린다
          const committed = await c.git.commitAll(current.worktree ?? '', `agent(${task.role}): 실험 실행 전 상태 (작업 #${task.id})`);
          if (!committed.ok && (await c.git.changedFiles(current.worktree ?? '')).length > 0) {
            throw new Error(`실행 전 커밋이 규칙 검사에 막혔습니다:\n${committed.output}`);
          }
          if (committed.sha !== null) {
            c.store.updateTask(task.id, { headSha: committed.sha });
          }
          await c.git.push(current.worktree ?? '', current.branch ?? '');
        },
      });
      return `실행 ${run.id} 을 접수했습니다(${run.executor}). 결과 폴더: ${run.runDir}. ${
        run.kind === 'measure' ? '측정 실험은 이 차례가 끝나고 PC가 조용해진 뒤 시작합니다. 기다리지 말고' : '오래 걸리면'
      } submit_work 의 awaitRuns 에 ${run.id} 을 적고 끝내세요.`;
    },
    runStatus: (a) => {
      const run = c.store.run(a.runId);
      if (run.projectId !== task.projectId) {
        throw new Error('이 프로젝트의 실행이 아닙니다.');
      }
      return c.runs.statusText(a.runId);
    },
  };
}
