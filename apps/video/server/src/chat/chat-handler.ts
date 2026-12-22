import { resumeOrRestart } from '@forgestead/agent-core/claude/resume.ts';
import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext, JobQueue } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { ChatChange } from '../api/chat.ts';
import type { AppConfig } from '../config/config.ts';
import { chatRequest } from '../jobs/kinds.ts';
import { CHAT_KIND } from '../jobs/lanes.ts';
import { createChatServer } from '../tools/chat-tools.ts';
import { chatPrompt, type ChatPromptDeps, chatSystemAppend } from './chat-prompt.ts';
import type { ChatInput, ChatResult, ChatService } from './chat-service.ts';

export interface ChatHandlerDeps extends ChatPromptDeps {
  readonly config: AppConfig;
  readonly chat: ChatService;
  readonly runClaude: RunClaude;
  /** 사용량 한도: 다른 작업의 줄도 멈춘다(채팅 줄은 그것을 따라 멈춘다). */
  readonly pauseAll: (until: Date, reason: string) => void;
}

export function registerChatHandler(queue: JobQueue, deps: ChatHandlerDeps): void {
  queue.handle(CHAT_KIND, (job, ctx) => chatJob(deps, job, ctx));
}

async function chatJob(deps: ChatHandlerDeps, job: Job, ctx: JobContext): Promise<ChatResult> {
  const projectId = Number(job.scope);
  const changes: ChatChange[] = [];
  const editedEpisodes = new Set<number>();
  const append = chatSystemAppend(deps, projectId);
  try {
    const run = await resumeOrRestart(
      deps.chat.session(projectId, job.id),
      (session) =>
        deps.runClaude(
          chatRequest({
            cwd: deps.projects.dirOf(projectId),
            prompt: chatPrompt(job.input as ChatInput),
            appendSystemPrompt: append,
            resumeSessionId: session,
            model: deps.config.model,
            effort: deps.config.effort,
            server: createChatServer({
              projectId,
              jobId: job.id,
              projects: deps.projects,
              assets: deps.assets,
              stages: deps.stages,
              episodes: deps.episodes,
              waitFor: (jobId) => deps.chat.waitFor(projectId, job.id, jobId).title,
              onChange: (change) => {
                merge(changes, change);
                ctx.emit('INFO', `고침: ${change.label} (${change.items.join(', ')})`);
              },
              editedEpisodes,
            }),
            signal: ctx.signal,
            onActivity: ctx.emit,
          }),
        ),
      { signal: ctx.signal, onRestart: () => ctx.emit('INFO', '이어 쓸 채팅 세션이 없어 새 세션으로 시작합니다.') },
    );
    ctx.noteRun(run);
    return { text: run.text, changes };
  } catch (e) {
    if (e instanceof UsageLimitError) {
      deps.pauseAll(e.until, e.message);
    }
    throw e;
  } finally {
    // 여러 번 고쳐도 영상은 차례가 끝날 때 한 번만 다시 만든다. 중단했으면 사람이 단추로 만든다
    if (!ctx.signal.aborted) {
      editedEpisodes.forEach((id) => deps.episodes.afterChatEdit(id));
    }
  }
}

/** 같은 것을 여러 번 고쳤으면 한 줄로 모은다. */
function merge(changes: ChatChange[], change: ChatChange): void {
  const at = changes.findIndex((c) => c.label === change.label);
  if (at < 0) {
    changes.push(change);
  } else {
    changes[at] = { ...change, items: [...new Set([...changes[at]!.items, ...change.items])] };
  }
}
