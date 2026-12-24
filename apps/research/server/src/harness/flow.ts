import type { FlowItem } from '../api/flow.ts';
import type { ManagerMessageView, TaskView } from '../api/harness.ts';
import type { ChatTurn } from '../api/views.ts';
import type { HarnessHandoffRow } from '../db/schema.ts';
import { handoffView } from './handoff.ts';
import { BUDGET_SPENT, MANAGER_FAILED, MANAGER_FAILED_OLD, NEW_CHAT } from './messages.ts';

const TASK_NOTE = /^작업 #(\d+)/;

/**
 * 대화와 에이전트를 한 줄기로 합친다. 순수 계산이다(시험: flow.test.ts).
 * - 제안 카드로 맡긴 글은 카드가 보이므로 사람의 말로 다시 내지 않는다.
 * - 작업의 진행 알림은 그 작업 카드에 접고, 나머지 알림은 잇따른 것끼리 접는다.
 * - 세션이 바뀐 곳과 「새 대화」를 누른 곳에 구분선을 하나만 긋는다.
 */
export function mergeFlow(
  turns: readonly ChatTurn[],
  messages: readonly ManagerMessageView[],
  tasks: readonly TaskView[],
  handoffs: readonly HarnessHandoffRow[],
): FlowItem[] {
  const byJob = new Map(handoffs.map((h) => [h.jobId, h]));
  const sent = new Set(handoffs.flatMap((h) => (h.messageId === null ? [] : [h.messageId])));
  const notesOf = new Map<number, ManagerMessageView[]>(tasks.map((t) => [t.id, []]));
  const items: FlowItem[] = [];

  let session: string | null = null;
  for (const turn of turns) {
    if (turn.sessionId !== null) {
      if (session !== null && session !== turn.sessionId) {
        items.push({ type: 'new', key: `new-t${turn.jobId}`, at: turn.createdAt });
      }
      session = turn.sessionId;
    }
    const handoff = byJob.get(turn.jobId);
    items.push({
      type: 'turn',
      key: `turn-${turn.jobId}`,
      at: turn.createdAt,
      turn,
      handoff: handoff === undefined ? null : handoffView(handoff),
    });
  }
  for (const m of messages) {
    const base = { key: `msg-${m.id}`, at: m.createdAt };
    if (m.author === 'user') {
      if (!sent.has(m.id)) {
        items.push({ type: 'say', ...base, message: m });
      }
    } else if (m.author === 'manager') {
      items.push({ type: 'team', ...base, message: m });
    } else if (m.text === NEW_CHAT) {
      items.push({ type: 'new', ...base });
    } else if (m.text === BUDGET_SPENT || m.text.startsWith(MANAGER_FAILED) || m.text.startsWith(MANAGER_FAILED_OLD)) {
      items.push({ type: 'alert', ...base, message: m });
    } else {
      const notes = notesOf.get(Number(TASK_NOTE.exec(m.text)?.[1] ?? 0));
      if (notes === undefined) {
        items.push({ type: 'notes', ...base, notes: [m] });
      } else {
        notes.push(m);
      }
    }
  }
  for (const task of tasks) {
    items.push({ type: 'task', key: `task-${task.id}`, at: task.createdAt, task, notes: notesOf.get(task.id) ?? [] });
  }
  // 같은 시각이면 구분선이 먼저다. 나머지는 넣은 차례를 지킨다(정렬이 안정적이다)
  items.sort((a, b) => a.at - b.at || Number(b.type === 'new') - Number(a.type === 'new'));
  return fold(items);
}

/** 잇따른 구분선과 잇따른 알림을 하나로. 맨 앞의 구분선은 가를 것이 없어 뺀다. */
function fold(items: readonly FlowItem[]): FlowItem[] {
  const out: FlowItem[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.type === 'new' && (last === undefined || last.type === 'new')) {
      continue;
    }
    if (item.type === 'notes' && last?.type === 'notes') {
      out[out.length - 1] = { ...last, notes: [...last.notes, ...item.notes] };
      continue;
    }
    out.push(item);
  }
  return out;
}
