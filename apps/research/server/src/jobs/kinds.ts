import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { SECRET_READS } from '@forgestead/agent-core/claude/denied-tools.ts';
import type { Listener } from '@forgestead/agent-core/claude/types.ts';

import type { JobKind } from '../api/research.ts';
import { RESEARCH_MD } from '../project/research-md.ts';
import { RESEARCH_SERVER, type ResearchToolName, toolId } from '../tools/research-tools.ts';
import { CLAUDE_TMPDIR_ENV } from './run-temp.ts';

/**
 * 작업 종류 표(설계 5.3). 이 표가 실행기에 넘기는 도구, 권한, 상한, 세션 규칙의 유일한 자리다.
 * - 셸(`Bash`)은 `EXP_RUN` 에만 연다. 그래서 명령 실행은 모두 실험 화면에 남는다.
 * - `EXP_RUN` 밖의 파일 쓰기는 RESEARCH.md 하나: `Edit`, `Write` 를 그 파일 경로 규칙으로만 허용한다.
 */
export interface KindSpec {
  readonly kind: JobKind;
  /** Claude Code 내장 도구(이름으로 허용). */
  readonly builtins: readonly string[];
  readonly researchTools: readonly ResearchToolName[];
  /** RESEARCH.md 하나만 고칠 수 있다(`Edit`, `Write` 를 경로 규칙으로). */
  readonly writesResearchMd: boolean;
  readonly permissionMode: 'dontAsk' | 'acceptEdits';
  readonly sandbox: boolean;
  readonly timeoutMs: number;
  /** new: 새 세션, project: 프로젝트마다 하나(대화), experiment: 실험마다 하나(계획 -> 실행 -> 재계획). */
  readonly session: 'new' | 'project' | 'experiment';
}

const MINUTE = 60_000;
/** 무응답 상한(어떤 메시지든 오면 되돌린다). 출력 없는 긴 명령 동안에도 SDK 가 약 30초마다 알린다(core 실측). */
export const IDLE_TIMEOUT_MS = 10 * MINUTE;

/**
 * 작업 폴더(프로젝트 폴더) 안만 가리키는 경로 규칙. 도구 이름만 허용하면 `dontAsk` 에서도 폴더 밖이 읽히고(웹 도구로 내보낼 수
 * 있다) `acceptEdits` 의 편집이 폴더 밖에 써진다. `./**` 는 작업 폴더 기준이다(smoke 의 경로 규칙 단계에서 실측, README).
 */
export const INSIDE = './**';
export const READ = [`Read(${INSIDE})`, `Grep(${INSIDE})`, `Glob(${INSIDE})`] as const;
const WEB = ['WebSearch', 'WebFetch'] as const;
export const EDIT = [`Edit(${INSIDE})`, `Write(${INSIDE})`] as const;
const SHELL = ['Bash'] as const;

/** 대화가 쓰는 기록 도구: 표의 위 줄들에 나온 기록 도구 전부 + 실험 제안. */
const CHAT_TOOLS: readonly ResearchToolName[] = [
  'save_paper_analysis',
  'save_comparison',
  'save_positioning',
  'add_candidate',
  'record_finding',
  'add_todo',
  'set_stage',
  'propose_experiment',
];

export const KINDS: Readonly<Record<JobKind, KindSpec>> = {
  OVERVIEW: spec('OVERVIEW', READ, ['set_stage', 'add_todo'], { writesResearchMd: true }),
  ANALYZE: spec('ANALYZE', READ, ['save_paper_analysis', 'record_finding']),
  COMPARE: spec('COMPARE', READ, ['save_comparison', 'save_positioning', 'record_finding']),
  SEARCH: spec('SEARCH', [...WEB, ...READ], ['add_candidate']),
  CHAT: spec('CHAT', [...READ, ...WEB], CHAT_TOOLS, { writesResearchMd: true, timeoutMs: 30 * MINUTE, session: 'project' }),
  EXP_PLAN: spec('EXP_PLAN', READ, ['propose_experiment'], { session: 'experiment' }),
  EXP_RUN: spec('EXP_RUN', [...READ, ...EDIT, ...SHELL], ['record_experiment_result', 'record_finding'], {
    permissionMode: 'acceptEdits',
    sandbox: true,
    timeoutMs: 120 * MINUTE,
    session: 'experiment',
  }),
  STATUS: spec('STATUS', READ, ['set_stage', 'add_todo', 'record_finding']),
};

function spec(kind: JobKind, builtins: readonly string[], researchTools: readonly ResearchToolName[], extra: Partial<KindSpec> = {}): KindSpec {
  return { kind, builtins, researchTools, writesResearchMd: false, permissionMode: 'dontAsk', sandbox: false, timeoutMs: 20 * MINUTE, session: 'new', ...extra };
}

/**
 * RESEARCH.md 쓰기를 허용하는 경로 규칙. `/` 로 시작하는 규칙은 작업 디렉터리(프로젝트 폴더) 기준이다 —
 * smoke 에서 실측해 고정했다(SDK 0.3.336, Claude Code 2.1.336, haiku, `dontAsk`: RESEARCH.md 는 써지고
 * memo.txt, notes/RESEARCH.md 는 거부. `scripts/research-smoke.ts` 의 RESEARCH.md 단계, README 「권한과 샌드박스」).
 */
export function researchMdRules(): string[] {
  return [`Edit(/${RESEARCH_MD})`, `Write(/${RESEARCH_MD})`];
}

/** 허용 목록(최소): 내장 도구 + RESEARCH.md 경로 규칙 + 그 작업의 맞춤 도구. */
export function allowedTools(spec: KindSpec): string[] {
  return [...spec.builtins, ...(spec.writesResearchMd ? researchMdRules() : []), ...spec.researchTools.map(toolId)];
}

/**
 * 금지 목록(core 기본 금지에 더한다). 셸이 없는 작업은 `Bash` 를 이름으로 막고, 노트북 편집은 늘 막는다.
 * `EXP_RUN` 은 웹 도구를 막는다 — 네트워크는 샌드박스의 허용 도메인으로만 나간다.
 */
export function disallowedTools(spec: KindSpec): string[] {
  const out = ['NotebookEdit'];
  if (!spec.builtins.includes('Bash')) {
    out.push('Bash');
  }
  if (spec.kind === 'EXP_RUN') {
    out.push('WebSearch', 'WebFetch');
  }
  return out;
}

/**
 * `EXP_RUN` 셸이 읽지 못하게 할 홈의 비밀 자리(샌드박스 `filesystem.denyRead`). 샌드박스는 기본으로 읽기를 막지 않아,
 * 셸이 `~/.ssh` 같은 것을 프로젝트 폴더로 복사하면 다른 작업(대화, 검색)이 `Read(./**)` 로 읽고 웹 도구로 내보낼 수 있다.
 *
 * core 의 `SECRET_READS`(권한 규칙 `Read(~/.ssh/**)`)와 같은 자리에 `~/.gnupg`, `~/.pypirc` 를 더한다. 경로 꼴은 샌드박스
 * 것이다: `~/` 는 홈 기준, `/` 는 절대 경로(권한 규칙의 `//`, `/` 와 다르다). 쓰기 범위는 작업 폴더와 그 실행만의 임시
 * 폴더다(`run-temp.ts`, `tempDir`).
 */
export const SANDBOX_DENY_READ: readonly string[] = [...new Set([...SECRET_READS.flatMap(sandboxPathOf), '~/.gnupg', '~/.pypirc'])];

/** 권한 규칙 `Read(~/x/**)`, `Read(~/x)` -> 샌드박스 경로 `~/x`. 다른 꼴은 뺀다(시험이 목록을 고정해 바뀌면 알린다). */
function sandboxPathOf(rule: string): string[] {
  const m = /^Read\((~\/[^*()]+?)(?:\/\*\*)?\)$/.exec(rule);
  return m?.[1] === undefined ? [] : [m[1]];
}

export interface RequestArgs {
  readonly cwd: string;
  readonly prompt: string;
  readonly appendSystemPrompt: string;
  readonly server: McpSdkServerConfigWithInstance;
  readonly resumeSessionId: string | null;
  readonly model: string | null;
  /** 생각 수준(`RESEARCH_AGENT_EFFORT`). 없거나 null 이면 Claude Code 기본. */
  readonly effort?: string | null;
  /** `EXP_RUN` 샌드박스의 허용 도메인. */
  readonly allowedDomains: readonly string[];
  /** 샌드박스 실행에만 쓰는 임시 폴더(`run-temp.ts`). 주면 `CLAUDE_CODE_TMPDIR` 로 넘긴다. 샌드박스 없는 작업은 무시. */
  readonly tempDir?: string | null;
  readonly signal?: AbortSignal;
  readonly onActivity?: Listener;
}

/** 작업 종류와 인자로 실행기 요청을 만든다. */
export function requestFor(kind: JobKind, args: RequestArgs): ClaudeRunRequest {
  const s = KINDS[kind];
  return {
    cwd: args.cwd,
    prompt: args.prompt,
    resumeSessionId: s.session === 'new' ? null : args.resumeSessionId,
    model: args.model,
    effort: args.effort ?? null,
    permissionMode: s.permissionMode,
    allowedTools: allowedTools(s),
    disallowedTools: disallowedTools(s),
    appendSystemPrompt: args.appendSystemPrompt,
    mcpServers: { [RESEARCH_SERVER]: args.server },
    sandbox: s.sandbox
      ? {
          enabled: true,
          failIfUnavailable: true,
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          network: { allowedDomains: [...args.allowedDomains] },
          filesystem: { denyRead: [...SANDBOX_DENY_READ] },
        }
      : null,
    timeoutMs: s.timeoutMs,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    ...(s.sandbox && args.tempDir != null ? { extraEnv: { [CLAUDE_TMPDIR_ENV]: args.tempDir } } : {}),
    ...(args.signal === undefined ? {} : { signal: args.signal }),
    ...(args.onActivity === undefined ? {} : { onActivity: args.onActivity }),
  };
}
