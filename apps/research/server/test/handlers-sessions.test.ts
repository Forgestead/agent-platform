import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AgentError } from '@forgestead/agent-core/claude/types.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { NO_ANALYSIS, NO_RESULT } from '../src/jobs/job-service.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { type JobRig, jobRig } from './support/jobs.ts';

let f: Fixture;
let rig: JobRig;
beforeEach(() => {
  f = fixture();
  rig = jobRig(f);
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

test('대화는 프로젝트마다 한 세션을 이어 쓰고, 새 대화면 새 세션', async () => {
  const p = f.project();
  const q = f.project('다른 연구');
  rig.respond((req) => ({ sessionId: req.resumeSessionId ?? `S-${req.cwd === p.root ? 'p' : 'q'}` }));
  rig.jobs.chat(p.id, '첫 질문');
  await rig.idle();
  rig.jobs.chat(p.id, '둘째 질문');
  rig.jobs.chat(q.id, '다른 프로젝트');
  await rig.idle();
  expect(rig.requests.map((r) => r.resumeSessionId)).toEqual([null, 'S-p', null]);
  expect(f.projects.get(p.id).chatSessionId).toBe('S-p');
  rig.jobs.resetChat(p.id);
  rig.jobs.chat(p.id, '새 대화');
  await rig.idle();
  expect(rig.requests[3]?.resumeSessionId).toBeNull();
});

// 시작 세션이 있을 때(OLD)와 없을 때(null: 새 프로젝트의 첫 글, 「새 대화」 바로 뒤 첫 글) 둘 다
for (const before of ['OLD', null] as const) {
  test(`대화가 실행 중에 「새 대화」를 누르면 끝난 뒤에도 그 대화의 세션을 저장하지 않는다(시작 세션 ${before ?? '없음'})`, async () => {
    const p = f.project();
    f.projects.setChatSession(p.id, before);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    rig.respond(
      async (req) => {
        started();
        await gate;
        return { sessionId: req.resumeSessionId ?? 'S1' };
      },
      (req) => ({ sessionId: req.resumeSessionId ?? 'S2' }),
    );
    rig.jobs.chat(p.id, '긴 질문');
    await running;
    rig.jobs.resetChat(p.id);
    release();
    await rig.idle();
    expect(rig.requests[0]?.resumeSessionId).toBe(before);
    expect(f.projects.get(p.id).chatSessionId).toBeNull();
    rig.jobs.chat(p.id, '다음 글');
    await rig.idle();
    expect(rig.requests[1]?.resumeSessionId).toBeNull();
    expect(f.projects.get(p.id).chatSessionId).toBe('S2');
  });
}

test('이어 쓸 세션이 없어졌으면 알리고 새 세션으로 한 번 더 돈다', async () => {
  const p = f.project();
  f.projects.setChatSession(p.id, 'GONE');
  rig.respond(
    () => {
      throw new AgentError('claude(agent) 실패 (exit=1): No conversation found with session ID: GONE');
    },
    () => ({ sessionId: 'NEW' }),
  );
  const job = rig.jobs.chat(p.id, '질문');
  await rig.idle();
  expect(rig.requests.map((r) => r.resumeSessionId)).toEqual(['GONE', null]);
  expect(rig.jobs.find(job.id).status).toBe('DONE');
  expect(f.projects.get(p.id).chatSessionId).toBe('NEW');
  expect(rig.jobs.activity(job.id).some((e) => e.message.includes('새 세션으로 시작합니다'))).toBe(true);
});

test('실험 실행이 이어 쓸 세션이 없어 새 세션으로 다시 돌면, 두 번 모두 그 실행만의 임시 폴더를 받고 끝나면 지운다', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
    return { sessionId: 'GONE' };
  });
  rig.jobs.plan(p.id, '아이디어');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);

  const temps: { readonly dir: string; readonly during: boolean }[] = [];
  const seenTemp = (dir: string | undefined) => temps.push({ dir: dir ?? '', during: dir !== undefined && existsSync(dir) });
  rig.respond(
    (req) => {
      seenTemp(req.extraEnv?.CLAUDE_CODE_TMPDIR);
      throw new AgentError('claude(agent) 실패 (exit=1): No conversation found with session ID: GONE');
    },
    async (req, tools) => {
      seenTemp(req.extraEnv?.CLAUDE_CODE_TMPDIR);
      await tools.call('mcp__research__record_experiment_result', {
        experimentId: exp!.id,
        status: 'SUCCESS',
        metrics: [],
        artifacts: [],
        conclusion: '맞다',
        verdict: 'SUPPORTED',
        reproduction: { commands: [], environment: [] },
      });
      return { sessionId: 'NEW' };
    },
  );
  const run = rig.jobs.approve(exp!.id);
  await rig.idle();
  expect(rig.requests.slice(1).map((r) => r.resumeSessionId)).toEqual(['GONE', null]);
  expect(rig.jobs.find(run.id).status).toBe('DONE');
  expect(temps.length).toBe(2);
  expect(temps[0]!.dir).not.toBe(temps[1]!.dir);
  for (const t of temps) {
    expect(t.dir).toMatch(/\/tmp\/ra-[^/]+$/);
    expect(t.during).toBe(true);
    expect(existsSync(t.dir)).toBe(false);
  }
});

test('실험은 계획 -> 실행 -> 재계획이 한 세션을 이어 쓰고, 다른 작업은 늘 새 세션', async () => {
  const p = f.project();
  rig.respond(async (req, tools) => {
    if (req.allowedTools.includes('mcp__research__propose_experiment') && req.resumeSessionId === null) {
      await tools.call('mcp__research__propose_experiment', plan());
      return { sessionId: 'EXP-S' };
    }
    return {};
  });
  rig.jobs.plan(p.id, '아이디어');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  expect(exp?.sessionId).toBe('EXP-S');

  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', { ...plan(), steps: ['수정한 단계'] });
  });
  rig.jobs.replan(exp!.id, '단계를 줄여 줘');
  await rig.idle();
  expect(rig.requests[1]?.resumeSessionId).toBe('EXP-S');
  expect(rig.requests[1]?.prompt).toContain('피드백: 단계를 줄여 줘');
  expect(rig.s.experiments.list(p.id).length).toBe(1);
  expect(rig.s.experiments.get(exp!.id).plan.steps).toEqual(['수정한 단계']);

  rig.respond(async (_req, tools) => {
    writeFileSync(join(p.root, 'experiments/001-squares/out.csv'), 'a\n1\n');
    await tools.call('mcp__research__record_experiment_result', {
      experimentId: exp!.id,
      status: 'SUCCESS',
      metrics: [{ name: 'sum', value: 385 }],
      artifacts: ['out.csv'],
      conclusion: '맞다',
      verdict: 'SUPPORTED',
      reproduction: { commands: [], environment: [] },
    });
  });
  const run = rig.jobs.approve(exp!.id);
  await rig.idle();
  expect(rig.requests[2]?.resumeSessionId).toBe('EXP-S');
  expect(rig.s.experiments.get(exp!.id)).toMatchObject({
    status: 'DONE',
    runJobId: run.id,
    artifacts: ['experiments/001-squares/out.csv'],
  });

  rig.respond(() => ({ sessionId: 'X' }));
  rig.jobs.status(p.id);
  rig.jobs.status(p.id);
  await rig.idle();
  expect(rig.requests.slice(3).map((r) => r.resumeSessionId)).toEqual([null, null]);
});

test('피드백은 계획 단계 실험에만, 빈 글은 받지 않는다', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  expect(() => rig.jobs.replan(exp!.id, ' ')).toThrow('피드백을 입력해');
  rig.respond(() => ({}));
  rig.jobs.approve(exp!.id);
  await rig.idle();
  expect(() => rig.jobs.replan(exp!.id, '더')).toThrow('계획 단계(PLANNED)');
});

test('분석 기록 없이 끝난 분석은 FAILED와 이유, 실패도 이유를 남긴다', async () => {
  const p = f.project();
  const a = rig.s.references.addPdf(p.id, 'a.pdf', tinyPdf(['a']));
  const b = rig.s.references.addPdf(p.id, 'b.pdf', tinyPdf(['b']));
  rig.respond(
    () => ({ text: '읽었습니다' }),
    () => {
      throw new Error('PDF를 읽지 못함');
    },
  );
  rig.jobs.analyze(a);
  await rig.idle();
  rig.jobs.analyze(b);
  await rig.idle();
  expect(rig.s.references.get(a.id)).toMatchObject({ status: 'FAILED', note: NO_ANALYSIS });
  expect(rig.s.references.get(b.id).note).toContain('PDF를 읽지 못함');
});

test('분석을 마친 문헌을 다시 분석하다 실패하거나 중단해도 앞 분석으로 DONE을 지켜 비교에서 빠지지 않는다', async () => {
  const p = f.project();
  const a = rig.s.references.addPdf(p.id, 'a.pdf', tinyPdf(['a']));
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__save_paper_analysis', {
      referenceId: a.id,
      title: 'Alpha',
      authors: ['A Kim'],
      problem: 'p',
      method: 'm',
      data: 'd',
      results: 'r',
      metrics: [],
      limitations: 'l',
      keywords: ['k'],
      bibtex: '@misc{a, title={Alpha}}',
    });
  });
  rig.jobs.analyze(a);
  await rig.idle();
  expect(rig.s.references.get(a.id).status).toBe('DONE');

  rig.respond(() => {
    throw new Error('한도');
  });
  rig.jobs.analyze(rig.s.references.get(a.id));
  await rig.idle();
  const failed = rig.s.references.get(a.id);
  expect(failed).toMatchObject({ status: 'DONE', title: 'Alpha' });
  expect(failed.note).toContain('다시 분석하지 못해 앞 분석을 그대로 둡니다');
  expect(() => rig.jobs.compare(p.id)).not.toThrow();

  rig.respond(() => ({ text: '읽기만 했다' }));
  rig.jobs.analyze(rig.s.references.get(a.id));
  await rig.idle();
  expect(rig.s.references.get(a.id).status).toBe('DONE');
});

test('결과 기록 없이 끝난 실행은 FAILED, 대기 중인 채 중단한 실행은 ABORTED', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan('one'));
    await tools.call('mcp__research__propose_experiment', plan('two'));
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  const [two, one] = rig.s.experiments.list(p.id);
  // 하나가 도는 동안 다른 하나는 줄에 서 있다
  let release: () => void = () => {};
  rig.respond(() => new Promise((resolve) => (release = () => resolve({}))));
  rig.jobs.approve(one!.id);
  const queued = rig.jobs.approve(two!.id);
  expect(rig.s.experiments.get(two!.id).status).toBe('APPROVED');
  expect(rig.jobs.abort(queued.id)).toBe(true);
  await Bun.sleep(5);
  release();
  await rig.idle();
  expect(rig.s.experiments.get(one!.id)).toMatchObject({ status: 'FAILED', conclusion: NO_RESULT });
  expect(rig.s.experiments.get(two!.id).status).toBe('ABORTED');
});

test('도는 실행을 중단하면 실험은 ABORTED', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  rig.respond(
    (req) =>
      new Promise((_resolve, reject) => {
        req.signal?.addEventListener('abort', () => reject(new AgentError('중단', { aborted: true })));
      }),
  );
  const job = rig.jobs.approve(exp!.id);
  await Bun.sleep(10);
  expect(rig.s.experiments.get(exp!.id).status).toBe('RUNNING');
  rig.jobs.abort(job.id);
  await rig.idle();
  expect(rig.jobs.find(job.id).status).toBe('ABORTED');
  expect(rig.s.experiments.get(exp!.id).status).toBe('ABORTED');
});

test('작업이 남긴 기록 수: 성공한 맞춤 도구 호출만 센다', async () => {
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__record_finding', { text: '발견 하나', sourceKind: 'CHAT' });
    await tools.call('mcp__research__record_finding', { text: '발견 둘', sourceKind: 'CHAT' });
    await tools.call('mcp__research__add_todo', { text: '할 일' });
    await tools.call('mcp__research__add_todo', { text: '' });
  });
  const job = rig.jobs.chat(p.id, '정리해 줘');
  await rig.idle();
  expect(rig.jobs.records(job.id)).toEqual({ record_finding: 2, add_todo: 1 });
});

test('샌드박스를 띄우지 못해 실패한 「실행」과 실험 실행은 사람이 할 일(「웹」, bubblewrap·socat 설치)을 붙여 남긴다', async () => {
  const p = f.project();
  const unavailable = () => {
    throw new Error('Error: sandbox required but unavailable: sandbox is enabled but dependencies are missing: bwrap not installed');
  };
  rig.respond(unavailable);
  const chat = rig.jobs.chat(p.id, 'pytest 실행해 줘', 'RUN');
  await rig.idle();
  const failed = rig.jobs.store.find(chat.id);
  expect(failed?.status).toBe('FAILED');
  expect(failed?.error).toContain('샌드박스를 띄우지 못해 셸 명령을 실행하지 않았습니다. 「웹」으로 보내거나,');
  expect(failed?.error).toContain('sudo apt-get install bubblewrap socat');
  expect(failed?.error).toContain('dependencies are missing');
  // 다른 오류와 샌드박스가 없는 작업은 그대로
  rig.respond(() => {
    throw new Error('Claude Code가 끝나지 않았습니다');
  });
  const other = rig.jobs.chat(p.id, '실행해 줘', 'RUN');
  await rig.idle();
  expect(rig.jobs.store.find(other.id)?.error).toBe('Claude Code가 끝나지 않았습니다');
  rig.respond(unavailable);
  const web = rig.jobs.chat(p.id, '찾아 줘', 'WEB');
  await rig.idle();
  expect(rig.jobs.store.find(web.id)?.error).not.toContain('bubblewrap');
});

test('샌드박스 도구가 없으면(Linux의 bwrap, socat) 실험 승인과 대화 「실행」을 이유와 함께 거부한다', async () => {
  await rig.jobs.close();
  rig = jobRig(f, { sandboxMissing: ['socat'] });
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  expect(() => rig.jobs.approve(exp!.id)).toThrow('실험을 실행할 수 없습니다: 이 PC에 샌드박스 도구(socat)가 없어');
  expect(() => rig.jobs.chat(p.id, '실행해 줘', 'RUN')).toThrow('대화의 「실행」을 쓸 수 없습니다');
  expect(rig.jobs.chat(p.id, '찾아 줘', 'WEB').kind).toBe('CHAT');
});

test('Windows에서는 실험 승인(EXP_RUN 접수)을 이유와 함께 거부한다', async () => {
  await rig.jobs.close();
  rig = jobRig(f, { windows: true });
  const p = f.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan());
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  expect(() => rig.jobs.approve(exp!.id)).toThrow('Windows에서는 실험을 실행하지 않습니다');
  expect(rig.s.experiments.get(exp!.id).status).toBe('PLANNED');
  expect(rig.jobs.list(p.id, { kinds: ['EXP_RUN'] })).toEqual([]);
  expect(rig.s.experiments.runBlockedReason()).toContain('샌드박스');
});

test('긴 작업이 도는 동안에도 대화는 답하고, 무엇이 도는지 안다', async () => {
  const p = f.project();
  const other = f.project('다른 연구');
  const release = Promise.withResolvers<void>();
  rig.respond(
    async () => {
      await release.promise;
    },
    () => ({ text: '답' }),
  );
  const long = rig.jobs.status(p.id);
  const wait = rig.jobs.overview(p.id);
  const chat = rig.jobs.chat(p.id, '지금 어때?');
  const web = rig.jobs.chat(other.id, '찾아 줘', 'WEB');
  await rig.jobs.queue.idle('CHAT');
  expect([long, wait, chat, web].map((j) => rig.jobs.find(j.id).status)).toEqual(['RUNNING', 'QUEUED', 'DONE', 'DONE']);
  // 같은 프로젝트에서 도는 것만 싣는다
  expect(rig.requests[1]?.appendSystemPrompt).toContain('도는 다른 작업\n\n- 현황 정리: 현황 정리\n');
  expect(rig.requests[2]?.appendSystemPrompt).not.toContain('도는 다른 작업');
  release.resolve();
  await rig.idle();
  expect(rig.jobs.find(wait.id).status).toBe('DONE');
});
