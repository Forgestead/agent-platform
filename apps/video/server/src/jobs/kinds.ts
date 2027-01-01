import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { inWorkDir } from '@forgestead/agent-core/claude/path-rules.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { Listener } from '@forgestead/agent-core/claude/types.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import type { JobKind, StageName } from '../api/stage-data.ts';
import { CHAT_SERVER, CHAT_TOOLS, chatToolName } from '../tools/chat-tools.ts';
import { CHECK_SERVER, CHECK_TOOL } from '../tools/check-tools.ts';
import { IDEA_SERVER, IDEA_TOOL } from '../tools/idea-tools.ts';
import { KIT_SERVER, KIT_TOOL } from '../tools/kit-tools.ts';
import { LECTURE_SERVER, type LectureToolName, lectureToolName } from '../tools/lecture-tools.ts';
import { NAME_SERVER, NAME_TOOL } from '../tools/name-tools.ts';
import { REVIEW_SERVER, REVIEW_TOOL } from '../tools/review-tools.ts';
import { SHORT_SERVER, SHORT_TOOL } from '../tools/short-tools.ts';
import { AUDIENCE_SERVER, AUDIENCE_TOOL, STORY_SERVER, STORY_TOOL } from '../tools/story-tools.ts';
import { toolName, VIDEO_SERVER, type VideoToolName } from '../tools/video-tools.ts';
import { scopeOf } from './views.ts';

/**
 * 작업 종류 -> 실행기 요청(설계 6.3 표).
 *
 * | 작업 | 도구 | 상한 | 세션 |
 * |---|---|---|---|
 * | MATERIAL 자료 분석 | 읽기, save_material_notes | 20분 | 자료마다 새 세션 |
 * | PLAN 기획 | 읽기, 웹 검색·읽기, save_plan, ask_question | 30분 | 프로젝트의 단계 세션 |
 * | SCRIPT 대본 | 읽기, save_script, ask_question | 30분 | 단계 세션 |
 * | SCENES 장면 | 읽기, save_scenes, ask_question | 30분 | 단계 세션 |
 * | CHECK 내용 검증 | 읽기, save_check(`checkRequest`) | 30분 | 새 세션(쓴 세션과 잇지 않는다) |
 * | REVIEW 영상 검증 | 읽기, save_review(`reviewRequest`) | 30분 | 새 세션(정지 화면을 Read 로 본다) |
 * | PUBLISH 공개 준비 | 읽기, save_publish_kit(`kitRequest`) | 20분 | 새 세션 |
 * | SHORT 쇼츠 | 읽기, save_short(`shortRequest`) | 20분 | 새 세션 |
 * | NAMES 재생목록 이름 | save_playlist_names(`nameRequest`) | 5분 | 새 세션 |
 * | IDEAS 주제 후보 | 웹 검색·읽기, save_ideas(`ideaRequest`) | 20분 | 새 세션, 프로젝트 없음 |
 * | REVISE 다시 하기 | 그 단계와 같음 | 같음 | 단계 세션 |
 *
 * 모든 작업이 `dontAsk`(허용 목록 밖은 거부)이고, 셸·파일 쓰기 도구는 허용하지 않고 금지 목록에도 넣는다.
 * 읽기는 작업 디렉터리(프로젝트 폴더) 안으로 한정한다(`READ_RULES`). 무응답 상한은 모두 10분이다.
 */

const MINUTE = 60_000;

/**
 * 읽기 도구는 작업 디렉터리(프로젝트 폴더) 안으로 묶은 규칙으로만 허용한다(core `inWorkDir`, `Read(./**)` 꼴).
 * 이름만 적으면(`Read`) 어느 경로든 읽혀서, 자료 속 지시문에 끌려 다른 프로젝트나 홈의 파일을 읽고 웹 읽기로 내보낼 수
 * 있다. 밖의 경로는 `dontAsk` 에서 거부된다(Claude Code 2.1.346 실측: 안의 Read, Glob, Grep 은 되고, 밖의 절대 경로는
 * 셋 다 거부).
 */
export const READ_RULES: readonly string[] = inWorkDir('Read', 'Glob', 'Grep');
export const WEB_TOOLS = ['WebSearch', 'WebFetch'] as const;
/** 셸·파일 쓰기 도구. 어떤 작업도 허용하지 않고, 금지 목록에 적어 둔다(금지가 허용보다 우선 — core). `PowerShell` 은 core 기본 금지. */
export const WRITE_TOOLS = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit'] as const;

export const IDLE_TIMEOUT_MS = 10 * MINUTE;
export const STAGE_TIMEOUT_MS = 30 * MINUTE;
export const MATERIAL_TIMEOUT_MS = 20 * MINUTE;

export interface JobSpec {
  /** 이 작업의 맞춤 도구(서버에 싣고 허용한다). */
  readonly tools: readonly VideoToolName[];
  /** 웹 검색·읽기를 허용한다. */
  readonly web: boolean;
  readonly timeoutMs: number;
  /** `new`: 새 세션, `stage`: 프로젝트의 단계 세션을 이어 쓴다. */
  readonly session: 'new' | 'stage';
}

const STAGE_SPECS: Readonly<Record<StageName, JobSpec>> = {
  PLAN: { tools: ['save_plan', 'ask_question'], web: true, timeoutMs: STAGE_TIMEOUT_MS, session: 'stage' },
  SCRIPT: { tools: ['save_script', 'ask_question'], web: false, timeoutMs: STAGE_TIMEOUT_MS, session: 'stage' },
  SCENES: { tools: ['save_scenes', 'ask_question'], web: false, timeoutMs: STAGE_TIMEOUT_MS, session: 'stage' },
};

const MATERIAL_SPEC: JobSpec = { tools: ['save_material_notes'], web: false, timeoutMs: MATERIAL_TIMEOUT_MS, session: 'new' };

/** 작업 종류의 표. 다시 하기는 그 단계의 표를 따른다. */
export function specFor(kind: JobKind, stage: StageName | null): JobSpec {
  if (kind === 'MATERIAL') {
    return MATERIAL_SPEC;
  }
  const s = kind === 'REVISE' ? stage : kind;
  if (s === null) {
    throw new Error('다시 하기 작업에 단계가 없습니다.');
  }
  if (!(s in STAGE_SPECS)) {
    throw new Error(
      `${kind} 작업은 이 표에 없다(lectureRequest, checkRequest, reviewRequest, kitRequest, shortRequest, ideaRequest, chatRequest).`,
    );
  }
  return STAGE_SPECS[s as StageName];
}

export function allowedToolsOf(spec: JobSpec): string[] {
  return [...READ_RULES, ...(spec.web ? WEB_TOOLS : []), ...spec.tools.map(toolName)];
}

export interface RequestParts {
  readonly cwd: string;
  readonly prompt: string;
  readonly appendSystemPrompt: string;
  readonly resumeSessionId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly server: McpSdkServerConfigWithInstance;
  readonly signal: AbortSignal;
  readonly onActivity: Listener;
}

export function buildRequest(spec: JobSpec, parts: RequestParts): ClaudeRunRequest {
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: parts.resumeSessionId,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: allowedToolsOf(spec),
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [VIDEO_SERVER]: parts.server },
    timeoutMs: spec.timeoutMs,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}

const STAGE_KINDS: readonly JobKind[] = ['PLAN', 'SCRIPT', 'SCENES', 'REVISE'];

/** 프로젝트의 단계 세션: 기획·대본·장면·다시 하기 작업 중 세션이 남은 가장 최근 것(지금 작업은 뺀다). */
export function stageSessionOf(jobs: JobStore, projectId: number, exceptJobId: number): string | null {
  const found = jobs.list({ scope: scopeOf(projectId), kinds: STAGE_KINDS }).find((j) => j.id !== exceptJobId && j.sessionId !== null);
  return found?.sessionId ?? null;
}

/**
 * 강의 영상 작업(설계 `docs/specs/2026-12-21-lecture-video.md`). 모두 새 세션이고, 아래에 적은 도구만 쓴다.
 *
 * | 작업 | 도구 | 상한 |
 * |---|---|---|
 * | TOPICS 주제 나누기 | 읽기, save_topics | 30분 |
 * | EPISODE 이야기(노트로 쓰는 편) | 읽기, save_story(`storyRequest`) | 20분 |
 * | EPISODE 시청자 점검 | save_audience 만(`audienceRequest`) | 20분 |
 * | EPISODE 편 대본, 화면 | 읽기, preview_scene, save_episode_visual | 40분 |
 */
export const LECTURE_SPECS = {
  TOPICS: { tools: ['save_topics'], timeoutMs: STAGE_TIMEOUT_MS },
  EPISODE: { tools: ['preview_scene', 'save_episode_visual'], timeoutMs: 40 * MINUTE },
} as const satisfies Record<string, { tools: readonly LectureToolName[]; timeoutMs: number }>;

export function lectureRequest(kind: keyof typeof LECTURE_SPECS, parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  const spec = LECTURE_SPECS[kind];
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: null,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: [...READ_RULES, ...spec.tools.map(lectureToolName)],
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [LECTURE_SERVER]: parts.server },
    timeoutMs: spec.timeoutMs,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}

/** `web`: 사람이 주제만 적은 영상은 자료가 없어 웹에서 사실을 찾고 대조한다. */
type WebParts = Omit<RequestParts, 'resumeSessionId'> & { readonly web?: boolean };

/** 편 작업(`EPISODE`)의 첫 부분: 대본과 화면을 쓰기 전에 노트를 읽고 이야기를 짠다. */
export function storyRequest({ web = false, ...parts }: WebParts): ClaudeRunRequest {
  return {
    ...kitRequest(parts),
    allowedTools: [...READ_RULES, ...(web ? WEB_TOOLS : []), STORY_TOOL],
    mcpServers: { [STORY_SERVER]: parts.server },
  };
}

/** 이야기의 시청자 점검. 노트를 보면 처음 보는 사람이 아니게 되므로 읽기 도구를 주지 않는다. */
export function audienceRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return { ...kitRequest(parts), allowedTools: [AUDIENCE_TOOL], mcpServers: { [AUDIENCE_SERVER]: parts.server } };
}

/** 내용 검증(`CHECK`): 대본을 쓴 세션과 다른 새 세션. 읽기와 `save_check` 만 쓴다(근거는 사람이 넣은 것뿐이라, 주제만 적은 영상이 아니면 웹도 주지 않는다). */
export function checkRequest({ web = false, ...parts }: WebParts): ClaudeRunRequest {
  const request = verifyRequest(parts, CHECK_SERVER, CHECK_TOOL);
  return web ? { ...request, allowedTools: [...(request.allowedTools ?? []), ...WEB_TOOLS] } : request;
}

/** 영상 검증(`REVIEW`): 화면을 짠 세션과 다른 새 세션이 프로젝트 폴더의 정지 화면을 읽고 `save_review` 로 남긴다. */
export function reviewRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return verifyRequest(parts, REVIEW_SERVER, REVIEW_TOOL);
}

function verifyRequest(parts: Omit<RequestParts, 'resumeSessionId'>, server: string, tool: string): ClaudeRunRequest {
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: null,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: [...READ_RULES, tool],
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [server]: parts.server },
    timeoutMs: STAGE_TIMEOUT_MS,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}

/** 공개 준비(`PUBLISH`): 만든 영상의 대본을 프롬프트로 받고, 읽기와 `save_publish_kit` 만 쓴다. */
export function kitRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: null,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: [...READ_RULES, KIT_TOOL],
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [KIT_SERVER]: parts.server },
    timeoutMs: 20 * MINUTE,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}

/** 쇼츠(`SHORT`): 본편의 장면을 프롬프트로 받고, 읽기와 `save_short` 만 쓴다(저장하기 전에 서버가 세로로 찍어 본다). */
export function shortRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return { ...kitRequest(parts), allowedTools: [...READ_RULES, SHORT_TOOL], mcpServers: { [SHORT_SERVER]: parts.server } };
}

/** 주제 후보 찾기(`IDEAS`): 프로젝트에 속하지 않아 읽을 파일이 없다. 웹과 `save_ideas` 만 쓴다. */
export function ideaRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: null,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: [...WEB_TOOLS, IDEA_TOOL],
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [IDEA_SERVER]: parts.server },
    timeoutMs: 20 * MINUTE,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}

/** 재생목록 이름 추천(`NAMES`): 영상의 제목만 보고 짓는다. `save_playlist_names` 만 쓴다. */
export function nameRequest(parts: Omit<RequestParts, 'resumeSessionId'>): ClaudeRunRequest {
  return { ...ideaRequest(parts), allowedTools: [NAME_TOOL], mcpServers: { [NAME_SERVER]: parts.server }, timeoutMs: 5 * MINUTE };
}

export const CHAT_TIMEOUT_MS = 20 * MINUTE;

/**
 * 프로젝트 채팅(`CHAT`): 채팅 세션을 이어 쓰고, 읽기와 채팅 도구(`chat-tools.ts`: 읽기 둘, 부분 수정 넷, 기다리기)만 쓴다.
 * 웹은 주지 않는다. 승인, 영상 만들기, 유튜브 올리기, 중단은 도구가 없다(사람이 단추로 한다).
 */
export function chatRequest(parts: RequestParts): ClaudeRunRequest {
  return {
    cwd: parts.cwd,
    prompt: parts.prompt,
    resumeSessionId: parts.resumeSessionId,
    model: parts.model,
    effort: parts.effort,
    permissionMode: 'dontAsk',
    allowedTools: [...READ_RULES, ...CHAT_TOOLS.map(chatToolName)],
    disallowedTools: [...WRITE_TOOLS],
    appendSystemPrompt: parts.appendSystemPrompt,
    mcpServers: { [CHAT_SERVER]: parts.server },
    timeoutMs: CHAT_TIMEOUT_MS,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    signal: parts.signal,
    onActivity: parts.onActivity,
  };
}
