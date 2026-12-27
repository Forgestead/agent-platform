import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { resumeOrRestart, SESSION_RESTARTED } from '@forgestead/agent-core/claude/resume.ts';
import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import type { Role } from '../api/harness.ts';
import { DEFAULT_ALLOWED_DOMAINS } from '../api/research.ts';
import type { HarnessTaskRow } from '../db/schema.ts';
import { makeRunTempDir, removeRunTempDir } from '../jobs/run-temp.ts';
import { sandboxFailureHint } from '../jobs/sandbox-deps.ts';
import { type GitIdentity, writeRunGitConfig } from '../jobs/shell-git.ts';
import { withModel } from '../jobs/used-model.ts';
import type { MeasureGate } from '../machine/measure-gate.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { CommentLinks } from '../rebuttal/comment-links.ts';
import type { PaperQuery } from '../reference/paper-lookup.ts';
import type { QuoteRef } from '../reference/paper-text.ts';
import type { DecisionStore } from './decisions.ts';
import type { RecordQuery } from './find-records.ts';
import type { GitOps } from './git.ts';
import type { GitHost } from './github.ts';
import { createHarnessServer, type HarnessToolHost, type HarnessToolName } from './harness-tools.ts';
import type { MarkStore } from './mark-store.ts';
import { BLIND_TOOLS, requestForRole, ROLE_SPECS } from './roles.ts';
import type { RunService } from './runs.ts';
import { type GovernanceSnapshot, readSnapshot } from './snapshot.ts';
import type { HarnessStore } from './store.ts';

/** 하네스 부품이 함께 쓰는 것. */
export interface HarnessContext {
  readonly store: HarnessStore;
  readonly projects: ProjectService;
  readonly queue: JobLanes;
  readonly jobStore: JobStore;
  readonly runs: RunService;
  readonly gate: MeasureGate;
  readonly git: GitOps;
  readonly host: GitHost;
  readonly run: RunClaude;
  readonly effort: string | null;
  /** 역할별 모델(없으면 역할 기본: Manager 와 검증, 점검은 opus, 나머지 sonnet). */
  readonly models: Partial<Record<Role, string>>;
  /** 작업 트리와 실행 로그를 둘 앱 홈. */
  readonly home: string;
  readonly shellDenyPaths: readonly string[];
  readonly gitIdentity: () => GitIdentity;
  /** 샌드박스를 쓸 수 없는 이유(Windows, Linux 도구 없음). 없으면 null. */
  readonly sandboxBlocked: () => string | null;
  /** PR 검사를 다시 보는 간격과 상한. */
  readonly ciPollMs: number;
  readonly ciTimeoutMs: number;
  /** 작업의 결론이 검증을 넘어 받아들여졌을 때(병합, 또는 파일을 바꾸지 않은 결론)(제출 요약을 발견으로 남긴다). 던지지 않는다. */
  readonly onMerged: (task: HarnessTaskRow) => void;
  /** 서재 조회(`find_papers`). 작업 트리에는 논문 파일이 없어 기록에서 읽는다. */
  readonly findPapers: (projectId: number, query: PaperQuery) => Promise<string>;
  /** 적은 인용문이 그 쪽의 본문에 없으면 다시 보라는 글(없으면 빈 글). */
  readonly quoteNote: (projectId: number, quotes: readonly QuoteRef[]) => string;
  /** 서재에 있는 논문 파일의 자리(연구 폴더에서). */
  readonly paperFiles: (projectId: number) => readonly string[];
  /** 앞의 결정, 작업, 실험, 발견 찾기(`find_records`). */
  readonly findRecords: (projectId: number, query: RecordQuery) => string;
  /** 새 작업에 함께 주는 자료: 그 주장의 기준, 양쪽 근거, 유효한 결정, 문헌, 실패한 시도. */
  readonly taskNotes: (task: HarnessTaskRow, snap: GovernanceSnapshot) => string;
  readonly decisions: DecisionStore;
  readonly marks: MarkStore;
  /** 원고 점검의 마지막 결과와 투고 일정 몇 줄. 없으면 빈 글. */
  readonly paperNote: (projectId: number) => Promise<string>;
  /** 심사 의견과 작업을 잇는다. */
  readonly comments: CommentLinks;
  /** 어느 일에 어느 모델을 썼는지 남긴다(AI 활용 고지에 쓴다). */
  readonly noteUse: (projectId: number, use: string, model: string) => void;
}

export interface AgentRunResult {
  readonly text: string;
  readonly sessionId: string;
}

/** 역할 하나를 한 번 돌린다. 이어 쓸 세션이 없어졌으면 새 세션으로 한 번 더. */
export async function runAgent(
  c: HarnessContext,
  ctx: JobContext,
  input: {
    readonly role: Role;
    readonly projectId: number;
    readonly cwd: string;
    readonly prompt: string;
    readonly appendSystemPrompt: string;
    readonly host: HarnessToolHost;
    readonly session: string | null;
    readonly allowProtected: boolean;
    /** 이 차례에만 줄 도구. 없으면 역할의 도구 전부. */
    readonly tools?: readonly HarnessToolName[];
    /** 이 차례에만 웹 도구를 더한다. */
    readonly web?: boolean;
    /** 결론을 가린 검증: `record_blind` 만 주고 `hide` 와 git 기록을 셸에 열지 않는다. */
    readonly blind?: { readonly hide: readonly string[] };
  },
): Promise<AgentRunResult> {
  const spec = ROLE_SPECS[input.role];
  const blocked = spec.sandbox ? c.sandboxBlocked() : null;
  if (blocked !== null) {
    throw new Error(blocked);
  }
  const project = c.projects.requireFolder(input.projectId);
  const once = async (session: string | null): Promise<AgentRunResult> => {
    const tempDir = spec.sandbox ? makeRunTempDir() : null;
    try {
      if (tempDir !== null) {
        writeRunGitConfig(tempDir, c.gitIdentity());
      }
      const request = requestForRole({
        role: input.role,
        cwd: input.cwd,
        projectRoot: project.root,
        prompt: input.prompt,
        appendSystemPrompt: input.appendSystemPrompt,
        server: createHarnessServer(input.host, input.blind === undefined ? (input.tools ?? spec.tools) : BLIND_TOOLS),
        resumeSessionId: session,
        model: c.store.settings(input.projectId).models?.[input.role] ?? c.models[input.role] ?? null,
        effort: c.effort,
        allowedDomains: project.allowedDomains ?? DEFAULT_ALLOWED_DOMAINS,
        allowProtected: input.allowProtected,
        tempDir,
        shellDenyPaths: c.shellDenyPaths,
        ...(input.tools === undefined ? {} : { tools: input.tools }),
        ...(input.web === undefined ? {} : { web: input.web }),
        ...(input.blind === undefined ? {} : { blind: input.blind }),
        signal: ctx.signal,
        onActivity: ctx.emit,
      });
      const run = await withModel(c.run, request, (model) => c.noteUse(input.projectId, input.role, model)).catch((e: unknown) => {
        throw (spec.sandbox ? sandboxFailureHint(e, false) : null) ?? e;
      });
      ctx.noteRun(run);
      return { text: run.text, sessionId: run.sessionId };
    } finally {
      if (tempDir !== null) {
        removeRunTempDir(tempDir);
      }
    }
  };
  return resumeOrRestart(input.session, once, {
    signal: ctx.signal,
    onRestart: () => ctx.emit('INFO', SESSION_RESTARTED),
  });
}

/** 연구 저장소 main 의 기준 문서(없으면 작업 폴더의 파일). */
export async function mainSnapshot(c: HarnessContext, root: string): Promise<GovernanceSnapshot> {
  return readSnapshot(async (path) => (await c.git.show(root, 'origin/main', path)) ?? readIfExists(join(root, path)));
}

/** 역할 지침: 연구 저장소 main 의 `governance/agents/<역할>.md`. */
export async function agentGuide(c: HarnessContext, root: string, role: Role): Promise<string | null> {
  return c.git.show(root, 'origin/main', `governance/agents/${role}.md`);
}

function readIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}
