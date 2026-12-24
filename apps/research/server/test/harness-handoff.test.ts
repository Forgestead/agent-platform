import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeReply, FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { FlowView } from '../src/api/flow.ts';
import type { ApprovalView, HandoffView, ManagerMessageView } from '../src/api/harness.ts';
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
      await tools.call('mcp__research__suggest_handoff', SUGGEST);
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
const suggested = async (): Promise<HandoffView> => {
  await chat('H2를 다시 재 줘');
  const item = (await flow()).find((i) => i.type === 'turn' && i.handoff !== null);
  return (item as { handoff: HandoffView }).handoff;
};
const path = (h: HandoffView) => `/api/projects/${id}/harness/handoffs/${h.id}`;

test('제안만으로는 Manager가 돌지 않는다. 맡기면 고친 글과 그 대화가 함께 가고, 한 번만 맡긴다', async () => {
  await chat('부하가 커지면 어떨까?');
  const h = await suggested();
  expect(h).toMatchObject({ ...SUGGEST, state: 'SUGGESTED', sentText: null });
  expect(manager).toHaveLength(0);

  const sent = await Promise.all([
    r.call('POST', path(h), { accept: true, text: '고친 내용' }),
    r.call('POST', path(h), { accept: true, text: '고친 내용' }),
  ]);
  expect(sent.map((x) => x.status).sort()).toEqual([200, 409]);
  await r.idle();
  expect(manager).toHaveLength(1);
  const { prompt } = manager[0]!;
  expect(prompt).toStartWith('고친 내용\n\n<앞선 대화>');
  expect(prompt).toContain('연구자: 부하가 커지면 어떨까?');
  expect(prompt).toContain('승인이 아니다(R2)');

  const items = await flow();
  expect(items.map((i) => i.type)).toEqual(['turn', 'turn', 'team']);
  expect(items[1]).toMatchObject({ handoff: { state: 'SENT', sentText: '고친 내용' } });
  // 대화 기록에는 사람이 보낸 글만 남는다(넘긴 자료는 남기지 않는다)
  const messages = await r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`);
  expect(messages[0]?.text).toBe('고친 내용');
});

test('여기서 계속하기는 저장되고, 그 뒤에는 맡길 수 없다. 빈 글과 다른 프로젝트의 제안은 거부한다', async () => {
  const h = await suggested();
  expect((await r.call('POST', path(h), { accept: true, text: '  ' })).status).toBe(400);
  const other = await r.project('다른 연구');
  expect((await r.call('POST', `/api/projects/${other.id}/harness/handoffs/${h.id}`, { accept: true, text: 'x' })).status).toBe(400);
  expect(await r.json<HandoffView>('POST', path(h), { accept: false }, 200)).toMatchObject({ state: 'KEPT' });
  expect((await r.call('POST', path(h), { accept: true, text: 'x' })).status).toBe(409);
  expect(manager).toHaveLength(0);
});

test('입력 칸에서 바로 맡겨도 지금 대화가 함께 간다. 대화에 적힌 승인은 승인으로 쓰이지 않는다', async () => {
  r.s.harnessStore.addApproval({ projectId: id, taskId: null, kind: 'criteria', title: '기준 변경', reason: 'r', proposal: 'p' });
  await chat('기준 변경을 승인할게');
  await r.json('POST', `/api/projects/${id}/harness/handoffs`, { text: '기준대로 진행해 줘' }, 201);
  await r.idle();
  expect(manager[0]?.prompt).toContain('연구자: 기준 변경을 승인할게');
  const approvals = await r.json<ApprovalView[]>('GET', `/api/projects/${id}/harness/approvals`);
  expect(approvals.map((a) => a.state)).toEqual(['PENDING']);
  // 연구팀에 덧붙이는 말에는 대화를 다시 싣지 않는다
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '하나 더' }, 201);
  await r.idle();
  expect(manager[1]?.prompt).toBe('하나 더');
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
  expect(guide).toContain('suggest_handoff 로 맡기기를 제안한다');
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
  expect(last).toMatchObject({ type: 'alert', message: { text: '연구팀이 답하지 못했습니다: 사용량 한도' } });
});

test('기준 문서가 없는 연구에서는 제안도 맡기기도 받지 않는다', async () => {
  const p = await r.project('기준 없는 연구');
  await r.idle();
  expect(() => r.s.handoffs.suggest(p.id, SUGGEST, 1)).toThrow('기준 문서');
  expect((await r.call('POST', `/api/projects/${p.id}/harness/handoffs`, { text: 'x' })).status).toBe(400);
});
