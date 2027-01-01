import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { ChatTurn } from '../src/api/chat.ts';
import type { ScenesData, ScriptData } from '../src/api/stage-data.ts';
import { READ_RULES, WRITE_TOOLS } from '../src/jobs/kinds.ts';
import { CHAT_KIND } from '../src/jobs/lanes.ts';
import { CHAT_TOOLS, chatToolName } from '../src/tools/chat-tools.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { samplePlan } from './support/fixtures.ts';
import { type Harness, harness, type Respond } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const SCRIPT = [
  { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '제목' },
  { id: 'body', name: '본론', seconds: 45, narration: '본론입니다', onScreenText: '' },
];
const scene = (no: number) => ({
  no,
  seconds: 10,
  visual: `화면 ${no}`,
  narration: '말',
  sources: [],
  shot: 'GRAPHIC',
  note: '',
  sectionId: 'intro',
});

const isChat = (req: ClaudeRunRequest) => req.allowedTools.includes(chatToolName('edit_scenes'));

/** 단계 작업은 기록을 남기고, 채팅은 시험이 준 대로 답한다. */
function respondWith(chat: Respond): Respond {
  return async (req, tools) => {
    const allowed = new Set(req.allowedTools);
    if (isChat(req)) {
      return chat(req, tools);
    }
    if (allowed.has('mcp__video__save_plan')) {
      await tools.call('mcp__video__save_plan', samplePlan() as unknown as Record<string, unknown>);
    } else if (allowed.has('mcp__video__save_script')) {
      await tools.call('mcp__video__save_script', { sections: SCRIPT });
    } else if (allowed.has('mcp__video__save_scenes')) {
      await tools.call('mcp__video__save_scenes', { scenes: [1, 2, 3, 4].map(scene) });
    }
    return { sessionId: 'stage' };
  };
}

async function idle(): Promise<void> {
  await h.queue.idle();
  await h.queue.idle(CHAT_KIND);
  await h.queue.idle();
}

/** 장면 1판까지 나온 프로젝트. */
async function withScenes(chat: Respond): Promise<number> {
  h = harness({ start: true, respond: respondWith(chat) });
  const p = h.projects.create('채팅');
  h.projects.setProduction(p.id, 'SHOOT');
  h.assets.writeBrief(p.id, '설명.md', '# 설명');
  h.stages.run(p.id, 'PLAN');
  await idle();
  for (const stage of ['PLAN', 'SCRIPT'] as const) {
    h.stages.approve(p.id, stage, h.stages.current(p.id, stage)!.id);
    await idle();
  }
  return p.id;
}

const call = async (tools: FakeTools, name: (typeof CHAT_TOOLS)[number], args: Record<string, unknown>) => {
  const out = await tools.call(chatToolName(name), args);
  return { isError: out.isError === true, text: JSON.stringify(out) };
};

describe('채팅으로 묻고 일부만 고치기', () => {
  test('요청: 채팅 도구와 폴더 안 읽기만, 쓰기 금지, 지금 상태를 싣고 채팅 세션을 이어 쓴다', async () => {
    const id = await withScenes(() => ({ sessionId: 'chat-1', text: '장면은 4개입니다.' }));
    h.chat.send(id, '장면 몇 개야?', { screen: 'scenes' });
    await idle();
    h.chat.send(id, '고마워');
    await idle();
    const [first, second] = h.runner.requests.filter(isChat);
    expect([...first!.allowedTools]).toEqual([...READ_RULES, ...CHAT_TOOLS.map(chatToolName)]);
    expect([...first!.disallowedTools!]).toEqual([...WRITE_TOOLS]);
    expect(first!.permissionMode).toBe('dontAsk');
    expect(first!.prompt).toBe('장면 몇 개야?\n\n(사람이 보고 있는 화면: 장면)');
    expect(first!.appendSystemPrompt).toContain('- 장면: v1, 승인 대기');
    expect(first!.resumeSessionId ?? null).toBeNull();
    expect(second!.resumeSessionId).toBe('chat-1');
    const turns = h.chat.turns(id);
    expect(turns.map((t) => [t.message, t.status, t.answer])).toEqual([
      ['장면 몇 개야?', 'DONE', '장면은 4개입니다.'],
      ['고마워', 'DONE', '장면은 4개입니다.'],
    ]);
    // 채팅 세션은 단계 세션과 섞이지 않는다
    h.chat.reset(id);
    h.chat.send(id, '새로');
    await idle();
    expect(h.runner.requests.filter(isChat)[2]!.resumeSessionId ?? null).toBeNull();
  });

  test('3번째 장면만 고치면 나머지는 글자까지 그대로이고 새 판(승인 대기)이 된다. 한 차례의 두 번째 수정은 같은 판에 든다', async () => {
    const id = await withScenes(async (_req, tools) => {
      expect((await call(tools, 'edit_scenes', { edit: [{ no: 3, visual: '칠판 그림' }] })).isError).toBe(false);
      expect((await call(tools, 'edit_scenes', { edit: [{ no: 3, note: '천천히' }] })).isError).toBe(false);
      return { text: '바꿨습니다.' };
    });
    const before = h.stages.current(id, 'SCENES')!;
    h.chat.send(id, '3번째 장면만 칠판 그림으로 바꿔 줘');
    await idle();
    const after = h.stages.current(id, 'SCENES')!;
    expect([after.version, after.status]).toEqual([2, 'DRAFT']);
    const was = (before.data as ScenesData).scenes;
    const now = (after.data as ScenesData).scenes;
    expect(now[2]).toEqual({ ...was[2]!, visual: '칠판 그림', note: '천천히' });
    expect([now[0], now[1], now[3]]).toEqual([was[0], was[1], was[3]]);
    expect(h.stages.authorOf(after)).toBe('chat');
    expect(h.chat.turns(id)[0]!.changes).toEqual([{ label: '장면 v2', items: ['장면 3'], screen: 'scenes' }]);
  });

  test('장면을 빼고 넣으면 번호를 다시 매긴다. 없는 번호와 바뀐 것 없는 수정은 이유를 돌려준다', async () => {
    const out: { isError: boolean; text: string }[] = [];
    const { no: _no, ...added } = scene(9);
    const id = await withScenes(async (_req, tools) => {
      out.push(await call(tools, 'edit_scenes', { edit: [{ no: 9, visual: 'x' }] }));
      out.push(await call(tools, 'edit_scenes', { edit: [{ no: 1, visual: '화면 1' }] }));
      out.push(await call(tools, 'edit_scenes', { remove: [2], insert: [{ after: 4, scene: added }] }));
    });
    h.chat.send(id, '2번 빼고 끝에 하나 더');
    await idle();
    expect(out.map((o) => o.isError)).toEqual([true, true, false]);
    expect(out[0]!.text).toContain('없는 장면 번호: 9');
    expect(out[1]!.text).toContain('바뀐 것이 없습니다');
    const data = h.stages.current(id, 'SCENES')!.data as ScenesData;
    expect(data.scenes.map((s) => [s.no, s.visual])).toEqual([
      [1, '화면 1'],
      [2, '화면 3'],
      [3, '화면 4'],
      [4, '화면 9'],
    ]);
    expect(data.totalSec).toBe(40);
  });

  test('대본의 한 구성만 고치면 읽는 시간을 다시 재고 장면은 낡는다', async () => {
    const id = await withScenes(async (_req, tools) => {
      const r = await call(tools, 'edit_script', { sections: [{ id: 'intro', narration: '가'.repeat(210) }] });
      expect(r.text).toContain('넘침: intro');
    });
    h.chat.send(id, '도입을 길게');
    await idle();
    const [intro, body] = (h.stages.current(id, 'SCRIPT')!.data as ScriptData).sections;
    expect([intro!.readingSec, intro!.overflow, intro!.onScreenText]).toEqual([30, true, '제목']);
    expect(body!.narration).toBe('본론입니다');
    expect(h.stages.current(id, 'SCENES')!.status).toBe('STALE');
  });

  test('한 차례 안에서 사람이 그 판을 승인하면 더 고치지 않는다', async () => {
    let second = '';
    const id = await withScenes(async (_req, tools) => {
      await call(tools, 'edit_scenes', { edit: [{ no: 1, visual: '새 화면' }] });
      h.stages.approve(id, 'SCENES', h.stages.current(id, 'SCENES')!.id);
      const r = await call(tools, 'edit_scenes', { edit: [{ no: 1, visual: '또 새 화면' }] });
      expect(r.isError).toBe(true);
      second = r.text;
    });
    h.chat.send(id, '1번 고쳐');
    await idle();
    expect(second).toContain('사람이 승인했거나');
    expect((h.stages.current(id, 'SCENES')!.data as ScenesData).scenes[0]!.visual).toBe('새 화면');
  });
});

describe('도는 작업과 함께', () => {
  test('다른 작업이 도는 동안에도 답하고, 막힌 수정은 그 작업이 끝나면 저절로 이어 한다', async () => {
    const release = Promise.withResolvers<void>();
    const running = Promise.withResolvers<void>();
    const base = respondWith(async (req, tools) => {
      const r = await call(tools, 'edit_scenes', { edit: [{ no: 1, visual: '이어서 고침' }] });
      if (r.isError) {
        const jobId = Number(/작업 #(\d+)/.exec(r.text)![1]);
        expect(req.appendSystemPrompt).toContain(`- #${jobId} 피드백 반영`);
        expect((await call(tools, 'continue_after_job', { jobId })).isError).toBe(false);
        return { sessionId: 'chat', text: '끝나면 고칠게요.' };
      }
      return { sessionId: 'chat', text: '고쳤습니다.' };
    });
    h = harness({
      start: true,
      respond: async (req, tools) => {
        if (req.prompt.includes('피드백')) {
          running.resolve();
          await release.promise;
        }
        return base(req, tools);
      },
    });
    const { id } = h.projects.create('함께');
    h.projects.setProduction(id, 'SHOOT');
    h.assets.writeBrief(id, '설명.md', '# 설명');
    h.stages.run(id, 'PLAN');
    await idle();
    for (const stage of ['PLAN', 'SCRIPT'] as const) {
      h.stages.approve(id, stage, h.stages.current(id, stage)!.id);
      await idle();
    }
    const revise = h.stages.feedback(id, 'SCENES', h.stages.current(id, 'SCENES')!.id, { text: '더 짧게', comments: [] });
    await running.promise;
    const chat = h.chat.send(id, '1번 화면을 바꿔');
    await h.queue.idle(CHAT_KIND);
    expect(h.jobs.find(revise.id)!.status).toBe('RUNNING');
    expect(h.chat.turns(id)[0]).toMatchObject({ status: 'DONE', answer: '끝나면 고칠게요.', waitingFor: { jobId: revise.id } });
    release.resolve();
    await idle();
    const turns = h.chat.turns(id);
    expect(turns.map((t) => [t.answer, t.waitingFor, t.resumeOf])).toEqual([
      ['끝나면 고칠게요.', null, null],
      ['고쳤습니다.', null, chat.id],
    ]);
    expect((h.stages.current(id, 'SCENES')!.data as ScenesData).scenes[0]!.visual).toBe('이어서 고침');
  });

  test('채팅의 중단은 채팅 줄에서 하고, 사용량 한도는 두 줄을 함께 멈췄다 함께 푼다', async () => {
    const started = Promise.withResolvers<void>();
    let limit = false;
    const id = await withScenes(async (req) => {
      if (limit) {
        throw new UsageLimitError('한도', new Date(Date.now() + 3_600_000), null as never);
      }
      started.resolve();
      await new Promise<void>((resolve) => req.signal!.addEventListener('abort', () => resolve(), { once: true }));
      throw new Error('멈춤');
    });
    const job = h.chat.send(id, '길게');
    await started.promise;
    expect(h.abortJob(job.id)).toBe(true);
    await h.queue.idle(CHAT_KIND);
    expect(h.jobs.find(job.id)!.status).toBe('ABORTED');
    limit = true;
    h.chat.send(id, '한도');
    await h.queue.idle(CHAT_KIND);
    expect(h.queue.status().pausedUntil).not.toBeNull();
    h.queue.resume();
    expect(h.queue.status().pausedUntil).toBeNull();
  });
});

describe('강의 영상의 편', () => {
  const say = '가'.repeat(126);
  const vscene = (id: string) => ({
    id,
    heading: id,
    elements: [{ id: 'b', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }],
    beats: Array.from({ length: 5 }, () => ({ say, show: ['b'] })),
  });
  const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };

  test('한 장면만 바꾸면 만들던 영상을 멈추고, 차례가 끝나면 한 번 다시 만든다', async () => {
    let renders = 0;
    const first = Promise.withResolvers<void>();
    const bad: string[] = [];
    h = harness({
      start: true,
      env,
      renderEpisode: async (o) => {
        if (++renders === 1) {
          first.resolve();
          await new Promise<void>((resolve) => o.signal.addEventListener('abort', () => resolve(), { once: true }));
        }
        return { seconds: 180, overflow: [], frames: 1, captured: 1, segments: { made: 1, total: 2 }, chapters: [] } as never;
      },
      respond: async (req, tools) => {
        if (req.allowedTools.includes(lectureToolName('save_topics'))) {
          await tools.call(lectureToolName('save_topics'), {
            episodes: [{ title: '하나', goal: '목표', covers: ['절'], targetSec: 180 }],
          });
        } else if (req.allowedTools.includes(lectureToolName('save_episode_visual'))) {
          await tools.call(lectureToolName('save_episode_visual'), { title: '하나', scenes: [vscene('a'), vscene('b')] });
        } else {
          expect(req.appendSystemPrompt).toContain('화면 설계 언어');
          const broken = { ...vscene('b'), beats: [{ say, show: ['nope'] }] };
          bad.push((await call(tools, 'edit_episode', { number: 1, replace: [broken] })).text);
          const r = await call(tools, 'edit_episode', { number: 1, replace: [{ ...vscene('b'), heading: '새 제목' }] });
          expect(r.isError).toBe(false);
          await call(tools, 'edit_episode', { number: 1, title: '새 이름' });
        }
        return {};
      },
    });
    const { id } = h.projects.create('강의', { category: 'LECTURE' });
    h.assets.writeBrief(id, 'n.md', '# 노트');
    h.episodes.startTopics(id);
    await first.promise;
    expect(h.episodes.list(id)[0]!.status).toBe('RENDERING');
    h.chat.send(id, '1편 둘째 장면 제목 바꿔', { screen: 'video', episodeId: h.episodes.list(id)[0]!.id });
    await h.queue.idle(CHAT_KIND);
    await idle();
    const row = h.episodes.list(id)[0]!;
    expect(bad[0]).toContain('nope');
    expect([row.status, renders]).toEqual(['RENDERED', 2]);
    expect(row.visual!.title).toBe('새 이름');
    expect(row.visual!.scenes.map((s) => s.heading)).toEqual(['a', '새 제목']);
    expect(h.chat.turns(id)[0]!.changes).toEqual([
      { label: '영상 「하나」', items: ['장면 2 「새 제목」', '제목'], screen: 'video', episodeId: row.id },
    ]);
  });
});

test('HTTP: 보내기 202, 목록, 새 대화, 빈 글 400, 없는 프로젝트 404, 기다림 없는 취소 404', async () => {
  const id = await withScenes(() => ({ text: '네' }));
  const c = client(h);
  const sent = await c.json('POST', `/api/projects/${id}/chat`, { message: ' 안녕 ', screen: 'script' });
  expect(sent.status).toBe(202);
  const turn = (await sent.json()) as ChatTurn;
  expect(turn.message).toBe('안녕');
  await idle();
  const list = (await (await c.get(`/api/projects/${id}/chat`)).json()) as ChatTurn[];
  expect(list).toMatchObject([{ jobId: turn.jobId, status: 'DONE', answer: '네', changes: [], waitingFor: null }]);
  expect((await c.json('POST', `/api/projects/${id}/chat`, { message: '  ' })).status).toBe(400);
  // 옛 화면 이름을 보내는 탭과 모바일 앱의 메시지도 받는다
  expect((await c.json('POST', `/api/projects/${id}/chat`, { message: 'a', screen: '없음' })).status).toBe(202);
  await idle();
  expect((await c.json('POST', '/api/projects/999/chat', { message: 'a' })).status).toBe(404);
  expect((await c.json('POST', `/api/projects/${id}/chat/reset`)).status).toBe(200);
  expect((await c.json('POST', `/api/projects/${id}/chat/${turn.jobId}/cancel-wait`)).status).toBe(404);
});
