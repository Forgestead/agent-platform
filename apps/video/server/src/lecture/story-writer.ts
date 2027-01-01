import { ClaudeRunError, type ClaudeRunRequest, type RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';

import { AUDIENCE_FIXES_MAX, type AudienceFinding, type Story, type StoryDraft } from '../api/story.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { audienceRequest, storyRequest } from '../jobs/kinds.ts';
import { type AudienceResult, createAudienceServer, createStoryServer } from '../tools/story-tools.ts';
import { AUDIENCE_RULES, audiencePrompt, storyFixPrompt, storyPrompt } from './story-prompt.ts';

export interface StoryWriterOptions {
  readonly row: EpisodeRow;
  readonly ctx: JobContext;
  readonly runClaude: RunClaude;
  readonly charsPerSec: number;
  /** 이야기를 짜는 쪽의 시스템 덧붙임(노트, 편 목록, 지난 성과). 시청자에게는 주지 않는다. */
  readonly append: string;
  readonly base: Pick<ClaudeRunRequest, 'cwd'> & { readonly model: string | null; readonly effort: string | null };
}

/** 이야기를 짜고, 새 세션의 시청자가 나갈 것 같다고 한 곳을 정한 횟수까지 고친다. 대본과 화면은 이 뒤에 쓴다. */
export async function writeStory(o: StoryWriterOptions): Promise<Story> {
  o.ctx.emit('INFO', '이야기를 짭니다: 질문, 답, 설명 순서');
  let draft = await compose(o, storyPrompt(o.row));
  const fixed: AudienceFinding[] = [];
  for (let round = 0; ; round++) {
    o.ctx.emit('INFO', '시청자 입장에서 지루한 곳을 찾습니다.');
    const seen = await watch(o, draft);
    if (seen === null) {
      return { ...draft, audience: null };
    }
    if (seen.findings.length === 0 || round === AUDIENCE_FIXES_MAX) {
      return { ...draft, audience: { ...seen, fixed } };
    }
    o.ctx.emit('INFO', `지루한 곳 ${seen.findings.length}군데를 고칩니다.`);
    draft = await compose(o, storyFixPrompt(o.row, draft, seen.findings));
    fixed.push(...seen.findings);
  }
}

async function compose(o: StoryWriterOptions, prompt: string): Promise<StoryDraft> {
  let draft: StoryDraft | null = null;
  const run = await o.runClaude(
    storyRequest({
      ...o.base,
      prompt,
      appendSystemPrompt: o.append,
      server: createStoryServer({ targetSec: o.row.targetSec, charsPerSec: o.charsPerSec, save: (d) => (draft = d) }),
      signal: o.ctx.signal,
      onActivity: o.ctx.emit,
      web: o.row.note !== null,
    }),
  );
  o.ctx.noteRun(run);
  if (draft === null) {
    throw new Error('Claude 가 save_story 로 이야기를 남기지 않고 끝났습니다.');
  }
  return draft;
}

/** 점검을 끝내지 못해도 이야기는 있으니 그대로 이어 간다. 중단과 사용량 한도는 작업을 멈춘다. */
async function watch(o: StoryWriterOptions, draft: StoryDraft): Promise<AudienceResult | null> {
  let result: AudienceResult | null = null;
  try {
    const run = await o.runClaude(
      audienceRequest({
        ...o.base,
        prompt: audiencePrompt(draft),
        appendSystemPrompt: AUDIENCE_RULES,
        server: createAudienceServer(draft, (r) => (result = r)),
        signal: o.ctx.signal,
        onActivity: o.ctx.emit,
      }),
    );
    o.ctx.noteRun(run);
  } catch (e) {
    if (o.ctx.signal.aborted || !(e instanceof ClaudeRunError)) {
      throw e;
    }
    o.ctx.noteRun(e.run);
  }
  if (result === null) {
    o.ctx.emit('INFO', '시청자 점검을 끝내지 못했습니다. 점검 없이 이어 갑니다.');
  }
  return result;
}
