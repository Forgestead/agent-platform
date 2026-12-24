import type { Submission } from '../api/harness.ts';
import { ROLE_LABELS } from '../api/harness.ts';
import type { HarnessTaskRow } from '../db/schema.ts';
import type { HarnessContext } from './agent-run.ts';

/** 흐름이 넘겨 주는 끝 처리(Manager 알림, 사람 판단으로 넘기기, 작업 트리 치우기). */
export interface PublishHooks {
  readonly notify: (text: string) => void;
  readonly escalate: (task: HarnessTaskRow, reason: string) => void;
  readonly cleanup: (task: HarnessTaskRow) => Promise<void>;
  /** 병합돼 연구에 반영됐다. */
  readonly merged: (task: HarnessTaskRow) => void;
}

/** 브랜치를 올리고 PR 을 만든 뒤, 자동 병합이 켜져 있으면 CI 를 기다려 병합한다. */
export async function publishTask(c: HarnessContext, task: HarnessTaskRow, hooks: PublishHooks): Promise<void> {
  const s = c.store;
  const root = c.projects.requireFolder(task.projectId).root;
  s.setState(task.id, 'PUBLISHING');
  const slug = await c.git.remoteSlug(root);
  if (slug === null) {
    throw new Error('연구 저장소의 origin이 GitHub가 아닙니다.');
  }
  await c.git.push(task.worktree ?? root, task.branch ?? '');
  if (task.prNumber === null) {
    const pr = await c.host.createPr(slug, {
      head: task.branch ?? '',
      base: 'main',
      title: prTitle(task),
      body: prBody(c, task),
    });
    task = s.updateTask(task.id, { prNumber: pr.number, prUrl: pr.url });
  }
  if (!s.settings(task.projectId).autoMerge) {
    hooks.notify(
      `작업 #${task.id}「${task.title}」이 검증을 넘어 PR을 올렸습니다: ${task.prUrl}. 자동 병합이 꺼져 있어 사람이 병합합니다.`,
    );
    return;
  }
  await waitAndMerge(c, task, slug, hooks);
}

async function waitAndMerge(c: HarnessContext, task: HarnessTaskRow, slug: string, hooks: PublishHooks): Promise<void> {
  const s = c.store;
  const deadline = Date.now() + c.ciTimeoutMs;
  for (;;) {
    const state = await c.host.checks(slug, task.headSha ?? '');
    if (state === 'success' || state === 'none') {
      break;
    }
    if (state === 'failure') {
      hooks.escalate(task, `PR ${task.prUrl}의 CI가 실패했습니다. 병합하지 않았습니다.`);
      return;
    }
    if (Date.now() > deadline) {
      hooks.escalate(task, `PR ${task.prUrl}의 CI가 ${Math.round(c.ciTimeoutMs / 60000)}분 안에 끝나지 않아 병합하지 않았습니다.`);
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, c.ciPollMs));
  }
  await c.host.merge(slug, task.prNumber ?? 0, prTitle(task));
  hooks.merged(s.setState(task.id, 'MERGED'));
  await hooks.cleanup(s.task(task.id));
  hooks.notify(
    `작업 #${task.id}「${task.title}」이 검증과 CI를 넘어 병합됐습니다: ${task.prUrl}. 제출 요약: ${(task.submission as Submission | null)?.summary ?? ''}`,
  );
}

/** PR 본문: 목표, 제출, 검증 이력. */
export function prBody(c: HarnessContext, task: HarnessTaskRow): string {
  const sub = task.submission as Submission | null;
  const reports = c.store.reports(task.id);
  const last = reports.at(-1);
  return [
    `연구 플랫폼 작업 #${task.id} (${ROLE_LABELS[task.role]})`,
    '',
    '## 목표',
    task.goal,
    '',
    `잇는 주장, 범위: ${task.claims.join(', ')}`,
    '',
    '## 제출',
    sub?.summary ?? '',
    sub === null || sub.evidence.length === 0 ? '' : `근거 행렬: ${sub.evidence.join(', ')}`,
    sub === null || sub.notes === '' ? '' : `메모: ${sub.notes}`,
    '',
    '## 검증',
    `검증 ${reports.length}회, 마지막 판정 ${last?.verdict ?? '-'}: ${last?.summary ?? ''}`,
    ...reports.flatMap((r) => [
      `- 차례 ${r.iteration + 1}: ${r.verdict}, 문제 ${r.issues.length}개${r.issues.length === 0 ? '' : ` (${r.issues.map((i) => `${i.id} ${i.type}`).join(', ')})`}`,
    ]),
  ]
    .filter((l, i, all) => !(l === '' && all[i - 1] === ''))
    .join('\n');
}

/** PR 과 병합 커밋 제목. */
export function prTitle(task: HarnessTaskRow): string {
  return `agent(${task.role}): ${task.title}`;
}
