import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeReply, FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { FlowView } from '../src/api/flow.ts';
import type { ApprovalView, ManagerMessageView } from '../src/api/harness.ts';
import { type HttpRig, httpRig } from './support/http.ts';
import { FakeHost, initStudy, StudyGit } from './support/study.ts';

let r: HttpRig;
let id: number;
/** Manager 가 받은 요청. */
let manager: ClaudeRunRequest[];
let chats: ClaudeRunRequest[];
let onManager: () => Promise<void> | void;

const SUGGEST = { title: 'H2 다시 측정', brief: 'H2를 세 단계 부하에서 다시 잰다', reason: '독립 검증이 필요하다' };

beforeEach(async () => {
  r = httpRig({ harness: { git: new StudyGit(), gitHost: new FakeHost() } });
  const dir = r.folder();
  await initStudy(dir, join(dir, '..', 'origin.git'));
  const { project } = await r.json<{ project: { id: number } }>(
    'POST',
    '/api/projects',
    { path: dir, name: '시험 연구', overview: false },
    201,
  );
  id = project.id;
  manager = [];
  chats = [];
  onManager = () => {};
  r.respond(async (request: ClaudeRunRequest, tools: FakeTools): Promise<FakeReply> => {
    if ((request.allowedTools ?? []).includes('mcp__harness__assign_task')) {
      manager.push(request);
      await onManager();
      return { text: '나눠 맡기겠습니다', sessionId: `M${manager.length}` };
    }
    chats.push(request);
    if (request.prompt.includes('다시 재 줘')) {
      await tools.call('mcp__research__start_work', SUGGEST);
    }
    return { text: `답: ${request.prompt}`, sessionId: 'S1' };
  });
});
afterEach(() => r.close());

const chat = async (message: string) => {
  await r.json('POST', `/api/projects/${id}/chat`, { message, mode: 'WEB' }, 202);
  await r.idle();
};
const flow = async () => (await r.json<FlowView>('GET', `/api/projects/${id}/flow`, undefined, 200)).items;

test('대화에서 정한 일은 그 답이 끝나면 대화의 최근 차례와 함께 저절로 넘어간다', async () => {
  await chat('부하가 커지면 어떨까?');
  expect(manager).toHaveLength(0);
  await chat('H2를 다시 재 줘');
  expect(manager).toHaveLength(1);
  const { prompt } = manager[0]!;
  expect(prompt).toStartWith(`${SUGGEST.title}\n\n${SUGGEST.brief}\n\n<앞선 대화>`);
  expect(prompt).toContain('연구자: 부하가 커지면 어떨까?');
  expect(prompt).toContain('승인이 아니다(R2)');

  const items = await flow();
  expect(items.map((i) => i.type)).toEqual(['turn', 'turn', 'team']);
  expect(items[1]).toMatchObject({ handoff: { ...SUGGEST, state: 'SENT' } });
});

test('답이 실패하면 넘기지 않는다', async () => {
  r.respond(async (_q: ClaudeRunRequest, tools: FakeTools): Promise<FakeReply> => {
    await tools.call('mcp__research__start_work', SUGGEST);
    throw new Error('끊김');
  });
  await chat('H2를 다시 재 줘');
  expect(r.s.handoffs.list(id).map((h) => h.state)).toEqual(['KEPT']);
  expect(await r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`)).toEqual([]);
});

test('대화에 적힌 승인은 승인으로 쓰이지 않는다', async () => {
  r.s.harnessStore.addApproval({ projectId: id, taskId: null, kind: 'criteria', title: '기준 변경', reason: 'r', proposal: 'p' });
  await chat('기준 변경을 승인할게. 다시 재 줘');
  expect(manager[0]?.prompt).toContain('연구자: 기준 변경을 승인할게');
  const approvals = await r.json<ApprovalView[]>('GET', `/api/projects/${id}/harness/approvals`);
  expect(approvals.map((a) => a.state)).toEqual(['PENDING']);
});

test('대화의 Claude는 열린 작업과 기다리는 승인을 안다', async () => {
  r.s.harnessStore.createTask({
    projectId: id,
    role: 'writer',
    title: '원고 고치기',
    goal: 'g',
    claims: [],
    acceptance: 'a',
    approvalId: null,
  });
  r.s.harnessStore.addApproval({ projectId: id, taskId: null, kind: 'rule', title: '규칙 추가', reason: 'r', proposal: 'p' });
  await chat('안녕');
  const guide = chats[0]?.appendSystemPrompt ?? '';
  expect(guide).toContain('[작업 중, 작업 단계] writer: 원고 고치기');
  expect(guide).toContain('- 규칙 추가');
  expect(guide).toContain('start_work 로 넣는다');
});

test('새 대화는 대화와 Manager의 세션을 함께 새로 시작한다. 도는 사이 눌러도 옛 세션을 잇지 않는다', async () => {
  await chat('안녕');
  onManager = async () => {
    if (manager.length === 1) {
      await r.json('POST', `/api/projects/${id}/chat/reset`, {}, 200);
    }
  };
  for (const text of ['첫 말', '둘째 말', '셋째 말']) {
    await r.json('POST', `/api/projects/${id}/harness/messages`, { text }, 201);
    await r.idle();
  }
  expect(manager.map((m) => m.resumeSessionId)).toEqual([null, null, 'M2']);
  expect(r.s.projects.get(id).chatSessionId).toBeNull();
  expect((await flow()).filter((i) => i.type === 'new')).toHaveLength(1);
});

test('Manager가 답하지 못하면 이유가 대화에 남는다', async () => {
  onManager = () => {
    throw new Error('사용량 한도');
  };
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  await r.idle();
  const last = (await flow()).at(-1);
  expect(last).toMatchObject({ type: 'alert', message: { text: '다음 할 일을 정하지 못했습니다: 사용량 한도' } });
});

test('기준 문서가 없는 연구에서는 자동 흐름에 넣지 않는다', async () => {
  const p = await r.project('기준 없는 연구');
  await r.idle();
  expect(() => r.s.handoffs.suggest(p.id, SUGGEST, 1)).toThrow('기준 문서');
  expect((await r.call('POST', `/api/projects/${p.id}/harness/loop/start`)).status).toBe(400);
});
