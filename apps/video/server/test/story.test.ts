import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { EpisodeView } from '../src/api/lecture.ts';
import { type AudienceFinding, classOrderTitle, plainSentences } from '../src/api/story.ts';
import { READ_RULES, WRITE_TOOLS } from '../src/jobs/kinds.ts';
import { CHECK_TOOL } from '../src/tools/check-tools.ts';
import { KIT_TOOL } from '../src/tools/kit-tools.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { AUDIENCE_TOOL, STORY_TOOL } from '../src/tools/story-tools.ts';
import { fakeStory, type Harness, harness, type HarnessOptions, type Respond } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };
const VISUAL = lectureToolName('save_episode_visual');
const TOPICS = lectureToolName('save_topics');

const respond: Respond = async (req, tools) => {
  if (req.allowedTools.includes(TOPICS)) {
    await tools.call(TOPICS, { episodes: [{ title: '임시 제목', goal: '안다.', covers: ['1. 램'], targetSec: 180 }] });
  } else if (req.allowedTools.includes(VISUAL)) {
    const title = /- title 은 「(.+?)」 그대로/.exec(req.prompt)?.[1] ?? '고친 제목';
    const elements = [{ id: 'b', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }];
    const beats = Array.from({ length: 10 }, (_, i) => ({ say: '가'.repeat(126), show: i === 0 ? ['b'] : [] }));
    const out = await tools.call(VISUAL, { title, scenes: [{ id: 'intro', heading: '시작', elements, beats }] });
    expect(out.isError ?? false).toBe(false);
  }
};

const FINDING: AudienceFinding = {
  part: 'build',
  quote: 'build 말말말',
  kind: 'SLOW',
  reason: '같은 말이 이어진다.',
  suggestion: '장면으로 바꾼다.',
};
const complain: Respond = async (_req, tools) => {
  await tools.call(AUDIENCE_TOOL, { summary: '중간에 나갈 것 같습니다.', findings: [FINDING] });
};

function setup(options: HarnessOptions = {}): number {
  const renderEpisode = () =>
    Promise.resolve({ seconds: 181, overflow: [], frames: 1, captured: 1, segments: { made: 1, total: 1 } } as never);
  h = harness({ start: true, respond, env, renderEpisode, ...options });
  const p = h.projects.create('인프라', { category: 'LECTURE' });
  h.assets.writeBrief(p.id, 'ram.md', '## 1. 램\n\n노트에만 있는 말');
  return p.id;
}

const only = (id: number) => h.episodes.view(h.episodes.list(id)[0]!);
const requests = (tool: string): ClaudeRunRequest[] => h.runner.requests.filter((r) => r.allowedTools.includes(tool));
const run = async (id: number) => {
  h.episodes.startTopics(id);
  await h.queue.idle();
};

describe('이야기와 시청자 점검', () => {
  test('이야기를 먼저 짜고, 그 제목과 말로 대본을 쓴다', async () => {
    const id = setup();
    await run(id);
    const [story] = requests(STORY_TOOL);
    expect([...story!.allowedTools]).toEqual([...READ_RULES, STORY_TOOL]);
    expect([...story!.disallowedTools!]).toEqual([...WRITE_TOOLS]);
    expect(story!.appendSystemPrompt).toContain('노트에만 있는 말');
    const order = h.runner.requests.map((r) => r.allowedTools.at(-1));
    expect(order.slice(0, 4)).toEqual([TOPICS, STORY_TOOL, AUDIENCE_TOOL, VISUAL]);
    const [write] = requests(VISUAL);
    expect(write!.prompt).toContain('title 은 「임시 제목」 그대로');
    expect(write!.prompt).toContain('turn 말말');
    expect(only(id)).toMatchObject({
      status: 'RENDERED',
      story: { question: '왜 그럴까?', audience: { findings: [], fixed: [] } },
    });
    expect(only(id).story).not.toHaveProperty('parts');
  });

  test('시청자는 새 세션이고, 노트와 읽기 도구와 짠 사람의 의도를 받지 않는다', async () => {
    const id = setup();
    await run(id);
    const [seen] = requests(AUDIENCE_TOOL);
    expect([...seen!.allowedTools]).toEqual([AUDIENCE_TOOL]);
    expect(seen!.resumeSessionId ?? null).toBeNull();
    const all = `${seen!.appendSystemPrompt}${seen!.prompt}`;
    for (const hidden of ['노트에만 있는 말', '왜 그럴까?', '사실은 반대다.']) {
      expect(all).not.toContain(hidden);
    }
    expect(seen!.prompt).toContain('hook 말말');
  });

  test('반전은 없어도 되고, 없으면 대본에 싣지 않는다', async () => {
    const id = setup({ story: (req, tools) => fakeStory(req, tools, null) });
    await run(id);
    expect(only(id)).toMatchObject({ status: 'RENDERED', story: { twist: null } });
    expect(requests(VISUAL)[0]!.prompt).not.toContain('- 반전:');
  });

  test('지루한 곳을 반영해 고치고, 지적이 없어지면 멈춘다', async () => {
    let round = 0;
    const id = setup({
      audience: async (req, tools) =>
        round++ === 0 ? complain(req, tools) : void (await tools.call(AUDIENCE_TOOL, { summary: '좋습니다.', findings: [] })),
    });
    await run(id);
    expect(requests(STORY_TOOL)).toHaveLength(2);
    expect(requests(STORY_TOOL)[1]!.prompt).toContain(FINDING.suggestion);
    expect(only(id).story!.audience).toEqual({ summary: '좋습니다.', findings: [], fixed: [FINDING] });
  });

  test('두 번 고쳐도 남은 지적은 보이고, 대본은 이어 간다', async () => {
    const id = setup({ audience: complain });
    await run(id);
    expect([requests(STORY_TOOL).length, requests(AUDIENCE_TOOL).length]).toEqual([3, 3]);
    expect(only(id)).toMatchObject({ status: 'RENDERED', story: { audience: { findings: [FINDING] } } });
    expect(only(id).story!.audience!.fixed).toHaveLength(2);
  });

  test('시청자 점검이 결과 없이 끝나도 대본은 이어 간다', async () => {
    const id = setup({ audience: () => {} });
    await run(id);
    expect(only(id)).toMatchObject({ status: 'RENDERED', story: { audience: null } });
  });

  test('도구가 거절한다: 주차 제목, 너무 짧은 말, 없는 글을 옮긴 지적', async () => {
    const errors: string[] = [];
    const call = async (tools: FakeTools, name: string, args: Record<string, unknown>) => {
      const out = await tools.call(name, args);
      errors.push(out.isError === true ? JSON.stringify(out) : 'ok');
    };
    const id = setup({
      respond: async (req, tools) => {
        if (req.allowedTools.includes(TOPICS)) {
          await call(tools, TOPICS, { episodes: [{ title: '1주차 램', goal: '안다.', covers: ['1. 램'], targetSec: 180 }] });
        }
        await respond(req, tools);
      },
      story: async (req, tools) => {
        await call(tools, STORY_TOOL, {
          question: '왜?',
          twist: '반대.',
          answer: '답.',
          titles: ['2주차 정리', '둘', '셋'].map((title) => ({ title, why: '이유' })),
          parts: ['a', 'b', 'c', 'd'].map((id) => ({ id, show: '그림', say: '짧다.' })),
        });
        await fakeStory(req, tools);
      },
      audience: async (_req, tools) => {
        await call(tools, AUDIENCE_TOOL, { summary: '봤다.', findings: [{ ...FINDING, quote: '없는 글' }] });
        await tools.call(AUDIENCE_TOOL, { summary: '봤다.', findings: [] });
      },
    });
    await run(id);
    expect(errors[0]).toContain('1주차 램');
    expect(errors[1]).toContain('2주차 정리');
    expect(errors[1]).toContain('읽는 시간');
    expect(errors[1]).toContain('존댓말로 바꾸세요: a 「짧다.」');
    expect(errors[2]).toContain('없는 글');
    expect(only(id).status).toBe('RENDERED');
  });

  test('화면을 쓰다 실패하면 짜 둔 이야기로 다시 쓰고, 다 쓴 뒤 다시 쓰면 새로 짠다', async () => {
    let fail = true;
    const id = setup({
      respond: async (req, tools) => {
        if (req.allowedTools.includes(VISUAL) && fail) {
          return;
        }
        await respond(req, tools);
      },
    });
    await run(id);
    expect(only(id)).toMatchObject({ status: 'FAILED', visual: null, story: { question: '왜 그럴까?' } });
    fail = false;
    h.episodes.write(only(id).id);
    await h.queue.idle();
    expect(only(id).status).toBe('RENDERED');
    expect(requests(STORY_TOOL)).toHaveLength(1);
    h.episodes.write(only(id).id);
    await h.queue.idle();
    expect(requests(STORY_TOOL)).toHaveLength(2);
  });

  test('정한 제목을 공개 준비의 첫 후보로 이어 쓴다', async () => {
    const id = setup();
    await run(id);
    h.episodes.prepare(only(id).id);
    await h.queue.idle();
    const [kit] = requests(KIT_TOOL);
    expect(kit!.prompt).toContain('첫 제목은 「임시 제목」 그대로');
    expect(kit!.prompt).toContain('둘째 이야기 제목');
  });
});

describe('만든 사람의 경험(선택)', () => {
  test('적으면 이야기, 대본, 내용 검증에 실리고, 비우면 지어내지 말라고 한다', async () => {
    const id = setup();
    h.projects.setLectureSettings(id, { approveTopics: true });
    await run(id);
    const http = client(h);
    const put = (text: string) => http.json('PUT', `/api/episodes/${only(id).id}/experience`, { text });
    const saved = async (text: string) => ((await (await put(text)).json()) as EpisodeView).experience;
    expect(await saved(' 램을 16GB 꽂고 겪었다 ')).toBe('램을 16GB 꽂고 겪었다');
    expect((await put('가'.repeat(501))).status).toBe(400);
    h.episodes.writeAll(id);
    await h.queue.idle();
    expect(requests(STORY_TOOL)[0]!.prompt).toContain('램을 16GB 꽂고 겪었다');
    expect(requests(VISUAL)[0]!.prompt).toContain('램을 16GB 꽂고 겪었다');
    expect(requests(CHECK_TOOL)[0]!.appendSystemPrompt).toContain('램을 16GB 꽂고 겪었다');
    expect(requests(AUDIENCE_TOOL)[0]!.prompt).not.toContain('램을 16GB 꽂고 겪었다');
    expect(await saved('  ')).toBeNull();
    h.episodes.write(only(id).id);
    await h.queue.idle();
    expect(requests(STORY_TOOL)[1]!.prompt).toContain('지어내지 않는다');
  });
});

test('수업의 차례로 지은 제목을 가린다', () => {
  expect(['1주차 램', '2 주 차 정리', 'AI 시스템 3강', '4강. 저장장치'].filter(classOrderTitle)).toHaveLength(4);
  expect(['램 32GB인데 왜 안 될까?', '3강력한 이유', '디스크 2개를 묶으면'].filter(classOrderTitle)).toEqual([]);
});

test('존댓말이 아닌 문장을 가린다', () => {
  expect(plainSentences('코어를 늘렸다. 그런데 빨라지지 않는다! 길이 좁다')).toEqual([
    '코어를 늘렸다.',
    '그런데 빨라지지 않는다!',
    '길이 좁다',
  ]);
  expect(plainSentences('빨라질까요? 아닙니다. 길이 좁죠. 0.5배입니다! 더 빠른 칩, 그게 답일까요?')).toEqual([]);
});
