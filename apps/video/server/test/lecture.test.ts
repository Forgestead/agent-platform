import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { READ_RULES, WRITE_TOOLS } from '../src/jobs/kinds.ts';
import type { RenderOptions } from '../src/render/render-episode.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

/** 시험 환경: 렌더 작업이 바깥 프로그램을 찾게 있는 파일(이 Bun)을 브라우저와 ffmpeg 자리에 준다. */
const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };

const TOPICS = {
  episodes: [
    { title: 'RAID의 큰 그림', goal: '왜 디스크를 묶는지 안다.', covers: ['0. 이번 주 큰 그림'], targetSec: 180 },
    { title: 'RAID-0 Striping', goal: '줄무늬 배치와 주소 계산을 안다.', covers: ['4. RAID-0'], targetSec: 180 },
  ],
};

/** 목표 180초에 맞는 내레이션(초당 7자 -> 1260자 안팎). */
function visual(title: string) {
  const say = '가'.repeat(126);
  return {
    title,
    scenes: [
      {
        id: 'intro',
        heading: '시작',
        elements: [{ id: 'b', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }],
        beats: Array.from({ length: 10 }, (_, i) => ({ say, show: i === 0 ? ['b'] : [] })),
      },
    ],
  };
}

/** 가짜 Claude: 작업에 준 도구를 보고 그 저장 도구를 부른다. */
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  if (req.allowedTools.includes(lectureToolName('save_topics'))) {
    await tools.call(lectureToolName('save_topics'), TOPICS);
  } else if (req.allowedTools.includes(lectureToolName('save_episode_visual'))) {
    const title = /「(.+?)」/.exec(req.prompt)?.[1] ?? '편';
    const out = await tools.call(lectureToolName('save_episode_visual'), visual(title));
    if (out.isError) {
      throw new Error(`저장 실패: ${JSON.stringify(out)}`);
    }
  }
}

function rendered(): { calls: RenderOptions[]; fn: (o: RenderOptions) => Promise<never> } {
  const calls: RenderOptions[] = [];
  return {
    calls,
    fn: (o) => {
      calls.push(o);
      return Promise.resolve({ seconds: 181.5, overflow: [], frames: 10, captured: 5, segments: { made: 1, total: 2 } } as never);
    },
  };
}

function lectureProject(h: Harness): number {
  const p = h.projects.create('AI 데이터 시스템 3주차', { category: 'LECTURE' });
  h.assets.writeBrief(p.id, '03-raid.md', '# RAID\n\n## 0. 이번 주 큰 그림\n\n## 4. RAID-0');
  return p.id;
}

describe('강의 영상: 노트에서 영상까지', () => {
  test('승인 단계를 끄면(기본) 주제 나누기 -> 편마다 대본, 화면 -> 렌더까지 멈추지 않고 간다', async () => {
    const r = rendered();
    h = harness({ start: true, respond: behave, env, renderEpisode: r.fn });
    const id = lectureProject(h);
    h.episodes.startTopics(id);
    await h.queue.idle();
    const list = h.episodes.list(id);
    expect(list.map((e) => [e.number, e.title, e.status])).toEqual([
      [1, 'RAID의 큰 그림', 'RENDERED'],
      [2, 'RAID-0 Striping', 'RENDERED'],
    ]);
    expect(list[0]!.videoSec).toBe(181.5);
    const STYLE = { look: 'ocean', music: 'pulse' } as const;
    expect(r.calls.map((c) => c.cover)).toEqual([
      { title: 'RAID의 큰 그림', series: 'AI 데이터 시스템 3주차', part: '1편', ...STYLE },
      { title: 'RAID-0 Striping', series: 'AI 데이터 시스템 3주차', part: '2편', ...STYLE },
    ]);
    expect(r.calls[0]!.outDir).toEndWith('outputs/episodes/1');
    const view = h.episodes.view(list[0]!);
    expect(view.videoUrl).toBe(`/api/projects/${id}/files/outputs/episodes/1/episode.mp4`);
    expect(view.narrationChars).toBe(1260);
  });

  test('주제 승인과 대본 승인을 켜면 그 자리에서 멈추고, 승인하면 이어 간다', async () => {
    const r = rendered();
    h = harness({ start: true, respond: behave, env, renderEpisode: r.fn });
    const id = lectureProject(h);
    h.projects.setLectureSettings(id, { approveTopics: true, approveScripts: true });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(h.episodes.list(id).map((e) => e.status)).toEqual(['PLANNED', 'PLANNED']);
    h.episodes.writeAll(id);
    await h.queue.idle();
    expect(h.episodes.list(id).map((e) => e.status)).toEqual(['WRITTEN', 'WRITTEN']);
    expect(r.calls).toHaveLength(0);
    h.episodes.render(h.episodes.list(id)[1]!.id);
    await h.queue.idle();
    expect(h.episodes.list(id).map((e) => e.status)).toEqual(['WRITTEN', 'RENDERED']);
  });

  test('작업 요청: 새 세션, 읽기와 그 작업의 도구만, 쓰기 금지, 노트와 화면 설계 안내를 싣는다', async () => {
    h = harness({ start: true, respond: behave, env, renderEpisode: rendered().fn });
    const id = lectureProject(h);
    h.projects.setLectureSettings(id, { approveScripts: true, checkContent: false, checkVideo: false });
    h.episodes.startTopics(id);
    await h.queue.idle();
    const topics = h.runner.requests[0];
    const episodes = h.runner.requests.filter((r) => r.allowedTools.includes(lectureToolName('save_episode_visual')));
    expect([...topics!.allowedTools]).toEqual([...READ_RULES, 'mcp__lecture__save_topics']);
    expect([...topics!.disallowedTools!]).toEqual([...WRITE_TOOLS]);
    expect(topics!.permissionMode).toBe('dontAsk');
    expect(topics!.resumeSessionId ?? null).toBeNull();
    expect(topics!.appendSystemPrompt).toContain('## 0. 이번 주 큰 그림');
    expect(topics!.appendSystemPrompt).not.toContain('화면 설계 언어');
    expect(episodes).toHaveLength(2);
    expect([...episodes[0]!.allowedTools]).toEqual([...READ_RULES, 'mcp__lecture__preview_scene', 'mcp__lecture__save_episode_visual']);
    expect(episodes[0]!.appendSystemPrompt).toContain('화면 설계 언어');
    expect(episodes[0]!.appendSystemPrompt).toContain('# 편 목록');
    expect(episodes[0]!.timeoutMs).toBe(40 * 60_000);
  });

  test('저장 도구가 수정할 것을 돌려준다: 없는 참조, 목표에서 크게 벗어난 길이', async () => {
    let outcome: unknown = null;
    h = harness({
      start: true,
      env,
      renderEpisode: rendered().fn,
      respond: async (req, tools) => {
        if (req.allowedTools.includes(lectureToolName('save_topics'))) {
          await tools.call(lectureToolName('save_topics'), TOPICS);
          return;
        }
        const bad = visual('짧음');
        bad.scenes[0]!.beats = [{ say: '짧은 말.', show: ['nope'] }];
        outcome = await tools.call(lectureToolName('save_episode_visual'), bad);
      },
    });
    const id = lectureProject(h);
    h.episodes.startTopics(id);
    await h.queue.idle();
    const text = JSON.stringify(outcome);
    expect(text).toContain('없는 요소 nope');
    expect(text).toContain('목표 3분의');
    const list = h.episodes.list(id);
    expect(list.map((e) => e.status)).toEqual(['FAILED', 'FAILED']);
    expect(list[0]!.error).toContain('save_episode_visual');
  });

  test('노트가 없거나 강의 작업이 돌면 시작을 거절하고, 화면 설계가 있으면 주제를 다시 나누지 않는다', async () => {
    h = harness({ start: true, respond: behave, env, renderEpisode: rendered().fn });
    const empty = h.projects.create('빈 강의', { category: 'LECTURE' });
    expect(() => h.episodes.startTopics(empty.id)).toThrow('정리 노트');
    const id = lectureProject(h);
    h.episodes.startTopics(id);
    expect(() => h.episodes.startTopics(id)).toThrow('실행 중입니다');
    await h.queue.idle();
    expect(() => h.episodes.startTopics(id)).toThrow('다시 나눌 수 없습니다');
  });

  test('렌더가 실패하면 편에 이유를 남기고, 다시 만들 수 있다', async () => {
    let fail = true;
    h = harness({
      start: true,
      respond: behave,
      env,
      renderEpisode: () => (fail ? Promise.reject(new Error('ffmpeg가 멈췄습니다')) : rendered().fn({} as RenderOptions)),
    });
    const id = lectureProject(h);
    h.episodes.startTopics(id);
    await h.queue.idle();
    const first = h.episodes.list(id)[0]!;
    expect(first.status).toBe('FAILED');
    expect(first.error).toContain('ffmpeg가 멈췄습니다');
    expect(first.visual).not.toBeNull();
    fail = false;
    h.episodes.render(first.id);
    await h.queue.idle();
    expect(h.episodes.get(first.id).status).toBe('RENDERED');
  });
});
