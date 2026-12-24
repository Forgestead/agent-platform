import { join } from 'node:path';

import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { inWorkDir } from '@forgestead/agent-core/claude/path-rules.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { Listener } from '@forgestead/agent-core/claude/types.ts';

import type { Role } from '../api/harness.ts';
import { AUTORUN_EDITS, AUTORUN_PATHS, IDLE_TIMEOUT_MS, NO_SHELL_EDITS, sandboxDenyWrite } from '../jobs/kinds.ts';
import { CLAUDE_TMPDIR_ENV } from '../jobs/run-temp.ts';
import { GIT_CONFIG_ENV, runGitConfigPath } from '../jobs/shell-git.ts';
import { projectRoots, SANDBOX_DENY_READ, sandboxAllowRead } from '../jobs/shell-reads.ts';
import { isProtected, PROTECTED } from './governance.ts';
import { HARNESS_SERVER, harnessToolId, type HarnessToolName } from './harness-tools.ts';

/**
 * 역할 표. 이 표가 역할마다 실행기에 넘기는 도구, 권한, 샌드박스, 상한의 유일한 자리다(연구 작업 표 `jobs/kinds.ts` 와 같은
 * 원칙).
 * - 파일 도구는 작업 폴더 안만(`inWorkDir`). 작업자의 작업 폴더는 그 작업의 git 작업 트리다(연구 폴더 본체가 아니다).
 * - 셸(`Bash`)이 있는 역할은 샌드박스 안에서만 돌고 웹 도구를 갖지 않는다. 웹이 있는 역할(literature)은 셸이 없다.
 *   투고처의 규정을 읽는 차례만 원고 점검(reviewer)에 웹을 더한다(`web`). 빈 폴더에서 돌아 연구의 자료가 없다.
 * - 검증(verifier)은 연구 자료를 고치지 못한다(R5): 편집 도구가 없고, 셸은 작업 트리 전체에 쓰기 금지다. 계산은 그 실행의
 *   임시 폴더에서만 한다.
 * - 보호 파일(연구 방향, 판정 기준, 규칙, 지침, 훅, 실험 프로필)은 사람 승인이 붙은 작업만 고친다. 막는 것은 권한 층
 *   (`denyEdits`)과 셸(`denyWrite`) 둘 다다. 서버가 커밋 전에 한 번 더 본다.
 */
export interface RoleSpec {
  readonly role: Role;
  readonly builtins: readonly string[];
  readonly tools: readonly HarnessToolName[];
  readonly permissionMode: 'dontAsk' | 'acceptEdits';
  readonly sandbox: boolean;
  /** 작업 트리 전체를 셸 쓰기 금지로 둔다(검증). */
  readonly readOnlyShell: boolean;
  readonly edits: boolean;
  readonly defaultModel: string;
  readonly timeoutMs: number;
}

const MINUTE = 60_000;
const READ = inWorkDir('Read', 'Grep', 'Glob');
const EDIT = inWorkDir('Edit', 'Write');
const WEB = ['WebSearch', 'WebFetch'];
const SHELL = ['Bash'];

export const ROLE_SPECS: Readonly<Record<Role, RoleSpec>> = {
  manager: role('manager', READ, ['assign_task', 'request_approval', 'note_followup', 'record_decision', 'find_papers', 'find_records'], {
    defaultModel: 'opus',
  }),
  researcher: role('researcher', [...READ, ...EDIT, ...SHELL], ['submit_work', 'start_run', 'run_status', 'find_papers', 'find_records'], {
    permissionMode: 'acceptEdits',
    sandbox: true,
    edits: true,
    timeoutMs: 120 * MINUTE,
  }),
  verifier: role('verifier', [...READ, ...SHELL], ['file_report', 'find_papers'], {
    sandbox: true,
    readOnlyShell: true,
    defaultModel: 'opus',
    timeoutMs: 60 * MINUTE,
  }),
  auditor: role('auditor', READ, ['file_audit', 'file_gate', 'file_objections', 'find_papers', 'find_records'], {
    defaultModel: 'opus',
    timeoutMs: 30 * MINUTE,
  }),
  reviewer: role(
    'reviewer',
    READ,
    ['check_sentences', 'file_omissions', 'file_review', 'file_venue', 'file_form', 'file_comments', 'file_answers', 'find_papers'],
    {
      defaultModel: 'opus',
      timeoutMs: 60 * MINUTE,
    },
  ),
  literature: role('literature', [...READ, ...EDIT, ...WEB], ['submit_work', 'find_papers', 'find_records'], {
    permissionMode: 'acceptEdits',
    edits: true,
  }),
  experiment: role('experiment', [...READ, ...EDIT, ...SHELL], ['submit_work', 'start_run', 'run_status', 'find_papers', 'find_records'], {
    permissionMode: 'acceptEdits',
    sandbox: true,
    edits: true,
    timeoutMs: 120 * MINUTE,
  }),
  analysis: role('analysis', [...READ, ...EDIT, ...SHELL], ['submit_work', 'find_papers', 'find_records'], {
    permissionMode: 'acceptEdits',
    sandbox: true,
    edits: true,
    timeoutMs: 90 * MINUTE,
  }),
  writer: role('writer', [...READ, ...EDIT], ['submit_work', 'find_papers', 'find_records'], {
    permissionMode: 'acceptEdits',
    edits: true,
  }),
};

function role(r: Role, builtins: readonly string[], tools: readonly HarnessToolName[], extra: Partial<RoleSpec> = {}): RoleSpec {
  return {
    role: r,
    builtins,
    tools,
    permissionMode: 'dontAsk',
    sandbox: false,
    readOnlyShell: false,
    edits: false,
    defaultModel: 'sonnet',
    timeoutMs: 45 * MINUTE,
    ...extra,
  };
}

/** 결론을 가린 검증 차례의 도구. 보고서는 제출을 연 다음 차례에만 낸다. */
export const BLIND_TOOLS: readonly HarnessToolName[] = ['record_blind', 'find_papers'];

/** 보호 파일 편집 금지 규칙(작업 폴더 기준). 폴더는 자체와 안 둘 다. */
export function protectedEdits(): string[] {
  return PROTECTED.flatMap((p) => (p.endsWith('/') ? [`Edit(/${p.slice(0, -1)})`, `Edit(/${p}**)`] : [`Edit(/${p})`]));
}

export function allowedTools(spec: RoleSpec): string[] {
  return [...spec.builtins, ...spec.tools.map(harnessToolId)];
}

/** 금지 목록. 노트북 편집은 늘, 셸 없는 역할은 Bash, 셸 있는 역할은 웹, 편집 없는 역할은 편집 도구를 막는다. */
export function disallowedTools(spec: RoleSpec, allowProtected: boolean): string[] {
  const out = ['NotebookEdit'];
  if (!spec.builtins.includes('Bash')) {
    out.push('Bash');
  }
  if (spec.sandbox) {
    out.push(...WEB);
  }
  if (!spec.edits) {
    out.push('Edit', 'Write');
    return out;
  }
  out.push(...AUTORUN_EDITS);
  if (!spec.sandbox) {
    out.push(...NO_SHELL_EDITS);
  }
  if (!allowProtected) {
    out.push(...protectedEdits());
  }
  return out;
}

export interface RoleRequestArgs {
  readonly role: Role;
  /** 작업 폴더: 작업자와 검증은 작업 트리, Manager 는 연구 폴더. */
  readonly cwd: string;
  /** 연구 폴더 본체(작업 트리의 git 자료가 여기 `.git` 에 있다). 셸이 git 을 읽게 연다. */
  readonly projectRoot: string;
  readonly prompt: string;
  readonly appendSystemPrompt: string;
  readonly server: McpSdkServerConfigWithInstance;
  readonly resumeSessionId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly allowedDomains: readonly string[];
  readonly allowProtected: boolean;
  /** 샌드박스 역할의 그 실행만의 임시 폴더. */
  readonly tempDir: string | null;
  readonly shellDenyPaths?: readonly string[];
  /** 이 차례에만 줄 도구. 없으면 역할의 도구 전부. */
  readonly tools?: readonly HarnessToolName[];
  /** 이 차례에만 웹 도구를 더한다. 셸이 있는 역할에는 줄 수 없다. */
  readonly web?: boolean;
  /** 결론을 가린 검증. `hide` 는 셸이 읽지 못하게 할 폴더(연구 폴더와 만든 쪽의 작업 트리). */
  readonly blind?: { readonly hide: readonly string[] };
  readonly signal?: AbortSignal;
  readonly onActivity?: Listener;
}

export function requestForRole(args: RoleRequestArgs): ClaudeRunRequest {
  const own = ROLE_SPECS[args.role];
  if (args.web === true && own.sandbox) {
    throw new TypeError(`${args.role} 는 셸이 있어 웹 도구를 줄 수 없습니다.`);
  }
  const spec = {
    ...own,
    builtins: args.web === true ? [...new Set([...own.builtins, ...WEB])] : own.builtins,
    tools: args.blind === undefined ? (args.tools ?? own.tools) : BLIND_TOOLS,
  };
  if (spec.sandbox && args.tempDir === null) {
    throw new TypeError(`${args.role} 는 샌드박스에서 돌아 임시 폴더(tempDir)가 필요합니다.`);
  }
  const denyPaths = (args.shellDenyPaths ?? []).flatMap((p) => projectRoots(p));
  const hidden = (args.blind?.hide ?? []).flatMap((p) => projectRoots(p));
  const protectedRels = args.allowProtected ? [] : PROTECTED.map((p) => (p.endsWith('/') ? p.slice(0, -1) : p));
  const denyWrite = spec.readOnlyShell
    ? [...projectRoots(args.cwd), ...denyPaths]
    : [...sandboxDenyWrite(args.cwd, [...AUTORUN_PATHS, ...protectedRels]), ...denyPaths];
  return {
    cwd: args.cwd,
    prompt: args.prompt,
    resumeSessionId: args.resumeSessionId,
    model: args.model ?? spec.defaultModel,
    effort: args.effort,
    permissionMode: spec.permissionMode,
    allowedTools: allowedTools(spec),
    disallowedTools: disallowedTools(spec, args.allowProtected),
    appendSystemPrompt: args.appendSystemPrompt,
    mcpServers: { [HARNESS_SERVER]: args.server },
    sandbox: spec.sandbox
      ? {
          enabled: true,
          failIfUnavailable: true,
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          network: { allowedDomains: [...args.allowedDomains] },
          filesystem: {
            denyRead: [...SANDBOX_DENY_READ, ...denyPaths, ...hidden],
            // 작업 트리의 git 자료(연구 폴더의 .git)를 읽게 연다. 연구 폴더의 다른 파일은 작업 트리에 같은 것이 있다.
            // 결론을 가린 검증에는 열지 않는다(만든 쪽의 커밋이 거기 있다)
            allowRead: [...sandboxAllowRead(args.cwd), ...(args.blind === undefined ? projectRoots(join(args.projectRoot, '.git')) : [])],
            denyWrite,
          },
        }
      : null,
    timeoutMs: spec.timeoutMs,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    ...(spec.sandbox && args.tempDir !== null
      ? { extraEnv: { [CLAUDE_TMPDIR_ENV]: args.tempDir, [GIT_CONFIG_ENV]: runGitConfigPath(args.tempDir) } }
      : {}),
    ...(args.signal === undefined ? {} : { signal: args.signal }),
    ...(args.onActivity === undefined ? {} : { onActivity: args.onActivity }),
  };
}

/** 바뀐 파일 중 보호 파일. */
export function protectedChanges(paths: readonly string[]): string[] {
  return paths.filter(isProtected);
}
