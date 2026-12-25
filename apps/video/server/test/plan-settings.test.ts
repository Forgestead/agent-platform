import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { callSdkTool, type FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { PlanData, ProjectSettings } from '../src/api/stage-data.ts';
import type { StageView } from '../src/api/types.ts';
import { stageMarkdown } from '../src/stage/markdown.ts';
import { stageView } from '../src/stage/stage-view.ts';
import { createVideoServer, type ToolContext, toolName, VIDEO_SERVER } from '../src/tools/video-tools.ts';
import { samplePlan, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

/** 길이가 `durationSec` 인 기획(구성 둘, 초의 합도 같다). */
function planOf(durationSec: number): Record<string, unknown> {
  const base = samplePlan();
  const first = Math.round(durationSec / 4);
  const sections = [
    { ...base.sections[0]!, seconds: first },
    { ...base.sections[1]!, seconds: durationSec - first },
  ];
  return { ...base, durationSec, sections };
}

/** 설명 하나가 있는 프로젝트에 기획 작업을 접수하고, 그 작업의 도구 문맥을 만든다. */
function planContext(settings: ProjectSettings): ToolContext {
  h = harness();
  const p = h.projects.create('목표 길이', settings);
  h.assets.addBrief(p.id, '요청.md', utf8('# 요청'));
  const job = h.stages.run(p.id, 'PLAN');
  return { projectId: p.id, jobId: job.id, stage: 'PLAN', assetId: null, assets: h.assets, stages: h.stages, settings, charsPerSec: 7 };
}

async function savePlan(context: ToolContext, input: Record<string, unknown>) {
  const server = createVideoServer(context, ['save_plan']);
  const result = await callSdkTool({ [VIDEO_SERVER]: server }, toolName('save_plan'), input);
  return { isError: result.isError === true, text: result.content.map((c) => ('text' in c ? c.text : '')).join('\n') };
}

describe('save_plan 의 목표 길이 검사', () => {
  test('목표가 있으면 durationSec 가 목표의 ±10% 안이어야 한다(끝 값은 받는다)', async () => {
    const c = planContext({ category: 'TALK', targetSec: 600 });
    for (const sec of [539, 661, 480, 1200]) {
      const r = await savePlan(c, planOf(sec));
      expect(r.isError).toBe(true);
      expect(r.text).toContain('목표 길이는 10분(600초)');
      expect(r.text).toContain('540~660초');
      expect(r.text).toContain(`${sec}초`);
    }
    expect(h.stages.current(c.projectId, 'PLAN')).toBeNull();
    for (const sec of [540, 660, 600]) {
      expect(await savePlan(c, planOf(sec))).toMatchObject({ isError: false });
    }
    // 같은 작업의 저장은 그 판을 고친다
    expect(h.stages.versions(c.projectId, 'PLAN')).toHaveLength(1);
    expect((h.stages.current(c.projectId, 'PLAN')!.data as PlanData).durationSec).toBe(600);
  });

  test('목표가 없으면 길이를 검사하지 않는다(Claude 가 정한다)', async () => {
    const c = planContext({ category: null, targetSec: null });
    expect(await savePlan(c, planOf(45))).toMatchObject({ isError: false });
  });

  test('가장 긴 목표(60분)의 허용 폭 끝까지 저장된다. 기획 길이의 상한은 7200초다', async () => {
    const c = planContext({ category: 'LECTURE', targetSec: 60 * 60 });
    expect(await savePlan(c, planOf(3960))).toMatchObject({ isError: false });
    const none = planContext({ category: null, targetSec: null });
    expect(await savePlan(none, { ...samplePlan(), durationSec: 7200 })).toMatchObject({ isError: false });
    expect(await savePlan(none, { ...samplePlan(), durationSec: 7201 })).toMatchObject({ isError: true });
  });

  test('목표가 있으면 구성 초의 합계도 목표의 ±10% 안이어야 한다', async () => {
    const c = planContext({ category: 'TALK', targetSec: 600 });
    const short = {
      ...planOf(600),
      sections: [
        { ...samplePlan().sections[0]!, seconds: 10 },
        { ...samplePlan().sections[1]!, seconds: 30 },
      ],
    };
    const r = await savePlan(c, short);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('구성 초의 합계가 40초입니다');
    expect(r.text).toContain('540~660초');
    expect(h.stages.current(c.projectId, 'PLAN')).toBeNull();
    // durationSec 와 합계가 달라도 둘 다 폭 안이면 받는다
    const near = {
      ...planOf(600),
      sections: [
        { ...samplePlan().sections[0]!, seconds: 100 },
        { ...samplePlan().sections[1]!, seconds: 450 },
      ],
    };
    expect(await savePlan(c, near)).toMatchObject({ isError: false });
  });

  test('목표가 없으면 구성 초의 합계는 보지 않는다(앞과 같다)', async () => {
    const c = planContext({ category: null, targetSec: null });
    const loose = { ...planOf(600), sections: [{ ...samplePlan().sections[0]!, seconds: 10 }] };
    expect(await savePlan(c, loose)).toMatchObject({ isError: false });
  });
});

describe('기획 판에 찍는 설정(madeWith)', () => {
  test('저장할 때 그 작업이 시작한 설정을 찍는다. Claude 가 보낸 값은 쓰지 않는다', async () => {
    const c = planContext({ category: 'TALK', targetSec: 600 });
    const forged = { ...planOf(600), madeWith: { category: 'LECTURE', targetSec: 60 } };
    expect(await savePlan(c, forged)).toMatchObject({ isError: false });
    const row = h.stages.current(c.projectId, 'PLAN')!;
    expect((row.data as PlanData).madeWith).toEqual({ category: 'TALK', targetSec: 600 });
  });

  test('설정이 없는 프로젝트의 판에도 빈 설정을 찍는다(옛 판과 구별)', async () => {
    const c = planContext({ category: null, targetSec: null });
    await savePlan(c, planOf(60));
    expect((h.stages.current(c.projectId, 'PLAN')!.data as PlanData).madeWith).toEqual({ category: null, targetSec: null });
  });

  test('찍은 설정은 판 비교에 들지 않는다', async () => {
    const c = planContext({ category: 'TALK', targetSec: 60 });
    await savePlan(c, planOf(60));
    const v1 = h.stages.current(c.projectId, 'PLAN')!;
    h.jobs.finish(c.jobId, 'DONE');
    h.projects.update(c.projectId, { category: 'LECTURE' });
    const job = h.stages.feedback(c.projectId, 'PLAN', v1.id, { text: '강의로', comments: [] });
    await savePlan({ ...c, jobId: job.id, settings: { category: 'LECTURE', targetSec: 60 } }, planOf(60));
    const view = stageView(h.stages, h.jobs, h.checks, c.projectId, 'PLAN');
    expect(view.versions.map((v) => [v.version, (v.data as PlanData).madeWith?.category])).toEqual([
      [2, 'LECTURE'],
      [1, 'TALK'],
    ]);
    expect(view.versions[0]!.diff).toMatchObject({ fromVersion: 1, added: 0, changed: 0, removed: 0 });
  });

  test('폴더의 단계 문서에 만들 때의 설정을 한 줄로 적는다(없는 옛 판은 적지 않는다)', () => {
    h = harness();
    const names = new Map<number, string>();
    const file = { withSettings: true };
    const old = stageMarkdown('PLAN', 1, samplePlan(), names, file);
    expect(old).not.toContain('만들 때 설정');
    const stamped = { ...samplePlan(), madeWith: { category: 'TALK' as const, targetSec: 600 } };
    expect(stageMarkdown('PLAN', 2, stamped, names, file)).toContain('- 만들 때 설정: 분류 발표, 목표 길이 10분');
    const empty = stageMarkdown('PLAN', 3, { ...samplePlan(), madeWith: { category: null, targetSec: null } }, names, file);
    expect(empty).toContain('- 만들 때 설정: 분류 없음, 목표 길이는 Claude 가 정함');
    // 프롬프트에 싣는 문서(기본)에는 넣지 않는다
    expect(stageMarkdown('PLAN', 2, stamped, names)).not.toContain('만들 때 설정');
  });
});

describe('기획 작업 한 바퀴(가짜 Claude)', () => {
  test('프롬프트에 실린 설정으로 검사하고 찍는다: 범위 밖이면 이유를 받고, 맞춰 다시 저장한다', async () => {
    const replies: string[] = [];
    const respond = async (req: ClaudeRunRequest, tools: FakeTools) => {
      if (!req.allowedTools.includes('mcp__video__save_plan')) {
        return {};
      }
      const first = await tools.call('mcp__video__save_plan', planOf(480));
      replies.push(`${first.isError ? '거부' : '저장'}: ${first.text}`);
      await tools.call('mcp__video__save_plan', planOf(590));
      return { sessionId: 'plan-session' };
    };
    h = harness({ start: true, respond });
    const p = h.projects.create('사내 발표', { category: 'TALK', targetSec: 600 });
    h.assets.addBrief(p.id, '요청.md', utf8('# 요청'));
    const job = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(job.id)!.status).toBe('DONE');
    const [req] = h.runner.requests.filter((r) => r.allowedTools.includes('mcp__video__save_plan'));
    expect(req!.appendSystemPrompt).toContain('- 분류: 발표');
    expect(req!.appendSystemPrompt).toContain('목표 길이는 10분(600초)이다');
    expect(req!.prompt).toContain('목표 길이는 10분(600초)이다');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toStartWith('거부: 목표 길이는 10분(600초)입니다.');
    expect(replies[0]).toContain('540~660초');
    const view: StageView = stageView(h.stages, h.jobs, h.checks, p.id, 'PLAN');
    expect(view.versions).toHaveLength(1);
    expect(view.versions[0]!.data).toMatchObject({ durationSec: 590, madeWith: { category: 'TALK', targetSec: 600 } });
    // 판을 만든 뒤 설정을 바꿔도 찍힌 값은 그대로다(화면이 어긋남을 알린다)
    h.projects.update(p.id, { category: 'LECTURE', targetSec: 300 });
    expect((h.stages.current(p.id, 'PLAN')!.data as PlanData).madeWith).toEqual({ category: 'TALK', targetSec: 600 });
  });
});
