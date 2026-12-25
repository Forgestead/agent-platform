import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, test } from 'bun:test';
import { zipSync } from 'fflate';

import type { PlanData } from '../src/api/stage-data.ts';
import type { AssetView, BriefView, JobDetail, JobView, ProjectDetail, ProjectSummary, StageView, UploadResult } from '../src/api/types.ts';
import { rejectionText } from '../src/api/upload-text.ts';
import { MATERIAL_TOO_LARGE } from '../src/http/project-routes.ts';
import { checkContentLength } from '../src/http/respond.ts';
import { REQUEST_BODY_MAX_BYTES } from '../src/upload/check.ts';
import { buildPptx, OLD_PPT_BYTES, samplePlan, tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, type Client, client, ORIGIN } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

/** 자료는 분석을 남기고, 기획은 질문 하나와 판을 남기고, 대본은 기획의 구성으로 판을 남기는 가짜 Claude. */
async function behave(req: ClaudeRunRequest, tools: FakeTools) {
  const allowed = new Set(req.allowedTools);
  if (allowed.has('mcp__video__save_material_notes')) {
    const assetId = Number(/자료 #(\d+)/.exec(req.prompt)?.[1]);
    await tools.call('mcp__video__save_material_notes', {
      assetId,
      summary: '요약',
      keyPoints: ['핵심'],
      usefulSpots: [{ page: 1, note: '표지' }],
    });
  } else if (allowed.has('mcp__video__save_plan')) {
    await tools.call('mcp__video__ask_question', { question: '대상 나이는?', why: '말투' });
    const revise = req.prompt.includes('피드백');
    const plan: PlanData = { ...samplePlan(1, revise ? '고친 기획' : '첫 기획'), durationSec: revise ? 45 : 60 };
    await tools.call('mcp__video__save_plan', plan as unknown as Record<string, unknown>);
  } else if (allowed.has('mcp__video__save_script')) {
    await tools.call('mcp__video__save_script', {
      sections: [
        { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '' },
        { id: 'body', name: '본론', seconds: 45, narration: '본론', onScreenText: '' },
      ],
    });
  }
  return { sessionId: 'session-1' };
}

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function newProject(c: Client): Promise<number> {
  const res = await c.json('POST', '/api/projects', { name: '  신제품 소개  ' });
  expect(res.status).toBe(201);
  const detail = await body<ProjectDetail>(res);
  expect(detail.project).toMatchObject({ name: '신제품 소개', stage: 'MATERIAL', briefs: 0 });
  expect(detail.planBlocked).toContain('자료');
  return detail.project.id;
}

describe('프로젝트·자료·설명 API', () => {
  test('만들기, 목록, 이름 바꾸기, 지우기(폴더째)', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    expect(existsSync(join(h.home, 'projects', String(id), 'materials'))).toBe(true);
    expect(await body<ProjectSummary[]>(await c.get('/api/projects'))).toHaveLength(1);
    expect((await body<ProjectDetail>(await c.json('PATCH', `/api/projects/${id}`, { name: '새 이름' }))).project.name).toBe('새 이름');
    expect((await c.json('POST', '/api/projects', { name: ' ' })).status).toBe(400);
    expect((await c.json('DELETE', `/api/projects/${id}`)).status).toBe(200);
    expect(existsSync(join(h.home, 'projects', String(id)))).toBe(false);
    expect((await c.get(`/api/projects/${id}`)).status).toBe(404);
  });

  test('자료 올리기: 파일마다 검사, 받은 것과 거부한 것(옛 .ppt 안내, 설명 파일은 설명 칸으로)', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    const res = await c.upload(`/api/projects/${id}/materials`, [
      { name: '../../기획서.pdf', bytes: tinyPdf(['a', 'b']) },
      { name: 'deck.pptx', bytes: buildPptx([{ paragraphs: [['하나']], notes: ['노트'] }, { paragraphs: [['둘']] }]) },
      { name: 'old.ppt', bytes: OLD_PPT_BYTES },
      { name: '설명.md', bytes: '# 설명' },
      { name: 'fake.pdf', bytes: 'not a pdf' },
    ]);
    expect(res.status).toBe(200);
    const result = await body<UploadResult>(res);
    expect(result.added.map((a) => [a.file, a.pages, a.status])).toEqual([
      ['기획서.pdf', 2, 'NEW'],
      ['deck.pptx', 2, 'NEW'],
    ]);
    expect(result.added[1]!.extractedFile).toBe('materials/deck.pptx.md');
    expect(result.rejected.map((r) => r.file)).toEqual(['old.ppt', '설명.md', 'fake.pdf']);
    expect(result.rejected[0]!.reason).toContain('.pptx');
    expect(result.rejected[1]!.reason).toContain('설명');
    // 모두 거부면 400 과 이유
    const all = await c.upload(`/api/projects/${id}/materials`, [{ name: 'old.ppt', bytes: OLD_PPT_BYTES }]);
    expect(all.status).toBe(400);
    expect((await body<{ result: string }>(all)).result).toContain('old.ppt: ');
    // 같은 이름은 번호를 붙인다
    const again = await body<UploadResult>(await c.upload(`/api/projects/${id}/materials`, [{ name: '기획서.pdf', bytes: tinyPdf() }]));
    expect(again.added[0]!.file).toBe('기획서 (2).pdf');
  });

  test('거부 이유에는 파일 이름이 없고, 이유를 보이는 곳(rejectionText)에서 한 번만 붙는다', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    const zipWithoutSlides = zipSync({ 'docProps/app.xml': utf8('<x/>') });
    const brokenDeck = new Uint8Array([...zipSync({ 'ppt/slides/slide1.xml': utf8('<a:p/>') }).subarray(0, 56)]);
    const materials = [
      { name: 'old.ppt', bytes: OLD_PPT_BYTES },
      { name: '설명.md', bytes: '# 설명' },
      { name: 'fake.pdf', bytes: 'not a pdf' },
      { name: '보고서.docx', bytes: 'PK' },
      { name: 'empty.pptx', bytes: zipWithoutSlides },
      { name: 'broken.pptx', bytes: brokenDeck },
    ];
    const res = await c.upload(`/api/projects/${id}/materials`, materials);
    expect(res.status).toBe(400);
    const failed = await body<{ result: string; rejected: UploadResult['rejected'] }>(res);
    expect(failed.rejected.map((r) => r.file)).toEqual(materials.map((m) => m.name));
    for (const r of failed.rejected) {
      expect(r.reason).not.toContain(r.file);
      expect(failed.result.split(r.file)).toHaveLength(2);
      expect(failed.result).toContain(rejectionText(r));
    }
    // 빈 파일: Bun 의 formData() 는 빈 파일 조각의 이름을 버린다(Blob, name 없음) — 500 이 아니라 거부
    const empty = await c.upload(`/api/projects/${id}/materials`, [{ name: '빈.png', bytes: new Uint8Array() }]);
    expect(empty.status).toBe(400);
    expect((await body<{ rejected: UploadResult['rejected'] }>(empty)).rejected).toEqual([
      { file: '(이름 없음)', reason: expect.stringContaining('빈 파일') },
    ]);
    const briefs = [
      { name: 'deck.pdf', bytes: tinyPdf() },
      { name: 'memo.rtf', bytes: 'x' },
      { name: 'latin.txt', bytes: new Uint8Array([0xff, 0xfe, 0x00]) },
      { name: '빈.md', bytes: '   ' },
    ];
    const brief = await body<{ result: string; rejected: UploadResult['rejected'] }>(await c.upload(`/api/projects/${id}/briefs`, briefs));
    expect(brief.rejected.map((r) => r.file)).toEqual(briefs.map((b) => b.name));
    for (const r of brief.rejected) {
      expect(r.reason).not.toContain(r.file);
      expect(brief.result.split(r.file)).toHaveLength(2);
    }
  });

  test('본문 크기는 읽기 전에 거른다(413)', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    const res = await c.handler(
      new Request(`${BASE}/api/projects/${id}/materials`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'multipart/form-data; boundary=x',
          'Content-Length': String(REQUEST_BODY_MAX_BYTES + 1),
        },
        body: '--x--',
      }),
    );
    // Bun 이 실제 길이로 Content-Length 를 고쳐 쓰는 경우를 대비해 검사 함수도 따로 본다
    if (res.status === 413) {
      expect(((await res.json()) as { result: string }).result).toContain('200MB');
    } else {
      expect(res.status).toBe(400);
    }
    const ok = new Request(`${BASE}/x`, { method: 'POST', headers: { 'content-length': String(REQUEST_BODY_MAX_BYTES) } });
    expect(() => checkContentLength(ok, REQUEST_BODY_MAX_BYTES, '너무 큽니다')).not.toThrow();
    const big = new Request(`${BASE}/x`, { method: 'POST', headers: { 'content-length': String(REQUEST_BODY_MAX_BYTES + 1) } });
    expect(() => checkContentLength(big, REQUEST_BODY_MAX_BYTES, '너무 큽니다')).toThrow('너무 큽니다');
    expect(MATERIAL_TOO_LARGE).toContain('200MB');
  });

  test('설명: 파일 올리기(.md·.txt, UTF-8), 편집기로 쓰기·고치기, 읽기', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    const up = await body<UploadResult>(await c.upload(`/api/projects/${id}/briefs`, [{ name: '요청.md', bytes: '# 요청\n3분' }]));
    expect(up.added[0]).toMatchObject({ kind: 'BRIEF', file: '요청.md', path: 'briefs/요청.md' });
    const bad = await c.upload(`/api/projects/${id}/briefs`, [{ name: 'x.md', bytes: new Uint8Array([0xff, 0xfe, 0x00]) }]);
    expect(bad.status).toBe(400);
    const written = await c.json('POST', `/api/projects/${id}/briefs/text`, { name: '말투', text: '친근하게' });
    expect(written.status).toBe(201);
    const brief = await body<BriefView>(written);
    expect(brief).toMatchObject({ file: '말투.md', text: '친근하게' });
    const updated = await body<BriefView>(await c.json('PUT', `/api/assets/${brief.id}/text`, { text: '정중하게' }));
    expect(updated.text).toBe('정중하게');
    expect((await body<BriefView>(await c.get(`/api/assets/${brief.id}`))).text).toBe('정중하게');
    expect((await c.json('PUT', `/api/assets/${brief.id}/text`, { text: '' })).status).toBe(400);
    const detail = await body<ProjectDetail>(await c.get(`/api/projects/${id}`));
    expect(detail.briefs.map((b) => b.file)).toEqual(['요청.md', '말투.md']);
    // 설명만 있어도 기획을 시작할 수 있다
    expect(detail.planBlocked).toBeNull();
  });

  test('프로젝트 파일: materials·briefs·outputs 안만, 밖은 404', async () => {
    h = harness();
    const c = client(h);
    const id = await newProject(c);
    await c.upload(`/api/projects/${id}/materials`, [{ name: 'deck.pptx', bytes: buildPptx([{ paragraphs: [['장']] }]) }]);
    const md = await c.get(`/api/projects/${id}/files/materials/deck.pptx.md`);
    expect(md.status).toBe(200);
    expect(md.headers.get('content-type')).toContain('text/markdown');
    expect(await md.text()).toContain('## 슬라이드 1');
    const pptx = await c.get(`/api/projects/${id}/files/materials/deck.pptx?download=1`);
    expect(pptx.headers.get('content-disposition')).toContain('attachment');
    // `..` 는 주소를 만들 때 풀려 다른 라우트(400)로 가거나, 폴더 밖이라 404 — 어느 쪽도 파일을 내주지 않는다
    for (const path of ['../../video-agent.db', '%2e%2e/%2e%2e/.env', 'materials/../../../x', 'materials/%2e%2e/%2e%2e/x', 'other/a', '']) {
      expect([400, 404]).toContain((await c.get(`/api/projects/${id}/files/${path}`)).status);
    }
  });
});

describe('단계 API(기획 -> 질문 답 -> 피드백 -> 새 판 -> 승인 -> 대본)', () => {
  test('한 바퀴', async () => {
    h = harness({ start: true, respond: behave });
    const c = client(h);
    const id = await newProject(c);
    await c.upload(`/api/projects/${id}/materials`, [{ name: 'a.pdf', bytes: tinyPdf() }]);
    // 분석 전에는 기획을 거부한다(409)
    const early = await c.json('POST', `/api/projects/${id}/stages/plan/run`);
    expect([409, 202]).toContain(early.status);
    await h.queue.idle();
    const detail = await body<ProjectDetail>(await c.get(`/api/projects/${id}`));
    expect(detail.materials[0]).toMatchObject({ status: 'DONE', analysis: { summary: '요약' } });
    if (early.status === 409) {
      expect(detail.planBlocked).toBeNull();
      expect((await c.json('POST', `/api/projects/${id}/stages/plan/run`)).status).toBe(202);
      await h.queue.idle();
    }

    let plan = await body<StageView>(await c.get(`/api/projects/${id}/stages/plan`));
    expect(plan.versions.map((v) => [v.version, v.status])).toEqual([[1, 'DRAFT']]);
    expect(plan.currentId).toBe(plan.versions[0]!.id);
    expect(plan.versions[0]!.markdownPath).toBe('outputs/plan.v1.md');
    expect(plan.versions[0]!.diff).toMatchObject({ fromVersion: null });
    expect(plan.actions).toMatchObject({ approve: null, feedback: null, run: expect.stringContaining('피드백') });
    expect(plan.lastJob).toMatchObject({ kind: 'PLAN', stage: 'PLAN', status: 'DONE' });
    expect(plan.activeJob).toBeNull();
    expect(plan.questions).toMatchObject([{ text: '대상 나이는?', status: 'OPEN' }]);
    expect(plan.upstream).toEqual({ plan: null, script: null });

    // 질문 답
    const answered = await c.json('POST', `/api/projects/${id}/questions/${plan.questions[0]!.id}/answer`, { answer: '30대' });
    expect(await body<unknown>(answered)).toMatchObject({ status: 'ANSWERED', answer: '30대' });

    // 피드백(전체 + 항목) -> 다시 하기 -> 2판
    const v1 = plan.versions[0]!;
    const fb = await c.json('POST', `/api/projects/${id}/stages/plan/versions/${v1.id}/feedback`, {
      text: '더 짧게',
      comments: [{ item: 'meta:durationSec', text: '45초로' }],
    });
    expect(fb.status).toBe(202);
    // 다시 하기는 고치는 단계를 함께 알린다(화면이 작업의 화면을 찾는다)
    expect(await body<JobView>(fb)).toMatchObject({ kind: 'REVISE', stage: 'PLAN', title: '피드백 반영: 기획 v1 피드백' });
    // 다시 하기가 도는 동안 승인·피드백은 막힌다
    const during = await body<StageView>(await c.get(`/api/projects/${id}/stages/plan`));
    if (during.activeJob !== null) {
      expect(during.actions.approve).toContain('작업');
    }
    await h.queue.idle();
    plan = await body<StageView>(await c.get(`/api/projects/${id}/stages/plan`));
    expect(plan.versions.map((v) => [v.version, v.status])).toEqual([
      [2, 'DRAFT'],
      [1, 'SUPERSEDED'],
    ]);
    expect(plan.versions[1]!.feedback).toMatchObject({ text: '더 짧게', comments: [{ item: 'meta:durationSec', text: '45초로' }] });
    expect(plan.versions[0]!.diff).toMatchObject({ fromVersion: 1 });
    expect(plan.versions[0]!.diff.changed).toBeGreaterThan(0);
    // 지난 판은 승인할 수 없다(409)
    expect((await c.json('POST', `/api/projects/${id}/stages/plan/versions/${v1.id}/approve`)).status).toBe(409);

    // 승인 -> 대본 접수
    const ok = await c.json('POST', `/api/projects/${id}/stages/plan/versions/${plan.versions[0]!.id}/approve`);
    expect(ok.status).toBe(200);
    expect(await body<unknown>(ok)).toMatchObject({ next: { kind: 'SCRIPT', title: '대본 만들기' } });
    await h.queue.idle();
    const script = await body<StageView>(await c.get(`/api/projects/${id}/stages/script`));
    expect(script.versions).toHaveLength(1);
    expect(script.upstream.plan).toMatchObject({ version: 2, status: 'APPROVED' });
    expect((await body<ProjectSummary[]>(await c.get('/api/projects')))[0]).toMatchObject({
      stage: 'SCRIPT',
      reviewPending: true,
      openQuestions: 0,
      stages: { PLAN: { version: 2, status: 'APPROVED' }, SCRIPT: { version: 1, status: 'DRAFT' }, SCENES: null },
    });

    // 단계 문서 파일
    const md = await c.get(`/api/projects/${id}/files/outputs/plan.v2.md`);
    expect(await md.text()).toContain('# 기획 v2: 고친 기획');

    // 작업 목록·상세·중단
    const jobs = await body<JobView[]>(await c.get(`/api/jobs?projectId=${id}`));
    expect(jobs.map((j) => j.kind as string)).toEqual(['CHECK', 'SCRIPT', 'REVISE', 'PLAN', 'MATERIAL'].slice(0, jobs.length));
    expect(jobs.map((j) => j.stage as string | null)).toEqual(['SCRIPT', 'SCRIPT', 'PLAN', 'PLAN', null].slice(0, jobs.length));
    const detailJob = await body<JobDetail>(await c.get(`/api/jobs/${jobs[0]!.id}`));
    expect(detailJob.events.some((e) => e.kind === 'TOOL')).toBe(true);
    expect(await body<unknown>(await c.json('POST', `/api/jobs/${jobs[0]!.id}/abort`))).toEqual({ ok: true, aborted: false });
    expect((await c.json('POST', '/api/jobs/999/abort')).status).toBe(404);
  });

  test('자료 다시 분석과 지우기', async () => {
    h = harness({ start: true, respond: () => ({}) });
    const c = client(h);
    const id = await newProject(c);
    const up = await body<UploadResult>(await c.upload(`/api/projects/${id}/materials`, [{ name: 'a.pdf', bytes: tinyPdf() }]));
    await h.queue.idle();
    const failed = await body<AssetView>(await c.get(`/api/assets/${up.added[0]!.id}`));
    expect(failed).toMatchObject({ status: 'FAILED', error: expect.stringContaining('save_material_notes') });
    const retried = await body<AssetView>(await c.json('POST', `/api/assets/${failed.id}/retry`));
    expect(retried.jobId).not.toBe(failed.jobId);
    await h.queue.idle();
    expect((await c.json('DELETE', `/api/assets/${failed.id}`)).status).toBe(200);
    expect(existsSync(join(h.home, 'projects', String(id), 'materials', 'a.pdf'))).toBe(false);
    expect((await c.get(`/api/assets/${failed.id}`)).status).toBe(404);
  });
});
