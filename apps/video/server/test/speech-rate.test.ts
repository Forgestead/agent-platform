import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { checkSpeechRate, SPEECH_RATE_MAX, SPEECH_RATE_MIN, SPEECH_RATE_PRESETS } from '../src/api/limits.ts';
import { CHARS_PER_SECOND } from '../src/api/reading.ts';
import type { PlanData, ScriptData } from '../src/api/stage-data.ts';
import type { ProjectDetail, StageView } from '../src/api/types.ts';
import { readingSeconds, timeScript } from '../src/stage/reading-time.ts';
import { samplePlan, tinyPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { type Client, client } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h?.close();
});

/** 내레이션 70자(공백 제외): 초당 7자면 10초, 초당 5자면 14초. */
const NARRATION = '가'.repeat(70);

/** 자료 분석, 기획, 대본을 남기는 가짜 Claude. 받은 시스템 프롬프트를 모은다. */
const appends: string[] = [];
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  appends.push(req.appendSystemPrompt ?? '');
  const allowed = new Set(req.allowedTools);
  if (allowed.has('mcp__video__save_material_notes')) {
    const assetId = Number(/자료 #(\d+)/.exec(req.prompt)?.[1]);
    await tools.call('mcp__video__save_material_notes', { assetId, summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
  } else if (allowed.has('mcp__video__save_plan')) {
    const plan: PlanData = { ...samplePlan(1), durationSec: 60 };
    await tools.call('mcp__video__save_plan', plan as unknown as Record<string, unknown>);
  } else if (allowed.has('mcp__video__save_script')) {
    await tools.call('mcp__video__save_script', {
      sections: [
        { id: 'intro', name: '도입', seconds: 12, narration: NARRATION, onScreenText: '' },
        { id: 'body', name: '본론', seconds: 48, narration: '본론', onScreenText: '' },
      ],
    });
  }
  return { sessionId: 'session-1' };
}

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** 기획을 승인해 대본 1판까지 만든다. */
async function scriptReady(c: Client, speechRate: number | null): Promise<number> {
  const created = await body<ProjectDetail>(await c.json('POST', '/api/projects', { name: '속도', speechRate }));
  const id = created.project.id;
  await c.upload(`/api/projects/${id}/materials`, [{ name: 'a.pdf', bytes: tinyPdf() }]);
  await h.queue.idle();
  await c.json('POST', `/api/projects/${id}/stages/plan/run`);
  await h.queue.idle();
  const plan = await body<StageView>(await c.get(`/api/projects/${id}/stages/plan`));
  await c.json('POST', `/api/projects/${id}/stages/plan/versions/${plan.currentId}/approve`);
  await h.queue.idle();
  return id;
}

async function script(c: Client, id: number): Promise<ScriptData> {
  const view = await body<StageView>(await c.get(`/api/projects/${id}/stages/script`));
  return view.versions[0]!.data as ScriptData;
}

describe('말하기 속도의 상수와 검사', () => {
  test('초당 4~12자, 0.5자 단위. 보통 프리셋은 기본값과 같다', () => {
    expect([SPEECH_RATE_MIN, SPEECH_RATE_MAX]).toEqual([4, 12]);
    expect(SPEECH_RATE_PRESETS.find((p) => p.label === '보통')?.rate).toBe(CHARS_PER_SECOND);
    expect(checkSpeechRate(6.5)).toEqual({ ok: true, rate: 6.5 });
    expect(checkSpeechRate(4)).toEqual({ ok: true, rate: 4 });
    expect(checkSpeechRate(12)).toEqual({ ok: true, rate: 12 });
    for (const bad of [3.5, 12.5, 6.3, Number.NaN]) {
      expect(checkSpeechRate(bad).ok).toBe(false);
    }
  });

  test('읽는 시간은 말하기 속도로 재고, 잰 속도를 판에 찍는다', () => {
    expect(readingSeconds(NARRATION)).toBe(10);
    expect(readingSeconds(NARRATION, 5)).toBe(14);
    const s = timeScript([{ id: 'a', name: '도입', seconds: 12, narration: NARRATION, onScreenText: '' }], 5);
    expect(s).toMatchObject({ readingTotalSec: 14, charsPerSec: 5, sections: [{ readingSec: 14, overflow: true }] });
    // 이미 잰 판을 다시 재면 계산한 칸은 새 값으로 바뀐다
    expect(timeScript(s.sections, 7)).toMatchObject({
      readingTotalSec: 10,
      charsPerSec: 7,
      sections: [{ readingSec: 10, overflow: false }],
    });
  });
});

describe('프로젝트의 말하기 속도', () => {
  test('만들 때와 PATCH 로 정하고, null 로 지우면 기본. 범위 밖은 400', async () => {
    h = harness();
    const c = client(h);
    const created = await body<ProjectDetail>(await c.json('POST', '/api/projects', { name: '속도', speechRate: 6 }));
    expect(created.project.speechRate).toBe(6);
    const id = created.project.id;
    const patch = (input: Record<string, unknown>) => c.json('PATCH', `/api/projects/${id}`, input);
    expect((await body<ProjectDetail>(await patch({ speechRate: 8.5 }))).project.speechRate).toBe(8.5);
    expect((await body<ProjectDetail>(await patch({ speechRate: null }))).project.speechRate).toBeNull();
    const bad = await patch({ speechRate: 20 });
    expect(bad.status).toBe(400);
    expect((await body<{ result: string }>(bad)).result).toContain('초당 4~12자');
    expect((await c.json('POST', '/api/projects', { name: 'x', speechRate: 6.2 })).status).toBe(400);
  });

  test('대본은 프로젝트의 속도로 재고, 시스템 프롬프트도 그 속도를 말한다', async () => {
    appends.length = 0;
    h = harness({ respond: behave, start: true });
    const c = client(h);
    const id = await scriptReady(c, 5);
    expect(await script(c, id)).toMatchObject({
      charsPerSec: 5,
      readingTotalSec: 14.4,
      sections: [{ readingSec: 14, overflow: true }, {}],
    });
    expect(appends.at(-1)).toContain('한국어 초당 5자(공백 제외)');
    const md = readFileSync(join(h.home, 'projects', String(id), 'outputs', 'script.v1.md'), 'utf8');
    expect(md).toContain('한국어 초당 5자');
  });

  test('속도가 없으면 초당 7자(이제까지와 같다)', async () => {
    appends.length = 0;
    h = harness({ respond: behave, start: true });
    const c = client(h);
    const id = await scriptReady(c, null);
    expect(await script(c, id)).toMatchObject({ charsPerSec: 7, sections: [{ readingSec: 10, overflow: false }, {}] });
    expect(appends.at(-1)).toContain('한국어 초당 7자(공백 제외)');
  });

  test('속도를 바꾸면 모든 대본 판을 다시 재고 단계 문서를 다시 쓴다. 판 비교에는 바뀐 항목이 없다', async () => {
    h = harness({ respond: behave, start: true });
    const c = client(h);
    const id = await scriptReady(c, null);
    const res = await c.json('PATCH', `/api/projects/${id}`, { speechRate: 5 });
    expect(res.status).toBe(200);
    const view = await body<StageView>(await c.get(`/api/projects/${id}/stages/script`));
    expect(view.versions[0]!.data).toMatchObject({ charsPerSec: 5, sections: [{ readingSec: 14, overflow: true }, {}] });
    expect(view.versions[0]!.diff.changed).toBe(0);
    const md = readFileSync(join(h.home, 'projects', String(id), 'outputs', 'script.v1.md'), 'utf8');
    expect(md).toContain('한국어 초당 5자');
    // 지우면 기본(7자)으로 다시 잰다
    await c.json('PATCH', `/api/projects/${id}`, { speechRate: null });
    expect(await script(c, id)).toMatchObject({ charsPerSec: 7, sections: [{ readingSec: 10 }, {}] });
  });

  test('단계 작업이 줄에 있으면 속도를 바꾸지 못한다(409)', async () => {
    h = harness();
    const c = client(h);
    const created = await body<ProjectDetail>(await c.json('POST', '/api/projects', { name: '속도' }));
    const id = created.project.id;
    h.assets.addMaterial(id, 'a.pdf', tinyPdf());
    const row = h.assets.list(id, 'MATERIAL')[0]!;
    h.assets.saveNotes(row.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    h.jobs.finish(row.jobId!, 'DONE');
    h.assets.finishFromJob(h.jobs.find(row.jobId!)!);
    h.stages.run(id, 'PLAN');
    const res = await c.json('PATCH', `/api/projects/${id}`, { speechRate: 6 });
    expect(res.status).toBe(409);
  });
});
