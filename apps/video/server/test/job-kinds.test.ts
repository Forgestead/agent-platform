import { join } from 'node:path';

import { DEFAULT_DISALLOWED_TOOLS } from '@forgestead/agent-core/claude/denied-tools.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { AgentError } from '@forgestead/agent-core/claude/types.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { IDLE_TIMEOUT_MS, READ_RULES, specFor, WEB_TOOLS, WRITE_TOOLS } from '../src/jobs/kinds.ts';
import { stageView } from '../src/stage/stage-view.ts';
import { buildPptx, samplePlan, tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

const SCRIPT_SECTIONS = [
  { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '' },
  { id: 'body', name: '본론', seconds: 45, narration: '본론', onScreenText: '' },
];
const SCENES = [{ no: 1, seconds: 15, visual: '로고', narration: '안녕', sources: [], shot: 'GRAPHIC', note: '', sectionId: 'intro' }];

/** 허용 목록을 보고 그 작업의 기록 도구를 부르는 가짜 Claude. 세션 id 는 작업 종류마다 다르게 돌려준다. */
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  const allowed = new Set(req.allowedTools);
  if (allowed.has('mcp__video__save_material_notes')) {
    const assetId = Number(/자료 #(\d+)/.exec(req.prompt)?.[1]);
    await tools.call('mcp__video__save_material_notes', { assetId, summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    return { sessionId: `material-${assetId}` };
  }
  if (allowed.has('mcp__video__save_plan')) {
    await tools.call('mcp__video__save_plan', samplePlan() as unknown as Record<string, unknown>);
    return { sessionId: 'stage-session' };
  }
  if (allowed.has('mcp__video__save_script')) {
    await tools.call('mcp__video__save_script', { sections: SCRIPT_SECTIONS });
    return {};
  }
  if (allowed.has('mcp__video__save_scenes')) {
    await tools.call('mcp__video__save_scenes', { scenes: SCENES });
    return {};
  }
  return {};
}

/** 자료 둘(PDF·PPTX)과 설명 하나를 넣고 자료 분석을 끝낸 프로젝트. */
async function analyzed(env: Record<string, string> = {}): Promise<number> {
  h = harness({ start: true, respond: behave, env });
  const p = h.projects.create('요청');
  h.projects.setProduction(p.id, 'SHOOT');
  h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
  h.assets.addMaterial(p.id, 'deck.pptx', buildPptx([{ paragraphs: [['장']] }]));
  h.assets.addBrief(p.id, '설명.md', utf8('# 설명'));
  await h.queue.idle();
  return p.id;
}

function requestsOf(tool: string): ClaudeRunRequest[] {
  return h.runner.requests.filter((r) => r.allowedTools.includes(tool));
}

describe('작업 종류별 실행기 요청(설계 6.3 표)', () => {
  test('자료 분석: 읽기 + save_material_notes, dontAsk, 20분, 무응답 10분, 자료마다 새 세션', async () => {
    const projectId = await analyzed({ VIDEO_AGENT_MODEL: 'haiku' });
    const reqs = requestsOf('mcp__video__save_material_notes');
    expect(reqs).toHaveLength(2);
    for (const req of reqs) {
      expect(req.permissionMode).toBe('dontAsk');
      expect([...req.allowedTools]).toEqual([...READ_RULES, 'mcp__video__save_material_notes']);
      expect(req.timeoutMs).toBe(20 * 60_000);
      expect(req.idleTimeoutMs).toBe(10 * 60_000);
      expect(req.resumeSessionId ?? null).toBeNull();
      expect(req.cwd).toBe(join(h.home, 'projects', String(projectId)));
      expect(req.model).toBe('haiku');
      expect(Object.keys(req.mcpServers ?? {})).toEqual(['video']);
    }
    // 자료마다 서버 인스턴스를 새로 만든다
    expect(reqs[0]!.mcpServers!.video).not.toBe(reqs[1]!.mcpServers!.video);
    expect(h.assets.list(projectId, 'MATERIAL').map((a) => a.status)).toEqual(['DONE', 'DONE']);
  });

  test('기획: 읽기 + 웹 검색·읽기 + save_plan·ask_question, 30분, 자료 분석 세션은 잇지 않는다', async () => {
    const projectId = await analyzed();
    h.stages.run(projectId, 'PLAN');
    await h.queue.idle();
    const [req] = requestsOf('mcp__video__save_plan');
    expect([...req!.allowedTools]).toEqual([...READ_RULES, ...WEB_TOOLS, 'mcp__video__save_plan', 'mcp__video__ask_question']);
    expect(req!.permissionMode).toBe('dontAsk');
    expect(req!.timeoutMs).toBe(30 * 60_000);
    expect(req!.idleTimeoutMs).toBe(IDLE_TIMEOUT_MS);
    expect(req!.resumeSessionId ?? null).toBeNull();
    expect(h.stages.current(projectId, 'PLAN')).toMatchObject({ version: 1, status: 'DRAFT' });
  });

  test('대본·장면: 웹 없이 읽기 + 그 단계 도구, 기획 세션을 이어 쓴다', async () => {
    const projectId = await analyzed();
    h.stages.run(projectId, 'PLAN');
    await h.queue.idle();
    h.stages.approve(projectId, 'PLAN', h.stages.current(projectId, 'PLAN')!.id);
    await h.queue.idle();
    h.stages.approve(projectId, 'SCRIPT', h.stages.current(projectId, 'SCRIPT')!.id);
    await h.queue.idle();
    const [script] = requestsOf('mcp__video__save_script');
    const [scenes] = requestsOf('mcp__video__save_scenes');
    expect([...script!.allowedTools]).toEqual([...READ_RULES, 'mcp__video__save_script', 'mcp__video__ask_question']);
    expect([...scenes!.allowedTools]).toEqual([...READ_RULES, 'mcp__video__save_scenes', 'mcp__video__ask_question']);
    expect(script!.resumeSessionId).toBe('stage-session');
    expect(scenes!.resumeSessionId).toBe('stage-session');
    expect(script!.timeoutMs).toBe(30 * 60_000);
    expect(h.stages.current(projectId, 'SCENES')).toMatchObject({ version: 1, status: 'DRAFT' });
  });

  test('피드백 반영: 그 단계와 같은 도구·권한, 단계 세션을 이어 쓴다', async () => {
    const projectId = await analyzed();
    h.stages.run(projectId, 'PLAN');
    await h.queue.idle();
    const v1 = h.stages.current(projectId, 'PLAN')!;
    h.stages.feedback(projectId, 'PLAN', v1.id, { text: '더 짧게', comments: [] });
    await h.queue.idle();
    const reqs = requestsOf('mcp__video__save_plan');
    expect(reqs).toHaveLength(2);
    const revise = reqs[1]!;
    expect([...revise.allowedTools]).toEqual([...reqs[0]!.allowedTools]);
    expect(revise.resumeSessionId).toBe('stage-session');
    expect(revise.timeoutMs).toBe(30 * 60_000);
    expect(revise.prompt).toContain('피드백');
    expect(h.stages.current(projectId, 'PLAN')).toMatchObject({ version: 2, status: 'DRAFT' });
    expect(h.stages.version(v1.id).status).toBe('SUPERSEDED');
  });

  test('셸·쓰기 도구 없음: 어느 요청에도 허용이 없고, 금지 목록에 있다', async () => {
    const projectId = await analyzed();
    h.stages.run(projectId, 'PLAN');
    await h.queue.idle();
    expect(h.runner.requests.length).toBeGreaterThanOrEqual(3);
    for (const req of h.runner.requests) {
      for (const writer of [...WRITE_TOOLS, 'PowerShell']) {
        expect(req.allowedTools.some((t) => t === writer || t.startsWith(`${writer}(`))).toBe(false);
      }
      expect(req.disallowedTools).toEqual(expect.arrayContaining([...WRITE_TOOLS]));
      expect(req.permissionMode).toBe('dontAsk');
      expect(req.sandbox ?? null).toBeNull();
    }
    expect(DEFAULT_DISALLOWED_TOOLS).toContain('PowerShell');
  });

  test('읽기는 프로젝트 폴더 안으로만: 읽기 도구는 이름만이 아니라 ./** 경로 규칙으로 허용한다', async () => {
    const projectId = await analyzed();
    h.stages.run(projectId, 'PLAN');
    await h.queue.idle();
    expect(READ_RULES).toEqual(['Read(./**)', 'Glob(./**)', 'Grep(./**)']);
    expect(h.runner.requests.length).toBeGreaterThanOrEqual(3);
    for (const req of h.runner.requests) {
      // 이름만 적은 읽기 도구는 어느 경로든 읽힌다(실측) — 어느 요청에도 없어야 한다
      for (const reader of ['Read', 'Glob', 'Grep']) {
        expect(req.allowedTools).not.toContain(reader);
        expect(req.allowedTools.filter((t) => t.startsWith(`${reader}(`))).toEqual([`${reader}(./**)`]);
      }
      // 규칙의 ./ 는 작업 디렉터리 기준 — 작업 디렉터리가 프로젝트 폴더여야 한다
      expect(req.cwd).toBe(join(h.home, 'projects', String(projectId)));
      expect(req.permissionMode).toBe('dontAsk');
    }
  });

  test('spec: 다시 하기는 그 단계의 표를 따른다', () => {
    h = harness();
    expect(specFor('REVISE', 'SCRIPT')).toEqual(specFor('SCRIPT', 'SCRIPT'));
    expect(specFor('MATERIAL', null).session).toBe('new');
    expect(specFor('PLAN', 'PLAN').session).toBe('stage');
  });
});

describe('세션과 결과', () => {
  test('이어 쓸 세션이 없으면 새 세션으로 한 번 더 돈다', async () => {
    let first = true;
    h = harness({
      start: true,
      respond: async (req, tools) => {
        if (req.resumeSessionId && first) {
          first = false;
          throw new AgentError('claude(agent) 실패 (exit=1): No conversation found with session ID stage-session');
        }
        return behave(req, tools);
      },
    });
    const p = h.projects.create('세션');
    h.assets.writeBrief(p.id, '설명.md', '설명');
    h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    h.stages.approve(p.id, 'PLAN', h.stages.current(p.id, 'PLAN')!.id);
    await h.queue.idle();
    const scripts = requestsOf('mcp__video__save_script');
    expect(scripts.map((r) => r.resumeSessionId ?? null)).toEqual(['stage-session', null]);
    expect(h.stages.current(p.id, 'SCRIPT')).not.toBeNull();
    const events = h.jobs.events(h.jobs.list({ kinds: ['SCRIPT'] })[0]!.id).map((e) => e.message);
    expect(events.some((m) => m.includes('새 세션'))).toBe(true);
  });

  test('기록 도구를 부르지 않으면 실패, 질문만 남겼으면 완료(판 없음)', async () => {
    let calls = 0;
    h = harness({
      start: true,
      respond: async (_req, tools) => {
        calls++;
        if (calls === 1) {
          await tools.call('mcp__video__ask_question', { question: '대상은?', why: '말투' });
        }
        return {};
      },
    });
    const p = h.projects.create('빈 결과');
    h.assets.writeBrief(p.id, '설명.md', '설명');
    const asked = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(asked.id)).toMatchObject({ status: 'DONE', result: { saved: false, questions: 1 } });
    expect(h.stages.current(p.id, 'PLAN')).toBeNull();
    // 질문에 답하고 다시 시작했는데 아무것도 남기지 않으면 실패
    h.stages.answer(p.id, h.stages.questions(p.id)[0]!.id, '개발자');
    const empty = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(empty.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('save_plan') });
  });

  test('앞 작업이 남긴 열린 질문을 다시 물었으면 이번 작업도 「질문만 남김」(실패가 아니다)', async () => {
    let calls = 0;
    h = harness({
      start: true,
      respond: async (_req, tools) => {
        calls++;
        await tools.call('mcp__video__ask_question', { question: '대상은?', why: '말투' });
        if (calls === 1) {
          // 질문을 남긴 뒤 실패한 작업(시간 초과 등)
          throw new Error('끊김');
        }
        return {};
      },
    });
    const p = h.projects.create('다시 물음');
    h.assets.writeBrief(p.id, '설명.md', '설명');
    const failed = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(failed.id)).toMatchObject({ status: 'FAILED' });
    const again = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    // 같은 질문은 하나로 남고(앞 작업의 것), 이번 작업은 그 질문을 돌려받았으므로 물은 것으로 센다
    expect(h.stages.questions(p.id)).toHaveLength(1);
    expect(h.stages.questions(p.id)[0]).toMatchObject({ jobId: failed.id, status: 'OPEN' });
    expect(h.jobs.find(again.id)).toMatchObject({ status: 'DONE', result: { saved: false, questions: 1 } });
  });

  test('이미 답한 질문만 다시 물었으면 물은 것이 아니다(기록이 없으면 실패)', async () => {
    let calls = 0;
    h = harness({
      start: true,
      respond: async (_req, tools) => {
        calls++;
        await tools.call('mcp__video__ask_question', { question: '대상은?', why: '말투' });
        return {};
      },
    });
    const p = h.projects.create('답한 질문');
    h.assets.writeBrief(p.id, '설명.md', '설명');
    const first = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(first.id)).toMatchObject({ status: 'DONE', result: { saved: false, questions: 1 } });
    h.stages.answer(p.id, h.stages.questions(p.id)[0]!.id, '개발자');
    const second = h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    expect(calls).toBe(2);
    expect(h.jobs.find(second.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('save_plan') });
  });

  test('다시 하기가 질문만 남기면: 판은 그대로, 보낸 피드백은 그 판에 남고, 답한 뒤 같은 피드백을 다시 보낼 수 있다', async () => {
    let revises = 0;
    h = harness({
      start: true,
      respond: async (req, tools) => {
        if (!req.prompt.includes('피드백')) {
          await tools.call('mcp__video__save_plan', samplePlan() as unknown as Record<string, unknown>);
          return { sessionId: 'stage-session' };
        }
        revises++;
        await tools.call('mcp__video__ask_question', { question: '몇 초로 줄일까요?', why: '도입 길이' });
        return {};
      },
    });
    const p = h.projects.create('피드백 질문');
    h.assets.writeBrief(p.id, '설명.md', '설명');
    h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    const v1 = h.stages.current(p.id, 'PLAN')!;
    const feedback = { text: '도입을 줄여 주세요', comments: [{ item: 'meta:title', text: '더 짧게' }] };
    const revise = h.stages.feedback(p.id, 'PLAN', v1.id, feedback);
    await h.queue.idle();
    expect(h.jobs.find(revise.id)).toMatchObject({ kind: 'REVISE', status: 'DONE', result: { saved: false, questions: 1 } });
    expect(h.stages.current(p.id, 'PLAN')).toMatchObject({ id: v1.id, version: 1 });
    expect(h.stages.version(v1.id).feedback).toMatchObject(feedback);
    const view = stageView(h.stages, h.jobs, h.checks, p.id, 'PLAN');
    expect(view.lastJob).toMatchObject({ id: revise.id, kind: 'REVISE', result: { saved: false, questions: 1 } });
    expect(view.actions.feedback).toBeNull();
    // 답하고 같은 피드백을 다시 보낸다
    h.stages.answer(p.id, h.stages.questions(p.id)[0]!.id, '10초');
    h.stages.feedback(p.id, 'PLAN', v1.id, feedback);
    await h.queue.idle();
    expect(revises).toBe(2);
  });

  test('자료 분석이 분석을 남기지 않으면 자료는 실패(이유)', async () => {
    h = harness({ start: true, respond: () => ({}) });
    const p = h.projects.create('분석 없음');
    const row = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    await h.queue.idle();
    expect(h.jobs.find(row.jobId!)).toMatchObject({ status: 'FAILED' });
    expect(h.assets.get(row.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('save_material_notes') });
  });

  test('실행기 활동은 작업 이벤트에 도구 id 와 함께 남는다', async () => {
    const projectId = await analyzed();
    const job = h.jobs.list({ scope: String(projectId), kinds: ['MATERIAL'] }).at(-1)!;
    const tool = h.jobs.events(job.id).find((e) => e.kind === 'TOOL');
    expect(tool).toMatchObject({ toolUseId: 'tool-1' });
    expect(JSON.parse(tool!.detail!)).toMatchObject({ name: 'mcp__video__save_material_notes' });
  });
});
