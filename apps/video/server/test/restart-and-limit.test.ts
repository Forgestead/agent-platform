import { afterEach, describe, expect, test } from 'bun:test';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import { job } from '@forgestead/agent-core/jobs/schema.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { eq } from 'drizzle-orm';

import { type Harness, harness } from './support/harness.ts';
import { tinyPdf } from './support/fixtures.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

/** 자료 분석을 남기는 가짜 Claude. */
async function analyze(prompt: string, tools: FakeTools) {
  const assetId = Number(/자료 #(\d+)/.exec(prompt)?.[1]);
  await tools.call('mcp__video__save_material_notes', { assetId, summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
  return {};
}

/** 앞 프로세스가 남긴 작업 상태를 DB 에 바로 쓴다(이벤트 없이 — 그 프로세스가 알리기 전에 죽은 것처럼). */
function setJobStatus(id: number, status: 'RUNNING' | 'DONE' | 'ABORTED') {
  h.database.db.update(job).set({ status }).where(eq(job.id, id)).run();
}

describe('재시작: 자료 상태를 작업 결과에 맞춘다(boot/services.ts 의 start)', () => {
  test('돌던 분석(RUNNING)은 실패로 닫히고, 자료도 실패(이유: 재시작으로 끊김)', async () => {
    h = harness({ start: false });
    const p = h.projects.create('재시작');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    setJobStatus(a.jobId!, 'RUNNING');
    h.assets.markAnalyzing(a.id, a.jobId!);
    h.start();
    await h.queue.idle();
    expect(h.jobs.find(a.jobId!)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('재시작') });
    expect(h.assets.get(a.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('재시작') });
  });

  test('분석을 남기고 끝났는데 자료가 「분석 중」으로 남았으면 DONE 으로', async () => {
    h = harness({ start: false });
    const p = h.projects.create('끝난 뒤 죽음');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    h.assets.markAnalyzing(a.id, a.jobId!);
    h.assets.saveNotes(a.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    setJobStatus(a.jobId!, 'DONE');
    expect(h.assets.get(a.id).status).toBe('ANALYZING');
    h.start();
    await h.queue.idle();
    expect(h.assets.get(a.id)).toMatchObject({ status: 'DONE', error: null });
  });

  test('줄에서 중단된(ABORTED) 분석의 자료는 실패(이유: 중단)', async () => {
    h = harness({ start: false });
    const p = h.projects.create('중단');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    setJobStatus(a.jobId!, 'ABORTED');
    h.start();
    await h.queue.idle();
    expect(h.assets.get(a.id)).toMatchObject({ status: 'FAILED', error: '분석을 중단했습니다.' });
  });

  test('줄에 남은(QUEUED) 분석은 재시작 뒤 돌아 끝난다', async () => {
    h = harness({ start: false, respond: (req, tools) => analyze(req.prompt, tools) });
    const p = h.projects.create('남은 줄');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    expect(h.jobs.find(a.jobId!)?.status).toBe('QUEUED');
    h.start();
    await h.queue.idle();
    expect(h.jobs.find(a.jobId!)?.status).toBe('DONE');
    expect(h.assets.get(a.id).status).toBe('DONE');
  });
});

describe('Claude 사용량 한도', () => {
  test('분석 중 한도에 걸리면: 그 작업과 자료는 실패(한도 이유), 줄은 리셋까지 멈추고, 다음 분석은 줄에 남는다', async () => {
    const reset = new Date(Date.now() + 3_600_000);
    let calls = 0;
    h = harness({
      start: true,
      respond: () => {
        calls++;
        throw new UsageLimitError('limit reached', reset, 0);
      },
    });
    const p = h.projects.create('한도');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    const b = h.assets.addMaterial(p.id, 'b.pdf', tinyPdf());
    await h.queue.idle();
    expect(calls).toBe(1);
    expect(h.jobs.find(a.jobId!)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('한도') });
    expect(h.assets.get(a.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('한도') });
    expect(h.queue.status().pausedUntil?.getTime()).toBe(reset.getTime());
    expect(h.jobs.find(b.jobId!)?.status).toBe('QUEUED');
    expect(h.assets.get(b.id).status).toBe('NEW');
    // 남은 분석이 끝나기 전에는 기획을 시작하지 않는다(이유에 자료 이름)
    expect(() => h.stages.run(p.id, 'PLAN')).toThrow('b.pdf');
  });
});
