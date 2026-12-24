import { join } from 'node:path';

import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { inWorkDir } from '@forgestead/agent-core/claude/path-rules.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { Listener } from '@forgestead/agent-core/claude/types.ts';

import type { JobKind } from '../api/research.ts';
import { EXPERIMENTS_DIR } from '../experiment/plan-md.ts';
import { RESEARCH_MD } from '../project/research-md.ts';
import { REFERENCES_DIR } from '../reference/pdf-file.ts';
import { RESEARCH_SERVER, type ResearchToolName, toolId } from '../tools/research-tools.ts';
import { CLAUDE_TMPDIR_ENV } from './run-temp.ts';
import { GIT_CONFIG_ENV, runGitConfigPath } from './shell-git.ts';
import { projectRoots, SANDBOX_DENY_READ, sandboxAllowRead } from './shell-reads.ts';

/**
 * 작업 종류 표(설계 5.3). 이 표가 실행기에 넘기는 도구, 권한, 상한, 세션 규칙의 유일한 자리다.
 * - 셸(`Bash`)은 샌드박스 작업(`SANDBOX_KINDS`: 대화의 「실행」 `CHAT_RUN`, 실험 실행 `EXP_RUN`)에만 연다. 그 작업은
 *   웹 도구를 막는다 — 한 실행에 셸과 웹 도구를 같이 두지 않는다(셸이 읽은 것을 웹으로 내보내는 길).
 * - 폴더 안 파일 편집은 대화 두 종류(앱이 관리하는 자리 빼고)와 `EXP_RUN` 이 한다. 셋 다 나중에 저절로 실행되는 자리
 *   (`AUTORUN_EDITS`)는 고치지 못한다. `OVERVIEW` 는 RESEARCH.md 하나만 쓴다. 나머지는 읽기만 한다.
 */
export interface KindSpec {
  readonly kind: JobKind;
  /** Claude Code 내장 도구(이름으로 허용). */
  readonly builtins: readonly string[];
  readonly researchTools: readonly ResearchToolName[];
  /** RESEARCH.md 하나만 고칠 수 있다(`Edit`, `Write` 를 경로 규칙으로). */
  readonly writesResearchMd: boolean;
  /** 편집을 막는 경로 규칙(금지 목록에 더한다). 폴더 전체를 고치는 작업이 앱이 관리하는 자리를 건드리지 않게 한다. */
  readonly denyEdits: readonly string[];
  /**
   * 셸이 쓰지 못하게 샌드박스 쓰기 금지(`sandbox.filesystem.denyWrite`)에 직접 넣는 자리(작업 폴더 기준 상대 경로).
   * `denyEdits` 는 권한 층(편집 도구, 경로를 뽑을 수 있는 셸 명령)만 막는다 — {@link APP_MANAGED_EDITS} 의 실측.
   */
  readonly shellDenyWrites: readonly string[];
  readonly permissionMode: 'dontAsk' | 'acceptEdits';
  readonly sandbox: boolean;
  readonly timeoutMs: number;
  /** 설정과 상관없이 쓰는 모델. */
  readonly model?: string;
  /** new: 새 세션, project: 프로젝트마다 하나(대화), experiment: 실험마다 하나(계획 -> 실행 -> 재계획), setup: 새 연구 시작하기마다 하나. */
  readonly session: 'new' | 'project' | 'experiment' | 'setup';
}

const MINUTE = 60_000;
/** 무응답 상한(어떤 메시지든 오면 되돌린다). 출력 없는 긴 명령 동안에도 SDK 가 약 30초마다 알린다(core 실측). */
export const IDLE_TIMEOUT_MS = 10 * MINUTE;

/**
 * 작업 폴더(프로젝트 폴더) 안만 가리키는 파일 도구 규칙(core `inWorkDir`, `Read(./**)` 꼴). 도구 이름만 허용하면 `dontAsk`
 * 에서도 폴더 밖이 읽히고(웹 도구로 내보낼 수 있다) `acceptEdits` 의 편집이 폴더 밖에 써진다(smoke 의 경로 규칙 단계, README).
 */
export const READ: readonly string[] = inWorkDir('Read', 'Grep', 'Glob');
const WEB = ['WebSearch', 'WebFetch'] as const;
export const EDIT: readonly string[] = inWorkDir('Edit', 'Write');
const SHELL = ['Bash'] as const;

/**
 * 샌드박스에서 도는 작업 종류(셸이 있는 작업). 이 종류의 요청은 그 실행만의 임시 폴더(`tempDir`)를 꼭 받고
 * (`RequestArgsFor`), 웹 도구를 금지 목록에 둔다. Windows 에서는 접수하지 않는다(`runBlockedReason`).
 */
export const SANDBOX_KINDS = ['CHAT_RUN', 'EXP_RUN', 'EXP_VERIFY'] as const satisfies readonly JobKind[];
export type SandboxKind = (typeof SANDBOX_KINDS)[number];

function isSandboxKind(kind: JobKind): kind is SandboxKind {
  return (SANDBOX_KINDS as readonly JobKind[]).includes(kind);
}

/**
 * 대화가 고치지 못하게 막는 앱 관리 자리. 서버가 기록(DB)과 짝을 맞춰 쓰는 곳이라, 대화가 고치면 기록과 어긋난다.
 * - `references/`: 참고 문헌 PDF(기록이 파일 경로로 가리키고 분석이 그 내용에서 나온다), 노트와 bib(기록에서 다시 만든다).
 * - `experiments/`: 실험 폴더. `plan.md` 는 사람이 승인한 계획이고 실행이 그것을 읽는다(고치면 승인하지 않은 명령이
 *   돌 수 있다). 코드, 결과, 그림은 실행이 남긴 기록(지표, 만든 파일)과 짝이다.
 *
 * 경로 꼴은 권한 규칙의 것: SDK 금지 목록에서 `/` 로 시작하면 작업 폴더 기준이다. 쓰기 도구 규칙은 `Edit(경로)` 하나로
 * 쓴다 — Claude Code 문서: `Edit(경로)` 규칙이 `Write`, `NotebookEdit` 까지 다스리고, `Write(경로)` 꼴 금지는 아무 호출에도
 * 걸리지 않는다. 대화가 이 둘을 남기는 길은 기록 도구다(분석은 `save_paper_analysis`, 실험은 `propose_experiment`).
 * 폴더 자체도 넣는다(`/**` 는 폴더 안만 가리킨다): 셸의 `mv references x`, `rm -rf experiments` 를 막는다.
 *
 * 셸 쪽: Claude Code 문서는 `Edit` 금지 규칙을 샌드박스 쓰기 금지(denyWrite)에도 합친다고 하지만, SDK 옵션으로 넘긴 이
 * 규칙은 셸에 닿지 않았다(2026-12-13 smoke, SDK 0.3.336, Claude Code 2.1.346: 권한 층이 경로를 뽑는 리다이렉트, `mv`,
 * `rm -rf` 는 막혔고, 뽑지 못하는 python `open()`, `os.rename`, `tar -x -C` 는 써졌다). 그래서 셸이 있는 종류는 같은 자리를
 * `shellDenyWrites` 로 denyWrite 에 절대 경로로 직접 넣는다(샌드박스 경로의 `/x` 는 절대 경로다. 권한 규칙과 다르다).
 */
export const APP_MANAGED_DIRS: readonly string[] = [REFERENCES_DIR, EXPERIMENTS_DIR];
export const APP_MANAGED_EDITS: readonly string[] = folderEdits(...APP_MANAGED_DIRS);

/**
 * 나중에 저절로 실행되는 자리. 편집 도구(`Edit`, `Write`)는 샌드박스 밖에서 쓰므로, 웹 페이지나 PDF 안의 지시문에 꾀인
 * 대화가 여기를 고치면 사람이 나중에 샌드박스 밖에서 돌리게 된다. 파일을 고치는 모든 종류(`CHAT`, `CHAT_RUN`, `EXP_RUN`)에
 * 넣는다.
 * - git 이 저절로 돌리는 것: `.git/hooks`(훅), `.git/config`(`core.fsmonitor`, `core.hooksPath`, 필터와 diff 드라이버).
 *   git 이 설정으로 읽는 다른 자리도 같다: `.git/config.worktree`(`extensions.worktreeConfig`), 서브모듈의 git 폴더
 *   (`.git/modules/<이름>/config`, `hooks`, 중첩 포함), 연결된 작업 트리(`.git/worktrees/<이름>/config.worktree`).
 *   `modules`, `worktrees` 는 폴더째 막는다 — Linux 샌드박스의 denyWrite 는 끝의 `/**` 말고는 와일드카드가 듣지 않는다
 *   (Claude Code 문서 「Where wildcards work in sandbox paths」). 셸의 `git submodule add`·`update`, `git worktree add` 는
 *   그래서 안 된다(사람이 한다).
 * - Claude Code 설정(`.claude`: 훅, 명령, MCP), 편집기 설정(`.vscode`, `.idea`: 작업, 실행 구성), direnv(`.envrc`).
 *
 * 셸이 있는 종류는 같은 자리를 denyWrite 에도 직접 넣는다(`shellDenyWrites`, 까닭은 {@link APP_MANAGED_EDITS}).
 * Claude Code 가 스스로 막는 자리(문서: 작업 폴더 `.git` 바로 안의 `hooks`, `config`)와 겹쳐도 그대로 둔다.
 */
export const AUTORUN_PATHS: readonly string[] = [
  '.git/hooks',
  '.git/config',
  '.git/config.worktree',
  '.git/modules',
  '.git/worktrees',
  '.claude',
  '.vscode',
  '.idea',
  '.envrc',
];
export const AUTORUN_EDITS: readonly string[] = folderEdits(...AUTORUN_PATHS);

/**
 * 셸이 없는 종류(「웹」 `CHAT`)만 더 막는 자리: `.git` 전체, 가상환경의 실행 파일(`.venv/bin`). 셸이 있는 종류에는 넣지
 * 않는다 — 셸이 써야 하는 자리다(`git commit` 의 objects, refs, index, `python -m venv .venv`, pip 설치). 셸이 남긴
 * `.venv/bin` 은 사람이 터미널에서 돌리면 샌드박스 밖에서 돈다(README 「남은 위험」).
 */
export const NO_SHELL_EDITS: readonly string[] = folderEdits('.git', '.venv/bin');

/** 폴더 자체와 그 안을 막는 `Edit` 규칙(작업 폴더 기준). */
function folderEdits(...dirs: readonly string[]): string[] {
  return dirs.flatMap((d) => [`Edit(/${d})`, `Edit(/${d}/**)`]);
}

/**
 * 서버가 나중에 샌드박스 밖에서 받은 URL 로 내려받는 기록 도구(`add_candidate` 의 `pdfUrl`: 사람이 「추가」를 누르면 서버가
 * GET 한다). 셸이 있는 종류에 주면 셸이 읽은 것을 URL 쿼리에 실어 허용 도메인 밖으로 내보낼 수 있다. 셸이 있는 종류에는
 * 주지 않는다(`job-kinds.test.ts` 가 검사).
 */
export const SERVER_FETCH_TOOLS: readonly ResearchToolName[] = ['add_candidate'];

/** 「웹」 대화가 쓰는 기록 도구: 표의 위 줄들에 나온 기록 도구 전부 + 실험 제안. */
const CHAT_TOOLS: readonly ResearchToolName[] = [
  'save_paper_analysis',
  'save_comparison',
  'save_positioning',
  'set_comparison_axes',
  'add_candidate',
  'record_finding',
  'add_todo',
  'set_stage',
  'propose_experiment',
  // 답이 끝나면 진행 에이전트에게 넘어간다. 핵심 주장과 기준을 바꾸는 일은 거기서 사람의 승인을 받는다
  'start_work',
  'record_decision',
  'find_papers',
  'find_records',
];

/** 「실행」 대화의 기록 도구: 「웹」의 것에서 서버가 URL 을 받아오는 도구를 뺀 것. */
const CHAT_RUN_TOOLS: readonly ResearchToolName[] = CHAT_TOOLS.filter((t) => !SERVER_FETCH_TOOLS.includes(t));

export const KINDS: Readonly<Record<JobKind, KindSpec>> = {
  OVERVIEW: spec('OVERVIEW', READ, ['set_stage', 'add_todo'], { writesResearchMd: true }),
  ANALYZE: spec('ANALYZE', READ, ['save_paper_analysis', 'record_finding']),
  COMPARE: spec('COMPARE', READ, ['set_comparison_axes', 'save_comparison', 'save_positioning', 'record_finding'], {
    // 근거마다 원문 문장을 PDF 에서 찾는다
    timeoutMs: 60 * MINUTE,
  }),
  // 비교한 세션과 다른 세션이 원문만 보고 검증한다. 해석의 옳고 그름을 가리는 일이라 모델을 낮추지 않는다
  VERIFY: spec('VERIFY', READ, ['save_verification'], { model: 'opus' }),
  CLAIM_CHECK: spec('CLAIM_CHECK', READ, ['find_papers', 'save_claim_check'], { timeoutMs: 30 * MINUTE }),
  SEARCH: spec('SEARCH', [...WEB, ...READ], ['add_candidate'], { timeoutMs: 40 * MINUTE }),
  // 대화는 연구하면서 폴더 안 파일(코드, 노트, 원고)을 고친다(2026-12-13 사용자 결정). 차례마다 모드를 고른다:
  // 「웹」(CHAT)은 웹 도구, 셸 없음. 「실행」(CHAT_RUN)은 샌드박스 셸, 웹 없음. 두 모드가 같은 대화 세션을 이어 쓴다
  CHAT: spec('CHAT', [...READ, ...EDIT, ...WEB], CHAT_TOOLS, {
    denyEdits: [...APP_MANAGED_EDITS, ...AUTORUN_EDITS, ...NO_SHELL_EDITS],
    permissionMode: 'acceptEdits',
    timeoutMs: 30 * MINUTE,
    session: 'project',
  }),
  CHAT_RUN: spec('CHAT_RUN', [...READ, ...EDIT, ...SHELL], CHAT_RUN_TOOLS, {
    denyEdits: [...APP_MANAGED_EDITS, ...AUTORUN_EDITS],
    shellDenyWrites: [...APP_MANAGED_DIRS, ...AUTORUN_PATHS],
    permissionMode: 'acceptEdits',
    timeoutMs: 30 * MINUTE,
    session: 'project',
  }),
  EXP_PLAN: spec('EXP_PLAN', READ, ['find_papers', 'find_records', 'propose_experiment'], { session: 'experiment' }),
  // 실험 실행은 experiments/ 의 그 실험 폴더에 코드와 결과를 쓴다 — 앱 관리 자리는 막지 않는다
  EXP_RUN: spec('EXP_RUN', [...READ, ...EDIT, ...SHELL], ['record_experiment_result', 'record_finding'], {
    denyEdits: AUTORUN_EDITS,
    shellDenyWrites: AUTORUN_PATHS,
    permissionMode: 'acceptEdits',
    timeoutMs: 120 * MINUTE,
    session: 'experiment',
  }),
  // 실행한 세션과 다른 세션이 결론을 뺀 사본에서 다시 계산한다. 사본에도 쓰지 못하고 임시 폴더에서만 계산한다
  EXP_VERIFY: spec('EXP_VERIFY', [...READ, ...SHELL], ['save_experiment_check'], {
    shellDenyWrites: ['.'],
    timeoutMs: 40 * MINUTE,
    model: 'opus',
  }),
  STATUS: spec('STATUS', READ, ['set_stage', 'add_todo', 'record_finding']),
  // 「새 연구 시작하기」: 후보를 내고 초안을 쓸 뿐이다. 고르는 것과 파일을 만드는 것은 사람의 요청을 받은 서버가 한다
  CLAIMS: spec('CLAIMS', [...WEB, ...READ], ['propose_claims'], { session: 'setup' }),
  DIRECTION: spec('DIRECTION', READ, ['save_direction'], { session: 'setup' }),
};

/**
 * 기동 때 치우는 실행 임시 폴더의 나이(`run-temp.ts` 의 `sweepStaleRunTempDirs`). 샌드박스 작업의 가장 긴 상한에 10분을
 * 더한다: 그보다 오래된 폴더는 어느 인스턴스의 도는 실행 것도 아니다.
 */
export const STALE_RUN_TEMP_MS = Math.max(...SANDBOX_KINDS.map((k) => KINDS[k].timeoutMs)) + 10 * MINUTE;

/** 표의 한 줄. 샌드박스 여부는 {@link SANDBOX_KINDS} 한 곳에서 정한다. */
function spec(
  kind: JobKind,
  builtins: readonly string[],
  researchTools: readonly ResearchToolName[],
  extra: Partial<Omit<KindSpec, 'kind' | 'sandbox'>> = {},
): KindSpec {
  return {
    kind,
    builtins,
    researchTools,
    writesResearchMd: false,
    denyEdits: [],
    shellDenyWrites: [],
    permissionMode: 'dontAsk',
    timeoutMs: 20 * MINUTE,
    session: 'new',
    ...extra,
    sandbox: isSandboxKind(kind),
  };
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
 * `acceptEdits` 는 폴더 안의 `mkdir`, `rm`, `mv`, `cp`, `sed` 같은 셸 명령도 자동 승인하지만, 금지 규칙이 먼저라
 * `Bash` 를 막은 작업(`CHAT`)에서는 돌지 않는다. 샌드박스 작업(셸이 있는 작업)은 웹 도구를 막는다 — 네트워크는
 * 샌드박스의 허용 도메인으로만 나간다. 편집을 막는 경로(`denyEdits`)를 더한다.
 */
export function disallowedTools(spec: KindSpec): string[] {
  const out = ['NotebookEdit'];
  if (!spec.builtins.includes('Bash')) {
    out.push('Bash');
  }
  if (spec.sandbox) {
    out.push(...WEB);
  }
  return [...out, ...spec.denyEdits];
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
  /** 샌드박스 작업(`CHAT_RUN`, `EXP_RUN`)의 허용 도메인. */
  readonly allowedDomains: readonly string[];
  /** 샌드박스 작업이 셸에 더 여는 홈 경로(프로젝트 설정, `cleanShellReadPaths` 로 고른 것). */
  readonly shellReads?: readonly string[];
  /**
   * 샌드박스 셸이 읽지도 쓰지도 못하게 더 막는 절대 경로(`denyRead`, `denyWrite`). 설정된 플랫폼 알림 폴더
   * (`FORGESTEAD_RUN_DIR`)를 넣는다. 홈 밖에 두면 홈 전체 금지(`~/`)가 덮지 않기 때문이다.
   */
  readonly shellDenyPaths?: readonly string[];
  readonly signal?: AbortSignal;
  readonly onActivity?: Listener;
}

/**
 * 종류별 인자. 샌드박스 종류는 그 실행만의 임시 폴더(`run-temp.ts` 의 `makeRunTempDir`)를 `tempDir` 로 꼭 받아
 * `CLAUDE_CODE_TMPDIR` 로 넘긴다. 다른 종류는 받지 않는다. 종류가 합집합(`JobKind`)이면 타입이 가리지 못하므로
 * `requestFor` 가 실행 때 한 번 더 본다.
 */
export type RequestArgsFor<K extends JobKind> = RequestArgs &
  (K extends SandboxKind ? { readonly tempDir: string } : { readonly tempDir?: null });

/**
 * 셸 쓰기 금지의 절대 경로: 프로젝트 폴더의 등록한 경로와 실제 경로(다르면) 각각에 그 자리를 붙인다. 폴더 경로는 그 안
 * 전부와 폴더 자체(옮기기, 지우기)를 막는다. macOS 는 대소문자를 가리지 않아 `Experiments/` 꼴도 같은 폴더다(smoke 가 잰다).
 */
export function sandboxDenyWrite(root: string, rels: readonly string[]): string[] {
  return projectRoots(root).flatMap((r) => rels.map((rel) => join(r, rel)));
}

/** 작업 종류와 인자로 실행기 요청을 만든다. 샌드박스 종류에 `tempDir` 가 없으면 던진다. */
export function requestFor<K extends JobKind>(kind: K, args: RequestArgsFor<K>): ClaudeRunRequest {
  const s = KINDS[kind];
  const tempDir = (args as RequestArgs & { readonly tempDir?: string | null }).tempDir ?? null;
  if (s.sandbox && tempDir === null) {
    throw new TypeError(`${kind} 는 샌드박스에서 돌아 그 실행만의 임시 폴더(tempDir)가 필요합니다.`);
  }
  // 알림 폴더가 링크 아래(macOS 의 /var -> /private/var 등)여도 막히게 적은 경로와 실제 경로를 함께 넣는다
  const denyPaths = (args.shellDenyPaths ?? []).flatMap((p) => projectRoots(p));
  return {
    cwd: args.cwd,
    prompt: args.prompt,
    resumeSessionId: s.session === 'new' ? null : args.resumeSessionId,
    model: s.model ?? args.model,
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
          filesystem: {
            denyRead: [...SANDBOX_DENY_READ, ...denyPaths],
            allowRead: sandboxAllowRead(args.cwd, args.shellReads ?? []),
            denyWrite: [...sandboxDenyWrite(args.cwd, s.shellDenyWrites), ...denyPaths],
          },
        }
      : null,
    timeoutMs: s.timeoutMs,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    ...(s.sandbox && tempDir !== null ? { extraEnv: { [CLAUDE_TMPDIR_ENV]: tempDir, [GIT_CONFIG_ENV]: runGitConfigPath(tempDir) } } : {}),
    ...(args.signal === undefined ? {} : { signal: args.signal }),
    ...(args.onActivity === undefined ? {} : { onActivity: args.onActivity }),
  };
}
