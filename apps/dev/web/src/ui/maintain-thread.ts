import type { IssueEventView } from '@api/common.ts';
import type { MaintainThread, MaintainTurnView } from '@api/maintain.ts';

/** 플랫폼 관리 창의 대화 상태와 합치기. */

const MAX_EVENTS = 300;

export const isLive = (t: MaintainTurnView | undefined) => t !== undefined && (t.state === 'NEW' || t.state === 'RUNNING');

export interface Conversation {
  readonly thread: number | null;
  readonly turns: readonly MaintainTurnView[];
  readonly events: readonly IssueEventView[];
  readonly lastEv: number;
  readonly liveId: number;
  readonly running: MaintainThread['running'] | null;
}

export const EMPTY: Conversation = { thread: null, turns: [], events: [], lastEv: 0, liveId: 0, running: null };

/** 대화 상세를 받아 앞 상태에 합친다(증분이면 새 이벤트만 더한다). */
export function mergeThread(prev: Conversation, d: MaintainThread, inc: boolean): Conversation {
  let events = !inc || d.liveId !== prev.liveId ? [] : [...prev.events];
  let lastEv = inc ? prev.lastEv : 0;
  for (const e of d.events) {
    if (!inc || e.id > lastEv) {
      events.push(e);
      lastEv = Math.max(lastEv, e.id);
    }
  }
  if (events.length > MAX_EVENTS) {
    events = events.slice(-MAX_EVENTS);
  }
  return { thread: prev.thread, turns: d.turns, events, lastEv, liveId: d.liveId, running: d.running ?? null };
}
