import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { entryStep, steps } from '../src/api/flow.ts';
import type { EpisodeView } from '../src/api/lecture.ts';
import type { StageData, StageName } from '../src/api/stage-data.ts';
import type { TopicView } from '../src/api/topic.ts';
import type { ProjectSummary } from '../src/api/types.ts';
import type { RenderOptions } from '../src/render/render-episode.ts';
import { findFfmpeg } from '../src/render/tools-locate.ts';
import { timeScript } from '../src/stage/reading-time.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { samplePlan } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client, ORIGIN } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };
const SAY = '가'.repeat(140);
const SCRIPT = timeScript([
  { id: 'intro', name: '도입', seconds: 20, narration: SAY, onScreenText: '첫 화면' },
  { id: 'body', name: '본론', seconds: 40, narration: SAY + SAY, onScreenText: '표' },
]);

/** 가짜 Claude: 화면 설계 저장 도구를 받으면 대본 길이만큼의 화면을 기록한다. */
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  if (req.allowedTools.includes(lectureToolName('save_episode_visual'))) {
    const beats = [SAY, SAY, SAY].map((say, i) => ({ say, show: i === 0 ? ['b'] : [] }));
    const elements = [{ id: 'b', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }];
    const out = await tools.call(lectureToolName('save_episode_visual'), {
      title: '영상 기획',
      scenes: [{ id: 'intro', heading: '도입', elements, beats }],
    });
    if (out.isError) {
      throw new Error(`저장 실패: ${JSON.stringify(out)}`);
    }
  }
}

function setup(over: Parameters<typeof harness>[0] = {}): RenderOptions[] {
  const calls: RenderOptions[] = [];
  const renderEpisode = (o: RenderOptions) => {
    calls.push(o);
    return Promise.resolve({ seconds: 61, overflow: [], frames: 1, captured: 1, segments: { made: 1, total: 1 } } as never);
  };
  h = harness({ respond: behave, env, renderEpisode, ...over });
  return calls;
}

/** 대본까지 저장한 프로젝트(대본은 승인 전). 작업 줄은 시험이 켠다. */
function scripted(): { id: number; scriptId: number } {
  const p = h.projects.create('소개 영상');
  h.assets.writeBrief(p.id, 'a.md', '설명');
  h.stages.approve(p.id, 'PLAN', saveStage(p.id, 'PLAN', samplePlan()));
  finishActive(p.id);
  return { id: p.id, scriptId: saveStage(p.id, 'SCRIPT', SCRIPT) };
}

/** 그 단계의 작업이 판을 저장하고 끝난 것처럼 만든다. */
function saveStage(id: number, stage: StageName, data: StageData): number {
  const job = h.stages.run(id, stage);
  const row = h.stages.save(id, stage, job.id, data);
  finishActive(id);
  return row.id;
}

function finishActive(id: number): void {
  for (const job of h.jobs.list({ scope: String(id), statuses: ['QUEUED', 'RUNNING'] })) {
    h.jobs.finish(job.id, 'DONE');
  }
}

const summary = (id: number): ProjectSummary => h.projects.summary(h.projects.get(id));

describe('제작 방식', () => {
  test('고르기 전에 대본을 승인하면 기다린다. 「AI 제작」을 고르면 화면 구성과 렌더까지 간다', async () => {
    const renders = setup();
    const { id, scriptId } = scripted();
    h.start();
    expect(h.stages.approve(id, 'SCRIPT', scriptId).next).toBeNull();
    expect(steps(summary(id)).map((s) => [s.label, s.state, s.note])).toContainEqual(['제작', 'wait', '방식 선택']);
    expect(entryStep(summary(id)).key).toBe('finish');

    const res = await client(h).json('PUT', `/api/projects/${id}/production`, { production: 'AI' });
    expect(res.status).toBe(200);
    await h.queue.idle();
    const made = h.episodes.scriptEpisode(id)!;
    expect(made).toMatchObject({ title: '영상 기획', source: 'SCRIPT', status: 'RENDERED', videoSec: 61, scriptVersion: 1 });
    expect(renders[0]!.cover).toEqual({ title: '영상 기획', series: null, look: 'ocean', music: 'pulse' });
    const run = h.runner.requests.find((c) => c.allowedTools.includes(lectureToolName('save_episode_visual')))!;
    expect(run.appendSystemPrompt).toContain(SAY);
    expect(steps(summary(id)).map((s) => s.label)).toEqual(['자료', '기획', '대본', '제작', '공개 준비', '업로드']);
    expect(entryStep(summary(id)).key).toBe('publish');
  });

  test('먼저 고르면 대본 승인이 그 작업을 이어 넣고, 대본을 고쳐 다시 승인하면 새 대본으로 다시 만든다', async () => {
    const renders = setup();
    const { id, scriptId } = scripted();
    h.start();
    h.projects.setProduction(id, 'AI');
    expect(h.stages.approve(id, 'SCRIPT', scriptId).next?.kind).toBe('EPISODE');
    await h.queue.idle();
    const second = h.stages.editScript(id, scriptId, [{ ...SCRIPT.sections[0]!, onScreenText: '새 화면' }, SCRIPT.sections[1]!], 7).id;
    expect(h.stages.approve(id, 'SCRIPT', second).next?.kind).toBe('EPISODE');
    await h.queue.idle();
    expect(h.episodes.list(id)).toHaveLength(1);
    expect(h.episodes.scriptEpisode(id)).toMatchObject({ status: 'RENDERED', scriptVersion: 2 });
    expect(renders).toHaveLength(2);
  });

  test('「직접 촬영」은 장면을 만들고, 그 단계가 흐름에 보인다', async () => {
    setup();
    const { id, scriptId } = scripted();
    h.stages.approve(id, 'SCRIPT', scriptId);
    const res = await client(h).json('PUT', `/api/projects/${id}/production`, { production: 'SHOOT' });
    expect(((await res.json()) as { job: { kind: string } }).job.kind).toBe('SCENES');
    expect(steps(summary(id)).map((s) => s.label)).toEqual(['자료', '기획', '대본', '장면', '제작', '공개 준비', '업로드']);
    // 이미 만드는 중이면 또 넣지 않는다
    const again = await client(h).json('PUT', `/api/projects/${id}/production`, { production: 'SHOOT' });
    expect(((await again.json()) as { job: unknown }).job).toBeNull();
  });

  test('영상을 만드는 중에는 방식을 바꾸지 못하고, 모르는 방식은 거절한다', async () => {
    setup();
    const { id, scriptId } = scripted();
    h.projects.setProduction(id, 'AI');
    h.stages.approve(id, 'SCRIPT', scriptId);
    expect((await client(h).json('PUT', `/api/projects/${id}/production`, { production: 'SHOOT' })).status).toBe(409);
    expect(h.projects.get(id).production).toBe('AI');
    expect((await client(h).json('PUT', `/api/projects/${id}/production`, { production: 'X' })).status).toBe(400);
  });

  test('업로드하지 않고 마치면 끝난 것으로 보고, 다시 열 수 있다', async () => {
    setup();
    const { id, scriptId } = scripted();
    h.stages.approve(id, 'SCRIPT', scriptId);
    expect((await client(h).json('PUT', `/api/projects/${id}/closed`, { closed: true })).status).toBe(200);
    expect(steps(summary(id)).at(-1)).toMatchObject({ state: 'done', note: '업로드 없이 완료', lock: null });
    h.projects.setClosed(id, false);
    expect(summary(id).closed).toBe(false);
  });

  test('0.26.0 앞에 장면까지 승인한 프로젝트는 직접 촬영으로 마친 것으로 본다', () => {
    setup();
    const { id, scriptId } = scripted();
    h.stages.approve(id, 'SCRIPT', scriptId);
    h.stages.approve(id, 'SCENES', saveStage(id, 'SCENES', { scenes: [], totalSec: 0 }));
    expect(summary(id)).toMatchObject({ production: 'SHOOT', closed: true });
  });
});

const ffmpeg = findFfmpeg(null);

describe('완성 파일 넣기', () => {
  test('MP4, MOV, WEBM 이 아니거나 비었거나 대본 승인 전이면 받지 않는다', async () => {
    setup();
    const { id, scriptId } = scripted();
    const begin = (name: string, size: number) => client(h).json('POST', `/api/projects/${id}/own-video`, { episodeId: null, name, size });
    expect((await begin('a.mp4', 10)).status).toBe(409);
    h.stages.approve(id, 'SCRIPT', scriptId);
    expect((await begin('a.avi', 10)).status).toBe(400);
    expect((await begin('a.mp4', 0)).status).toBe(400);
    expect((await begin('a.mp4', 10)).status).toBe(201);
  });

  test.skipIf(ffmpeg === null)('조각으로 받아 길이와 첫 그림을 뽑고, 만든 영상과 같은 길로 간다', async () => {
    setup({ env: {} });
    const { id, scriptId } = scripted();
    h.stages.approve(id, 'SCRIPT', scriptId);
    const dir = mkdtempSync(join(tmpdir(), 'own-video-'));
    try {
      const source = join(dir, 'made.mp4');
      const made = Bun.spawnSync([ffmpeg!, '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x180:r=10', source]);
      expect(made.exitCode).toBe(0);
      const bytes = new Uint8Array(readFileSync(source));
      const c = client(h);
      const put = (upload: string, offset: number, body: Uint8Array<ArrayBuffer>) =>
        c.handler(new Request(`${BASE}/api/own-videos/${upload}?offset=${offset}`, { method: 'PUT', headers: { Origin: ORIGIN }, body }));
      const start = await c.json('POST', `/api/projects/${id}/own-video`, { episodeId: null, name: '완성.MP4', size: bytes.length });
      const { uploadId } = (await start.json()) as { uploadId: string };
      const half = Math.floor(bytes.length / 2);
      expect((await put(uploadId, half, bytes.slice(half))).status).toBe(409); // 앞 조각이 없다
      expect(await (await put(uploadId, 0, bytes.slice(0, half))).json()).toEqual({ received: half });
      expect((await c.json('POST', `/api/own-videos/${uploadId}/finish`)).status).toBe(409); // 덜 받았다
      expect(await (await put(uploadId, half, bytes.slice(half))).json()).toEqual({ received: bytes.length });
      const done = await c.json('POST', `/api/own-videos/${uploadId}/finish`);
      expect(done.status).toBe(200);
      const view = (await done.json()) as EpisodeView;
      expect(view).toMatchObject({ source: 'SCRIPT', ownVideo: true, status: 'RENDERED', visual: null });
      expect(view.videoSec).toBeCloseTo(2, 0);
      expect(view.videoUrl).toEndWith('/own.mp4');
      expect((await c.get(view.videoUrl!)).status).toBe(200);
      expect((await c.get(view.posterUrl!)).headers.get('content-type')).toContain('image/png');
      expect(readdirSync(join(h.projects.dirOf(id), 'outputs', 'uploads'))).toEqual([]);
      expect(summary(id).script).toMatchObject({ id: view.id, ownVideo: true });
      expect(steps(summary(id)).find((s) => s.key === 'publish')!.lock).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.skipIf(ffmpeg === null)('영상이 아닌 파일은 거절하고 편을 만들지 않는다', async () => {
    setup({ env: {} });
    const { id, scriptId } = scripted();
    h.stages.approve(id, 'SCRIPT', scriptId);
    const { uploadId } = h.ownVideos.start(id, { episodeId: null, name: 'a.mp4', size: 5 });
    await h.ownVideos.append(uploadId, 0, new TextEncoder().encode('hello'));
    await expect(h.ownVideos.finish(uploadId)).rejects.toThrow('읽을 수 없는');
    expect(h.episodes.list(id)).toEqual([]);
  });
});

describe('주제 후보', () => {
  test('더하고 고치고 지운다. 프로젝트로 만들면 목록에서 빠지고 메모가 설명 파일이 된다', async () => {
    setup();
    const c = client(h);
    const list = async () => (await (await c.get('/api/topics')).json()) as TopicView[];
    expect((await c.json('POST', '/api/topics', { title: ' ', note: '' })).status).toBe(400);
    expect((await c.json('POST', '/api/topics', { title: 'RAID 비교', note: '' })).status).toBe(201);
    expect((await c.json('POST', '/api/topics', { title: '버릴 것', note: '' })).status).toBe(201);
    const [drop, keep] = await list();
    expect((await c.json('DELETE', `/api/topics/${drop!.id}`)).status).toBe(200);
    expect((await c.json('PUT', `/api/topics/${keep!.id}`, { title: 'RAID 비교', note: '0과 1의 차이' })).status).toBe(200);
    expect(await list()).toMatchObject([{ title: 'RAID 비교', note: '0과 1의 차이', source: 'PERSON' }]);

    const made = await c.json('POST', '/api/projects', { name: 'RAID 영상', topicId: keep!.id });
    expect(made.status).toBe(201);
    const { project } = (await made.json()) as { project: { id: number } };
    const [brief] = h.assets.list(project.id, 'BRIEF');
    expect(h.assets.briefText(brief!)).toBe('# RAID 비교\n\n0과 1의 차이\n');
    expect(await list()).toEqual([]);
    expect((await c.json('POST', '/api/projects', { name: '또', topicId: keep!.id })).status).toBe(409);
  });
});
