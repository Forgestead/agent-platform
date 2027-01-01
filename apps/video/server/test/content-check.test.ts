import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { CheckFinding } from '../src/api/check.ts';
import type { EpisodeView } from '../src/api/lecture.ts';
import type { StageView } from '../src/api/types.ts';
import { READ_RULES, WRITE_TOOLS } from '../src/jobs/kinds.ts';
import { heldReason } from '../src/jobs/pace.ts';
import type { RenderOptions } from '../src/render/render-episode.ts';
import { shellStatus } from '../src/shell/status.ts';
import { CHECK_TOOL } from '../src/tools/check-tools.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { samplePlan } from './support/fixtures.ts';
import { type Harness, harness, type Respond } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = { VIDEO_AGENT_BROWSER: process.execPath, VIDEO_AGENT_FFMPEG: process.execPath };
const WRONG = 'RAID-0은 디스크 하나가 고장 나도 안전합니다.';
const FINDING: CheckFinding = {
  item: 'intro',
  quote: WRONG,
  verdict: 'CONFLICT',
  reason: '노트는 하나만 고장 나도 전체를 잃는다고 한다.',
  source: 'briefs/raid.md 4절',
  suggestion: '하나만 고장 나도 모두 잃는다고 고친다.',
};

/** 가짜 Claude: 주제 하나, 틀린 말이 든 대본. `fixed` 면 고쳐 쓸 때 틀린 말을 뺀다. */
const writer =
  (fixed = true): Respond =>
  async (req, tools) => {
    if (req.allowedTools.includes(lectureToolName('save_topics'))) {
      const topic = { title: 'RAID-0', goal: '줄무늬를 안다.', covers: ['4. RAID-0'], targetSec: 180 };
      await tools.call(lectureToolName('save_topics'), { episodes: [topic] });
    } else if (req.allowedTools.includes(lectureToolName('save_episode_visual'))) {
      const first = fixed && req.prompt.includes('내용 검증의 지적') ? '하나만 고장 나도 모두 잃습니다.' : WRONG;
      const beats = [first, ...Array.from({ length: 10 }, () => '가'.repeat(120))].map((say, i) => ({ say, show: i === 0 ? ['b'] : [] }));
      const elements = [{ id: 'b', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }];
      const out = await tools.call(lectureToolName('save_episode_visual'), {
        title: 'RAID-0',
        scenes: [{ id: 'intro', heading: '시작', elements, beats }],
      });
      expect(out.isError ?? false).toBe(false);
    }
  };

/** 틀린 말이 남아 있으면 지적하는 검증자. */
async function checker(req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  const findings = req.prompt.includes(WRONG) ? [FINDING] : [];
  await tools.call(CHECK_TOOL, { summary: '노트 4절과 대조했습니다.', findings });
}

function setup(options: Parameters<typeof harness>[0] = {}): { id: number; renders: RenderOptions[] } {
  const renders: RenderOptions[] = [];
  const renderEpisode = (o: RenderOptions) => {
    renders.push(o);
    return Promise.resolve({ seconds: 181, overflow: [], frames: 1, captured: 1, segments: { made: 1, total: 1 } } as never);
  };
  h = harness({ start: true, respond: writer(), check: checker, env, renderEpisode, ...options });
  const p = h.projects.create('3주차', { category: 'LECTURE' });
  h.assets.writeBrief(p.id, 'raid.md', '## 4. RAID-0\n\n하나만 고장 나도 전체를 잃는다.');
  return { id: p.id, renders };
}

const kinds = (id: number) =>
  h.jobs
    .list({ scope: String(id) })
    .map((j) => j.kind)
    .reverse();
const only = (id: number) => h.episodes.view(h.episodes.list(id)[0]!);
const turns = () => shellStatus(h).turns.map((t) => t.ask);

describe('편의 내용 검증', () => {
  test('지적이 나오면 한 번 저절로 반영해 다시 쓰고, 통과하면 영상을 만든다', async () => {
    const { id, renders } = setup();
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'EPISODE', 'CHECK', 'REVIEW', 'RENDER']);
    expect(renders).toHaveLength(1);
    expect(JSON.stringify(renders[0]!.visual)).not.toContain(WRONG);
    expect(only(id)).toMatchObject({ status: 'RENDERED', check: { status: 'PASSED', findings: [], fixed: [FINDING] } });
  });

  test('검증 요청: 새 세션, 읽기와 save_check 만. 노트를 싣고 쓴 에이전트의 편 목록은 싣지 않는다', async () => {
    const { id } = setup();
    h.episodes.startTopics(id);
    await h.queue.idle();
    const req = h.runner.requests.find((r) => r.allowedTools.includes(CHECK_TOOL))!;
    expect([...req.allowedTools]).toEqual([...READ_RULES, CHECK_TOOL]);
    expect([...req.disallowedTools!]).toEqual([...WRITE_TOOLS]);
    expect(req).toMatchObject({ permissionMode: 'dontAsk', resumeSessionId: null });
    expect(req.appendSystemPrompt).toContain('하나만 고장 나도 전체를 잃는다.');
    expect(req.appendSystemPrompt).not.toContain('# 편 목록');
    expect(req.prompt).toContain(WRONG);
    const fix = h.runner.requests.find((r) => r.prompt.includes('내용 검증의 지적'))!;
    expect(fix.prompt).toContain(FINDING.suggestion);
    expect(fix.prompt).toContain('"id":"intro"');
  });

  test('반영한 뒤에도 지적이 남으면 멈추고 사람에게 묻는다. 그대로 만들거나 고른 지적만 반영할 수 있다', async () => {
    const { id, renders } = setup({ respond: writer(false) });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'CHECK', 'EPISODE', 'CHECK']);
    const ep = only(id);
    expect(ep).toMatchObject({ status: 'WRITTEN', check: { status: 'FOUND', findings: [FINDING] } });
    expect(turns()).toEqual(['검증 결과 확인']);
    expect(h.projects.summary(h.projects.get(id)).lecture).toMatchObject({
      waiting: 1,
      next: { kind: 'wait', text: '대본 확인', route: { screen: 'video', episodeId: ep.id, step: 'script' } },
    });

    const http = client(h);
    expect((await http.json('POST', `/api/episodes/${ep.id}/fix`, { findings: [3] })).status).toBe(409);
    expect((await http.json('POST', `/api/episodes/${ep.id}/fix`, { findings: [0] })).status).toBe(202);
    await h.queue.idle();
    // 사람이 고른 반영은 한 번으로 끝난다
    expect(only(id)).toMatchObject({ status: 'WRITTEN', check: { status: 'FOUND', fixed: [FINDING] } });
    h.episodes.render(ep.id);
    await h.queue.idle();
    expect(renders).toHaveLength(1);
    expect(turns()).toEqual([]);
  });

  test('검증이 실패하면 영상을 만들지 않고 이유를 남긴다. 다시 검증해 통과하면 이어 간다', async () => {
    let broken = true;
    const { id, renders } = setup({
      check: async (_req, tools) => {
        if (!broken) {
          await tools.call(CHECK_TOOL, { summary: '맞습니다.', findings: [] });
        }
      },
    });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'WRITTEN', error: null, check: { status: 'FAILED' } });
    expect(only(id).check!.error).toContain('save_check');
    expect(renders).toHaveLength(0);
    broken = false;
    expect((await client(h).json('POST', `/api/episodes/${only(id).id}/check`, {})).status).toBe(202);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'RENDERED', check: { status: 'PASSED' } });
  });

  test('이미 영상이 있으면 사람이 시작한 검증은 영상을 건드리지 않고, 지적을 저절로 반영하지 않는다', async () => {
    const { id, renders } = setup();
    h.projects.setLectureSettings(id, { checkContent: false });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE', 'REVIEW', 'RENDER']);
    expect(only(id).check).toBeNull();
    h.episodes.check(only(id).id);
    expect(only(id)).toMatchObject({ status: 'RENDERED', check: { status: 'RUNNING' } });
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'RENDERED', videoSec: 181, check: { status: 'FOUND' } });
    expect(renders).toHaveLength(1);
  });

  test('대본에 없는 글을 옮긴 지적과 없는 장면은 받지 않는다', async () => {
    const answers: string[] = [];
    const { id } = setup({
      check: async (_req, tools) => {
        for (const finding of [
          { ...FINDING, quote: '없는 말' },
          { ...FINDING, item: 'nowhere' },
        ]) {
          answers.push(JSON.stringify(await tools.call(CHECK_TOOL, { summary: '대조', findings: [finding] })));
        }
      },
    });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(answers[0]).toContain('라는 글이 없습니다');
    expect(answers[1]).toContain('있는 id: intro');
    expect(only(id).check!.status).toBe('FAILED');
  });

  test('검증하는 동안 채팅이 고치면 옛 내용의 검증을 멈추고 지운다', async () => {
    let started = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    const { id, renders } = setup({
      check: (req) =>
        new Promise((_, reject) => {
          started();
          req.signal?.addEventListener('abort', () => reject(new Error('멈춤')));
        }),
    });
    h.episodes.startTopics(id);
    await running;
    const row = h.episodes.list(id)[0]!;
    expect(row.status).toBe('CHECKING');
    expect(() => h.episodes.render(row.id)).toThrow('실행 중');
    h.episodes.editVisual(row.id, row.visual!);
    await h.queue.idle();
    expect(only(id)).toMatchObject({ status: 'WRITTEN', check: null });
    h.episodes.afterChatEdit(row.id);
    await h.queue.idle();
    expect(renders).toHaveLength(1);
  });
});

describe('대본의 내용 검증', () => {
  const SECTIONS = [
    { id: 'intro', name: '도입', seconds: 15, narration: WRONG, onScreenText: '' },
    { id: 'body', name: '본론', seconds: 45, narration: '본론', onScreenText: '' },
  ];
  const respond: Respond = async (req, tools) => {
    if (req.allowedTools.includes('mcp__video__save_plan')) {
      await tools.call('mcp__video__save_plan', samplePlan() as unknown as Record<string, unknown>);
    } else if (req.allowedTools.includes('mcp__video__save_script')) {
      await tools.call('mcp__video__save_script', { sections: SECTIONS });
    }
  };

  test('대본이 나오면 검증하고, 지적을 승인 차례에 함께 알린다. 승인은 막지 않는다', async () => {
    const { id } = setup({ respond });
    h.stages.run(id, 'PLAN');
    await h.queue.idle();
    h.stages.approve(id, 'PLAN', h.stages.current(id, 'PLAN')!.id);
    await h.queue.idle();
    expect(kinds(id)).toEqual(['PLAN', 'SCRIPT', 'CHECK']);
    expect(turns()).toEqual(['대본 승인(검증 지적 1개)']);
    const http = client(h);
    const view = (await (await http.get(`/api/projects/${id}/stages/script`)).json()) as StageView;
    expect(view.versions[0]!.check).toMatchObject({ status: 'FOUND', findings: [FINDING] });
    const req = h.runner.requests.find((r) => r.allowedTools.includes(CHECK_TOOL))!;
    expect(req.appendSystemPrompt).toContain('에이전트가 쓴 것이라 근거가 아니다');

    const fix = `/api/projects/${id}/stages/script/versions/${h.stages.current(id, 'SCRIPT')!.id}/fix`;
    expect((await http.json('POST', fix, { findings: [1] })).status).toBe(409);
    expect((await http.json('POST', fix, { findings: [0], text: '더 짧게' })).status).toBe(202);
    await h.queue.idle();
    const [first] = h.stages.versions(id, 'SCRIPT');
    expect(first!.feedback).toMatchObject({ text: '더 짧게', comments: [{ item: 'section:intro' }] });
    expect(first!.feedback!.comments[0]!.text).toContain(FINDING.suggestion);

    const version = h.stages.current(id, 'SCRIPT')!;
    // 줄을 세워 검증이 대기하게 한다
    h.queue.pause(new Date(Date.now() + 60_000), '시험');
    expect((await http.json('POST', `/api/projects/${id}/stages/script/versions/${version.id}/check`, {})).status).toBe(202);
    // 줄에 있거나 도는 동안은 승인 차례로 알리지 않지만 승인은 할 수 있다
    expect(turns()).toEqual([]);
    expect(h.stages.approve(id, 'SCRIPT', version.id).version.status).toBe('APPROVED');
  });

  test('검증하는 동안 피드백을 남기면 옛 버전의 검증을 멈추고, 새 버전을 다시 검증한다', async () => {
    const waits: (() => void)[] = [];
    let first = true;
    const { id } = setup({
      respond,
      check: async (req, tools) => {
        if (first) {
          first = false;
          await new Promise<void>((_, reject) => {
            req.signal?.addEventListener('abort', () => reject(new Error('멈춤')));
            waits.forEach((go) => go());
          });
        }
        await checker(req, tools);
      },
    });
    h.stages.run(id, 'PLAN');
    await h.queue.idle();
    const running = new Promise<void>((resolve) => waits.push(resolve));
    h.stages.approve(id, 'PLAN', h.stages.current(id, 'PLAN')!.id);
    await running;
    const old = h.stages.current(id, 'SCRIPT')!;
    h.stages.feedback(id, 'SCRIPT', old.id, { text: '더 짧게', comments: [] });
    await h.queue.idle();
    expect(kinds(id)).toEqual(['PLAN', 'SCRIPT', 'CHECK', 'REVISE', 'CHECK']);
    expect(h.checks.ofVersion(old.id)).toBeNull();
    expect(h.checks.ofVersion(h.stages.current(id, 'SCRIPT')!.id)?.status).toBe('FOUND');
  });
});

test('편 응답에 검증이 실린다', async () => {
  const { id } = setup();
  h.episodes.startTopics(id);
  await h.queue.idle();
  const res = await client(h).get(`/api/projects/${id}/lecture`);
  const { episodes, settings } = (await res.json()) as { episodes: EpisodeView[]; settings: { checkContent: boolean } };
  expect(settings.checkContent).toBe(true);
  expect(episodes[0]!.check?.status).toBe('PASSED');
});

describe('통합 화면의 배분', () => {
  test('일시정지하면 자동으로 이어진 작업만 기다리고, 풀면 그 자리부터 이어 간다', async () => {
    let hold: PaceHold | null = { kind: 'paused', text: '일시정지했습니다.' };
    let changed = () => {};
    const pace: AutoGate = {
      hold: () => hold,
      watch: (fn) => {
        changed = fn;
        return () => {};
      },
    };
    const { id, renders } = setup({ pace });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect(kinds(id)).toEqual(['TOPICS', 'EPISODE']);
    expect(only(id).status).toBe('WRITING');
    expect(shellStatus(h)).toMatchObject({ hold, jobs: [{ state: 'queued' }] });

    hold = null;
    changed();
    await h.queue.idle();
    expect(renders).toHaveLength(1);
    expect(shellStatus(h).hold).toBeNull();
  });

  test('사용량과 순서로는 Claude 를 쓰지 않는 영상 생성을 막지 않고, 사람이 누른 작업은 늘 돈다', () => {
    const job = (kind: string, input: unknown) => ({ kind, input }) as Job;
    const free = { hoursHold: () => null, dailyHold: () => null };
    const at = (kind: PaceHold['kind']) => (j: Job) => heldReason({ hold: () => ({ kind, text: '' }) }, free)(j) !== null;
    expect([at('usage')(job('RENDER', { auto: true })), at('paused')(job('RENDER', { auto: true }))]).toEqual([false, true]);
    expect([at('order')(job('CHECK', { auto: true })), at('paused')(job('CHECK', { auto: false }))]).toEqual([true, false]);
    expect(at('paused')(job('TOPICS', {}))).toBe(false);
  });

  test('시간대 밖에는 자동 작업을, 하루 한도를 채우면 새로 쓰는 편만 기다리게 한다', () => {
    const job = (kind: string, input: unknown) => ({ kind, input }) as Job;
    const open = { hold: () => null };
    const hours = heldReason(open, { hoursHold: () => '시간대', dailyHold: () => null });
    expect([hours(job('RENDER', { auto: true })), hours(job('EPISODE', {}))]).toEqual(['시간대', null]);
    const daily = heldReason(open, { hoursHold: () => null, dailyHold: () => '한도' });
    expect([
      daily(job('EPISODE', { auto: true })),
      daily(job('EPISODE', { auto: true, fix: [FINDING] })),
      daily(job('CHECK', { auto: true })),
    ]).toEqual(['한도', null, null]);
  });

  test('하루 한도를 채우면 다음 편은 줄에서 기다리고, 한도를 올리면 바로 이어 간다', async () => {
    const { id, renders } = setup();
    h.jobs.insert({ scope: '999', kind: 'EPISODE', title: '앞서 쓴 편', input: { episodeId: 1 } });
    const spent = h.jobs.list({ kinds: ['EPISODE'] })[0]!;
    h.jobs.markRunning(spent.id);
    h.jobs.finish(spent.id, 'DONE');
    h.saveLimits({ hours: null, daily: 1 });
    h.episodes.startTopics(id);
    await h.queue.idle();
    expect([only(id).status, h.limit.view().today, renders.length]).toEqual(['WRITING', 1, 0]);
    expect(h.waiting()).toBe('오늘 한도(1편)를 모두 채웠습니다. 내일 이어 갑니다.');

    h.saveLimits({ hours: null, daily: null });
    await h.queue.idle();
    expect([renders.length, h.waiting()]).toEqual([1, null]);
  });
});
