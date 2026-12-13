import { afterEach, describe, expect, test } from 'bun:test';

import type { PlanData, ScriptData } from '../src/api/stage-data.ts';
import { type Harness, harness } from './support/harness.ts';

// 시연용 가짜 Claude 는 단계마다 쉰다(기본 0.9초). 시험에서는 쉬지 않게 모듈을 읽기 전에 정한다
process.env.VIDEO_AGENT_DEMO_STEP_MS = '0';
const { demoResponder } = await import('../scripts/demo-claude.ts');
const { seedDemo } = await import('../scripts/demo-seed.ts');

let h: Harness;

afterEach(async () => {
  await h.close();
});

/** 시연 서버(`scripts/demo-server.ts`)처럼 조립한다: 가짜 Claude 가 서비스로 자료와 판을 읽고, 예시를 넣은 뒤에 작업 줄을 돌린다. */
function demo(seed = false): Harness {
  h = harness({ respond: (req, tools) => demoResponder(() => h)(req, tools) });
  if (seed) {
    seedDemo(h);
  }
  h.start();
  return h;
}

describe('시연 서버(bun run demo)의 가짜 데이터', () => {
  test('예시 프로젝트: 분류(발표), 목표 길이(10분), 자료와 설명의 코멘트가 있다', async () => {
    demo(true);
    await h.queue.idle();
    const [p] = h.projects.list();
    expect(p).toMatchObject({ category: 'TALK', targetSec: 600, materials: { total: 1, done: 1 }, briefs: 1 });
    const [material] = h.assets.list(p!.id, 'MATERIAL');
    expect(material!.comment).toContain('2쪽');
    expect(material!.analysis?.summary).toContain(material!.comment!);
    expect(h.assets.list(p!.id, 'BRIEF')[0]!.comment).not.toBeNull();
  });

  test('가짜 기획은 목표 길이와 분류를 따른다(save_plan 검사를 통과한다)', async () => {
    demo(true);
    await h.queue.idle();
    const id = h.projects.list()[0]!.id;
    const job = h.stages.run(id, 'PLAN');
    await h.queue.idle();
    expect(h.jobs.find(job.id)).toMatchObject({ status: 'DONE', error: null });
    const v1 = h.stages.current(id, 'PLAN')!;
    const plan = v1.data as PlanData;
    expect(plan.durationSec).toBe(600);
    expect(plan.sections.reduce((sum, s) => sum + s.seconds, 0)).toBe(600);
    expect(plan.title).toContain('10분 발표');
    expect(plan.madeWith).toEqual({ category: 'TALK', targetSec: 600 });

    // 설정을 바꾸고 다시 하면 새 설정으로 고친다
    h.projects.update(id, { category: 'LECTURE', targetSec: 300 });
    const revise = h.stages.feedback(id, 'PLAN', v1.id, { text: '지금 설정에 맞춰 주세요', comments: [] });
    await h.queue.idle();
    expect(h.jobs.find(revise.id)!.status).toBe('DONE');
    const v2 = h.stages.current(id, 'PLAN')!.data as PlanData;
    expect(v2).toMatchObject({ durationSec: 300, madeWith: { category: 'LECTURE', targetSec: 300 } });
    expect(v2.sections.reduce((sum, s) => sum + s.seconds, 0)).toBe(300);
  });

  test('목표 길이가 없는 프로젝트는 앞과 같이 3분 기획, 대본까지 이어진다', async () => {
    demo();
    const p = h.projects.create('분류 없음');
    h.assets.writeBrief(p.id, '요청.md', '# 요청');
    h.stages.run(p.id, 'PLAN');
    await h.queue.idle();
    const v1 = h.stages.current(p.id, 'PLAN')!;
    expect(v1.data).toMatchObject({ durationSec: 180, title: '설치부터 첫 실행까지, 3분 소개' });
    h.stages.approve(p.id, 'PLAN', v1.id);
    await h.queue.idle();
    expect((h.stages.current(p.id, 'SCRIPT')!.data as ScriptData).sections).toHaveLength(5);
  });
});
