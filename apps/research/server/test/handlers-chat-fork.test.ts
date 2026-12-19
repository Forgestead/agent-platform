import { afterEach, beforeEach, expect, test } from 'bun:test';

import { type Fixture, fixture } from './support/fixture.ts';
import { type JobRig, jobRig } from './support/jobs.ts';

// 연구 보드 「대화가 제안한 실험에 대화 맥락 잇기」: 대화가 propose_experiment 로 만든 실험은 대화 세션의 갈래(fork)를
// 실험 세션으로 받아, 승인한 실행(EXP_RUN)과 피드백 재계획이 대화 맥락을 이어받는다. 대화 세션 자체는 이어 쓰지 않는다

let f: Fixture;
let rig: JobRig;
let forks: string[];
beforeEach(() => {
  f = fixture();
  forks = [];
  rig = jobRig(f, {
    forkSession: (id) => {
      forks.push(id);
      return Promise.resolve(`${id}-fork${forks.length}`);
    },
  });
});
afterEach(async () => {
  await rig.jobs.close();
  f.cleanup();
});

const plan = (title = 'Squares') => ({
  title,
  hypothesis: 'h',
  steps: ['s'],
  commands: ['python3 x.py'],
  metrics: ['sum'],
  estimatedMinutes: 1,
});

for (const mode of ['RUN', 'WEB'] as const) {
  test(`대화(${mode})가 제안한 실험은 실험마다 대화 세션의 갈래를 받고, 실행이 그 갈래를 이어 쓴다`, async () => {
    const p = f.project();
    rig.respond(async (_req, tools) => {
      await tools.call('mcp__research__propose_experiment', plan('one'));
      await tools.call('mcp__research__propose_experiment', plan('two'));
      return { sessionId: 'CHAT-S' };
    });
    const chat = rig.jobs.chat(p.id, '실험 둘을 제안해 줘', mode);
    await rig.idle();
    expect(rig.jobs.find(chat.id).status).toBe('DONE');
    // 대화 세션은 그대로 대화의 것이다
    expect(f.projects.get(p.id).chatSessionId).toBe('CHAT-S');
    expect(forks).toEqual(['CHAT-S', 'CHAT-S']);
    const [two, one] = rig.s.experiments.list(p.id);
    expect(new Set([one!.sessionId, two!.sessionId])).toEqual(new Set(['CHAT-S-fork1', 'CHAT-S-fork2']));
    expect(rig.jobs.activity(chat.id).some((e) => e.message.includes('대화 맥락을 실험 2개에 이었습니다'))).toBe(true);

    rig.respond(() => ({}));
    rig.jobs.approve(one!.id);
    await rig.idle();
    expect(rig.requests.at(-1)?.resumeSessionId).toBe(one!.sessionId);
  });
}

test('대화가 제안한 실험의 피드백 재계획도 그 갈래를 이어 쓰고, 다음 대화는 대화 세션을 이어 쓴다', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
    return { sessionId: 'CHAT-S' };
  });
  rig.jobs.chat(p.id, '제안해 줘');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  rig.respond((req) => ({ sessionId: req.resumeSessionId ?? 'NEW' }));
  rig.jobs.replan(exp!.id, '더 작게');
  await rig.idle();
  rig.jobs.chat(p.id, '다음 질문');
  await rig.idle();
  expect(rig.requests.slice(1).map((r) => r.resumeSessionId)).toEqual(['CHAT-S-fork1', 'CHAT-S']);
  expect(rig.s.experiments.get(exp!.id).sessionId).toBe('CHAT-S-fork1');
});

test('실험을 제안하지 않은 대화는 갈래를 만들지 않는다', async () => {
  const p = f.project();
  rig.respond(() => ({ sessionId: 'CHAT-S' }));
  rig.jobs.chat(p.id, '질문');
  await rig.idle();
  expect(forks).toEqual([]);
});

test('갈래를 만들지 못하면 알리고 실험은 지금처럼 새 세션으로 돈다(대화는 성공)', async () => {
  await rig.jobs.close();
  rig = jobRig(f, { forkSession: () => Promise.reject(new Error('세션 파일 없음')) });
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
    return { sessionId: 'CHAT-S' };
  });
  const chat = rig.jobs.chat(p.id, '제안해 줘');
  await rig.idle();
  expect(rig.jobs.find(chat.id).status).toBe('DONE');
  const [exp] = rig.s.experiments.list(p.id);
  expect(exp?.sessionId).toBeNull();
  expect(rig.jobs.activity(chat.id).some((e) => e.message.includes('대화 맥락을 잇지 못해') && e.message.includes('세션 파일 없음'))).toBe(
    true,
  );

  rig.respond(() => ({}));
  rig.jobs.approve(exp!.id);
  await rig.idle();
  expect(rig.requests.at(-1)?.resumeSessionId).toBeNull();
});

test('계획 작업(EXP_PLAN)이 제안한 실험은 갈래 없이 그 계획 세션을 쓴다', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
    return { sessionId: 'PLAN-S' };
  });
  rig.jobs.plan(p.id, '아이디어');
  await rig.idle();
  expect(forks).toEqual([]);
  expect(rig.s.experiments.list(p.id)[0]?.sessionId).toBe('PLAN-S');
});
