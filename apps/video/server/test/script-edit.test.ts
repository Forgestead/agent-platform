import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { PlanData, ScriptData } from '../src/api/stage-data.ts';
import type { ProjectDetail, StageView } from '../src/api/types.ts';
import { decideEdit, type Snapshot, TransitionError } from '../src/stage/machine.ts';
import { timeScript } from '../src/stage/reading-time.ts';
import { applyScriptEdits } from '../src/stage/script-edit.ts';
import { samplePlan, tinyPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { type Client, client } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h?.close();
});

const prompts: { prompt: string; append: string }[] = [];
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  prompts.push({ prompt: req.prompt, append: req.appendSystemPrompt ?? '' });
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
        { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '' },
        { id: 'body', name: '본론', seconds: 45, narration: '본론입니다', onScreenText: '표' },
      ],
    });
  } else if (allowed.has('mcp__video__save_scenes')) {
    await tools.call('mcp__video__save_scenes', {
      scenes: [{ no: 1, seconds: 60, visual: '화면', narration: '', sources: [], shot: 'SHOOT', note: '', sectionId: 'intro' }],
    });
  }
  return { sessionId: 'session-1' };
}

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function stage(c: Client, id: number, name: string): Promise<StageView> {
  return body<StageView>(await c.get(`/api/projects/${id}/stages/${name}`));
}

/** 기획을 승인해 대본 1판까지. */
async function scriptReady(c: Client): Promise<number> {
  const created = await body<ProjectDetail>(await c.json('POST', '/api/projects', { name: '고치기' }));
  const id = created.project.id;
  await c.upload(`/api/projects/${id}/materials`, [{ name: 'a.pdf', bytes: tinyPdf() }]);
  await h.queue.idle();
  await c.json('POST', `/api/projects/${id}/stages/plan/run`);
  await h.queue.idle();
  const plan = await stage(c, id, 'plan');
  await c.json('POST', `/api/projects/${id}/stages/plan/versions/${plan.currentId}/approve`);
  await h.queue.idle();
  return id;
}

const base: ScriptData = timeScript([
  { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '' },
  { id: 'body', name: '본론', seconds: 45, narration: '본론입니다', onScreenText: '표' },
]);
const edits = (over: Partial<Record<'intro' | 'body', { narration?: string; onScreenText?: string; seconds?: number }>> = {}) =>
  base.sections.map((s) => ({
    id: s.id,
    narration: s.narration,
    onScreenText: s.onScreenText,
    seconds: s.seconds,
    ...over[s.id as 'intro' | 'body'],
  }));

describe('대본 고치기 검사(applyScriptEdits)', () => {
  test('내레이션, 화면 글, 초만 바꾸고 이름과 틀은 그대로', () => {
    const next = applyScriptEdits(base, edits({ intro: { narration: ' 반갑습니다 ', seconds: 20 } }));
    expect(next).toEqual([
      { id: 'intro', name: '도입', seconds: 20, narration: '반갑습니다', onScreenText: '' },
      { id: 'body', name: '본론', seconds: 45, narration: '본론입니다', onScreenText: '표' },
    ]);
  });

  test('틀을 바꾸거나, 바뀐 것이 없거나, 범위 밖이면 400 이유', () => {
    const bad = (e: Parameters<typeof applyScriptEdits>[1], msg: string) => {
      expect(() => applyScriptEdits(base, e)).toThrow(InputError);
      expect(() => applyScriptEdits(base, e)).toThrow(msg);
    };
    bad([edits()[1]!, edits()[0]!], '구성의 틀');
    bad(edits().slice(0, 1), '구성의 틀');
    bad(edits(), '바뀐 것이 없습니다');
    bad(edits({ intro: { seconds: 0 } }), '1~3600');
    bad(edits({ intro: { seconds: 2.5 } }), '1~3600');
    bad(edits({ body: { narration: '  ' } }), '내레이션이 비었습니다');
    bad(edits({ body: { narration: '가'.repeat(6001) } }), '6000자');
    bad(edits({ body: { onScreenText: '가'.repeat(601) } }), '600자');
  });
});

describe('대본 고치기 전이(decideEdit)', () => {
  const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
    versions: [
      { id: 1, stage: 'PLAN', version: 1, status: 'APPROVED', jobId: 1 },
      { id: 2, stage: 'SCRIPT', version: 1, status: 'APPROVED', jobId: 2 },
      { id: 3, stage: 'SCENES', version: 1, status: 'DRAFT', jobId: 3 },
    ],
    materials: [],
    briefs: 1,
    activeJobs: [],
    production: 'SHOOT',
    ...over,
  });

  test('새 판을 넣고 앞 판은 내려놓고 장면은 낡게', () => {
    expect(decideEdit(snap(), 'SCRIPT', 2)).toEqual({ kind: 'insert', version: 2, supersede: [2], stale: [3] });
  });

  test('단계 작업이 돌거나 지난 판이면 거절', () => {
    expect(() => decideEdit(snap({ activeJobs: [{ id: 9, kind: 'SCENES' }] }), 'SCRIPT', 2)).toThrow(TransitionError);
    const old = snap({
      versions: [...snap().versions.slice(0, 2), { id: 4, stage: 'SCRIPT', version: 2, status: 'DRAFT', jobId: null }],
    });
    expect(() => decideEdit(old, 'SCRIPT', 2)).toThrow('이전 버전');
  });
});

describe('대본 고치기 API', () => {
  test('고치면 새 판(작업 없음, 다시 잰 읽는 시간), 앞 판은 지난 판, 바뀐 항목만 「바뀜」', async () => {
    prompts.length = 0;
    h = harness({ respond: behave, start: true });
    const c = client(h);
    const id = await scriptReady(c);
    const v1 = await stage(c, id, 'script');
    const res = await c.json('POST', `/api/projects/${id}/stages/script/versions/${v1.currentId}/edit`, {
      sections: edits({ intro: { narration: '가'.repeat(140), seconds: 15 } }),
    });
    expect(res.status).toBe(201);
    expect(await body(res)).toMatchObject({ version: 2 });
    const v2 = await stage(c, id, 'script');
    const cur = v2.versions[0]!;
    expect(cur).toMatchObject({ version: 2, status: 'DRAFT', jobId: null, diff: { changed: 1, items: { 'section:intro': 'changed' } } });
    expect((cur.data as ScriptData).sections[0]).toMatchObject({ readingSec: 20, overflow: true });
    expect(v2.versions[1]!.status).toBe('SUPERSEDED');
    // 고친 판에 피드백하면 프롬프트가 사람이 고친 판임을 알린다
    await c.json('POST', `/api/projects/${id}/stages/script/versions/${cur.id}/feedback`, { text: '짧게' });
    await h.queue.idle();
    expect(prompts.at(-1)!.append).toContain('사람이 화면에서 직접 고친 버전');
  });

  test('승인한 대본을 고치면 장면 판이 낡는다. 지난 판, 다른 단계, 잘못된 값은 거절', async () => {
    h = harness({ respond: behave, start: true });
    const c = client(h);
    const id = await scriptReady(c);
    h.projects.setProduction(id, 'SHOOT');
    const v1 = await stage(c, id, 'script');
    await c.json('POST', `/api/projects/${id}/stages/script/versions/${v1.currentId}/approve`);
    await h.queue.idle();
    expect((await stage(c, id, 'scenes')).versions[0]!.status).toBe('DRAFT');
    const ok = await c.json('POST', `/api/projects/${id}/stages/script/versions/${v1.currentId}/edit`, {
      sections: edits({ body: { onScreenText: '새 표' } }),
    });
    expect(ok.status).toBe(201);
    expect((await stage(c, id, 'scenes')).versions[0]!.status).toBe('STALE');
    // 이제 1판은 지난 판
    const again = await c.json('POST', `/api/projects/${id}/stages/script/versions/${v1.currentId}/edit`, {
      sections: edits({ body: { onScreenText: '또' } }),
    });
    expect(again.status).toBe(409);
    expect((await c.json('POST', `/api/projects/${id}/stages/plan/versions/1/edit`, { sections: edits() })).status).toBe(400);
    const cur = (await stage(c, id, 'script')).currentId;
    expect(
      (await c.json('POST', `/api/projects/${id}/stages/script/versions/${cur}/edit`, { sections: edits({ intro: { seconds: -1 } }) }))
        .status,
    ).toBe(400);
  });
});
