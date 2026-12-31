import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { ReviewFinding } from '../src/api/review.ts';
import type { EpisodeVisual } from '../src/api/visual.ts';
import { READ_RULES } from '../src/jobs/kinds.ts';
import { writesEpisode } from '../src/jobs/pace.ts';
import type { RenderOptions } from '../src/render/render-episode.ts';
import { repairProblems } from '../src/review/review-prompt.ts';
import { shellStatus } from '../src/shell/status.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { REVIEW_TOOL } from '../src/tools/review-tools.ts';
import { fakeInspect, type Harness, harness, type Respond } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };
const SAVE = lectureToolName('save_episode_visual');
const isRepair = (req: ClaudeRunRequest) => req.prompt.includes('영상 검증의 지적');
const answers: string[] = [];

/** 가짜 Claude: 장면 둘. 영상 검증의 지적을 받으면 첫 장면의 상자를 옮긴다(`label` 이면 글도 바꾼다). */
const writer = (label = false): Respond => {
  let moved = 0;
  return async (req, tools) => {
    if (req.allowedTools.includes(lectureToolName('save_topics'))) {
      const topic = { title: 'RAID-0', goal: '줄무늬를 안다.', covers: ['4. RAID-0'], targetSec: 180 };
      await tools.call(lectureToolName('save_topics'), { episodes: [topic] });
    } else if (req.allowedTools.includes(SAVE)) {
      moved += isRepair(req) ? 1 : 0;
      const scene = (id: string, x: number) => ({
        id,
        heading: id,
        elements: [{ id: 'b', kind: 'box', at: [x, 2], size: [4, 1.5], label: label && moved > 0 && id === 'one' ? '새 글' : '상자' }],
        beats: Array.from({ length: 5 }, (_, i) => ({ say: '가'.repeat(120), show: i === 0 ? ['b'] : [] })),
      });
      answers.push(JSON.stringify(await tools.call(SAVE, { title: 'RAID-0', scenes: [scene('one', 2 + moved), scene('two', 2)] })));
    }
  };
};

const seenOf = (req: ClaudeRunRequest) => [...req.prompt.matchAll(/^## 장면 ([^:\n]+)/gm)].map((m) => ({ scene: m[1]!, what: '상자' }));
const BAD = { scene: 'one', beat: 2, kind: 'OVERLAP', reason: '글이 겹친다.', suggestion: '상자를 옮긴다.' } as const;
const OPINION = { scene: null, text: '첫 장면이 느리다.' };

/** 앞에서부터 `times` 번 지적하는 검증자. */
function reviewer(times: number) {
  const seen: string[][] = [];
  const review = async (req: ClaudeRunRequest, tools: FakeTools) => {
    seen.push(seenOf(req).map((s) => s.scene));
    const findings = seen.length <= times ? [BAD] : [];
    await tools.call(REVIEW_TOOL, { summary: '모두 봤습니다.', seen: seenOf(req), findings, opinions: [OPINION] });
  };
  return { review, seen };
}

async function run(options: Parameters<typeof harness>[0] = {}, settings: Parameters<Harness['projects']['setLectureSettings']>[1] = {}) {
  const renders: RenderOptions[] = [];
  answers.length = 0;
  h = harness({
    start: true,
    respond: writer(),
    env,
    renderEpisode: (o) => {
      renders.push(o);
      return Promise.resolve({ seconds: 181, overflow: [], frames: 1, captured: 1, segments: { made: 1, total: 1 } } as never);
    },
    ...options,
  });
  const p = h.projects.create('3주차', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, settings);
  h.assets.writeBrief(p.id, 'raid.md', '## 4. RAID-0\n\n줄무늬');
  h.episodes.startTopics(p.id);
  await h.queue.idle();
  return { id: p.id, renders };
}

const kinds = (id: number) =>
  h.jobs
    .list({ scope: String(id) })
    .map((j) => j.kind)
    .reverse();
const only = (id: number) => h.episodes.view(h.episodes.list(id)[0]!);
const turns = () => shellStatus(h).turns.map((t) => t.ask);

describe('영상 검증', () => {
  test('지적을 반영하고 고친 장면만 다시 본 뒤 영상을 만든다. 글이 그대로면 내용은 다시 검증하지 않는다', async () => {
    const { review, seen } = reviewer(1);
    const { id, renders } = await run({ review });
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'REVIEW', 'EPISODE', 'REVIEW', 'RENDER']);
    expect(seen).toEqual([['one', 'two'], ['one']]);
    expect(renders).toHaveLength(1);
    expect(renders[0]!.visual.scenes[0]!.elements[0]).toMatchObject({ at: [3, 2] });
    expect(only(id)).toMatchObject({
      status: 'RENDERED',
      check: { status: 'PASSED' },
      review: { status: 'PASSED', findings: [], fixed: [BAD], opinions: [OPINION] },
    });
    expect(turns()).toEqual([]);

    const req = h.runner.requests.find((r) => r.allowedTools.includes(REVIEW_TOOL))!;
    expect([...req.allowedTools]).toEqual([...READ_RULES, REVIEW_TOOL]);
    expect(req).toMatchObject({ permissionMode: 'dontAsk', resumeSessionId: null });
    expect(req.prompt).toContain('outputs/episodes/1/review/one-1.jpg');
    expect(h.runner.requests.find(isRepair)!.prompt).toContain('outputs/episodes/1/review/one-2.jpg');
    // 고쳐 쓰는 것은 새 편으로 세지 않는다
    expect(h.jobs.list({ kinds: ['EPISODE'] }).filter(writesEpisode)).toHaveLength(1);
  });

  test('화면의 글을 바꿔 고쳤으면 내용부터 다시 검증한다', async () => {
    const { id } = await run({ respond: writer(true), review: reviewer(1).review });
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'REVIEW', 'EPISODE', 'CHECK', 'REVIEW', 'RENDER']);
    expect(only(id).review).toMatchObject({ status: 'PASSED', fixed: [BAD] });
  });

  test('두 번 고쳐도 남으면 영상은 만들고 사람에게 묻는다. 그대로 두거나 골라서 반영한다', async () => {
    const { id, renders } = await run({ review: reviewer(99).review });
    expect(kinds(id).filter((k) => k === 'REVIEW')).toHaveLength(3);
    expect(renders).toHaveLength(1);
    const ep = only(id);
    expect(ep).toMatchObject({ status: 'RENDERED', review: { status: 'FOUND' } });
    expect(ep.review!.findings[0]!.still).toBe(`/api/projects/${id}/files/outputs/episodes/1/review/one-2.jpg?v=${ep.review!.id}`);
    expect(ep.review!.fixed).toHaveLength(2);
    expect(turns()).toEqual(['영상 검증 결과 확인']);
    expect(h.projects.summary(h.projects.get(id)).lecture.checksWaiting).toBe(1);

    const http = client(h);
    expect((await http.json('POST', `/api/episodes/${ep.id}/review/fix`, { findings: [4] })).status).toBe(409);
    expect((await http.json('POST', `/api/episodes/${ep.id}/review/fix`, { findings: [0] })).status).toBe(202);
    await h.queue.idle();
    // 사람이 고른 반영은 한 번으로 끝난다
    expect(kinds(id).slice(-3)).toEqual(['EPISODE', 'REVIEW', 'RENDER']);
    expect(turns()).toEqual(['영상 검증 결과 확인']);

    expect((await http.json('POST', `/api/episodes/${ep.id}/review/accept`, {})).status).toBe(200);
    expect(only(id)).toMatchObject({ status: 'RENDERED', review: { status: 'ACCEPTED' } });
    expect(turns()).toEqual([]);
    expect((await http.json('POST', `/api/episodes/${ep.id}/review/accept`, {})).status).toBe(409);
  });

  test('지적이 남은 영상은 저절로 업로드하지 않고, 그대로 두면 업로드한다', async () => {
    const { id } = await run({ review: reviewer(99).review }, { checkVideo: false, approvePublish: false });
    h.youtube.connected = () => true;
    h.projects.setLectureSettings(id, { checkVideo: true });
    h.episodes.make(only(id).id);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'RENDERED', review: { status: 'FOUND' } });
    expect(kinds(id)).not.toContain('UPLOAD');
    h.episodes.acceptReview(only(id).id);
    expect(kinds(id).at(-1)).toBe('PUBLISH');
    await h.queue.idle();
  });

  test('프로그램이 잰 지적은 에이전트가 적지 않아도 남고, 소리 크기는 저절로 고치지 않는다', async () => {
    const loud: ReviewFinding = { scene: null, beat: null, kind: 'LEVEL', reason: '작다', suggestion: '듣는다', still: null };
    const { id, renders } = await run({ inspectEpisode: async (o) => ({ ...(await fakeInspect(o)), findings: [loud] }) });
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'REVIEW', 'RENDER']);
    expect(only(id).review).toMatchObject({ status: 'FOUND', findings: [loud] });
    expect(renders).toHaveLength(1);
  });

  test('보지 않은 장면이 있거나 없는 박자를 적으면 받지 않는다. 끝내 남기지 않으면 영상을 만들지 않고 이유를 남긴다', async () => {
    const out: string[] = [];
    const { id, renders } = await run({
      review: async (_req, tools) => {
        const seen = [{ scene: 'one', what: '상자' }];
        out.push(JSON.stringify(await tools.call(REVIEW_TOOL, { summary: '봤다', seen, findings: [{ ...BAD, beat: 9 }], opinions: [] })));
      },
    });
    expect(out[0]).toContain('보지 않은 장면이 있습니다');
    expect(out[0]).toContain('박자 9');
    expect(renders).toHaveLength(0);
    expect(only(id)).toMatchObject({ status: 'WRITTEN', error: null, review: { status: 'FAILED' } });
    expect(turns()).toEqual(['영상 검증 결과 확인']);
    // 그대로 만들라고 하면 다시 묻지 않는다
    h.episodes.make(only(id).id);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'RENDERED', review: { status: 'ACCEPTED' } });
    expect(turns()).toEqual([]);
  });

  test('끄면 검증하지 않는다. 켠 뒤 다시 만들면 검증부터 하고, 대본 승인을 켰어도 다시 묻지 않는다', async () => {
    const { id, renders } = await run({ review: reviewer(1).review }, { checkVideo: false });
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'RENDER']);
    h.projects.setLectureSettings(id, { checkVideo: true, approveScripts: true });
    expect((await client(h).json('POST', `/api/episodes/${only(id).id}/render`, {})).status).toBe(200);
    expect(only(id).status).toBe('REVIEWING');
    await h.queue.idle();
    expect(kinds(id).slice(4)).toEqual(['REVIEW', 'EPISODE', 'REVIEW', 'RENDER']);
    expect(renders).toHaveLength(2);
  });

  test('채팅이 고친 화면은 검증하되 저절로 고치지 않는다. 검증 중에 고치면 옛 검증을 멈춘다', async () => {
    let started = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    let first = true;
    const { review } = reviewer(99);
    const { id, renders } = await run(
      {
        review: async (req, tools) => {
          if (first) {
            first = false;
            await new Promise((_, reject) => {
              started();
              req.signal?.addEventListener('abort', () => reject(new Error('멈춤')));
            });
          }
          await review(req, tools);
        },
      },
      { checkVideo: false },
    );
    const row = h.episodes.list(id)[0]!;
    h.projects.setLectureSettings(id, { checkVideo: true });
    h.episodes.make(row.id);
    await running;
    h.episodes.editVisual(row.id, row.visual!);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'WRITTEN', review: null });
    h.episodes.afterChatEdit(row.id);
    await h.queue.idle();
    expect(kinds(id).slice(4)).toEqual(['REVIEW', 'REVIEW', 'RENDER']);
    expect(renders).toHaveLength(2);
    expect(only(id).review?.status).toBe('FOUND');
  });

  test('반영하는 작업이 실패하면 지적이 그대로 남는다', async () => {
    const write = writer();
    const { id } = await run({ review: reviewer(1).review, respond: (req, tools) => (isRepair(req) ? undefined : write(req, tools)) });
    expect(only(id)).toMatchObject({ status: 'FAILED', review: { status: 'FOUND', findings: [BAD], fixed: [] } });
  });
});

test('지적을 반영하면서 다른 장면, 내레이션, 장면의 차례를 바꾸지 못한다', () => {
  const beat = (say: string) => ({ say, show: [], focus: [], hide: [] });
  const scene = (id: string, ...says: string[]) => ({ id, heading: null, elements: [], beats: says.map(beat) });
  const visual = (...scenes: ReturnType<typeof scene>[]) => ({ title: '제목', scenes }) as unknown as EpisodeVisual;
  const findings: ReviewFinding[] = [{ ...BAD, still: null }];
  const before = visual(scene('one', '가 나', '다'), scene('two', '라'));
  expect(repairProblems(before, visual(scene('one', '가 나다'), scene('two', '라')), findings)).toEqual([]);
  expect(repairProblems(before, visual(scene('one', '가 나'), scene('two', '라')), findings)[0]).toContain('one 의 내레이션');
  expect(repairProblems(before, visual(scene('one', '가 나', '다'), scene('two', '마')), findings)[0]).toContain('two 는 지적이 없으니');
  expect(repairProblems(before, visual(scene('two', '라'), scene('one', '가 나', '다')), findings)[0]).toContain('one, two');
});
