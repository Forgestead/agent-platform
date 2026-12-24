/**
 * 플랫폼이 상태를 만들 때 쓴다: 차례를 맞추고, 긴 글과 긴 목록을 약속의 상한에 맞춰 자른다.
 * 상한을 넘은 제목 하나 때문에 틀이 상태 전체를 거부하는 일이 없게 한다.
 */
import { CONTRACT_VERSION } from './manifest.ts';
import { ASK_MAX, LIST_MAX, MESSAGE_MAX, PLACE_MAX, TITLE_MAX } from './parse.ts';
import { type Job, type Notice, NOTICE_MAX, type Status, type Turn, type Usage, type UsageWindow } from './status.ts';

/** 줄바꿈과 겹친 공백을 한 칸으로 줄이고 `max` 자에서 자른다. 빈 글이면 `empty`. */
export function clip(text: string, max: number, empty = '(제목 없음)'): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line === '') {
    return empty;
  }
  return line.length <= max ? line : `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

const place = (text: string | null): string | null => (text === null || text.trim() === '' ? null : clip(text, PLACE_MAX));
const byAt = (a: { readonly at: string }, b: { readonly at: string }): number => Date.parse(a.at) - Date.parse(b.at);

export function buildStatus(input: Omit<Status, 'contract'>): Status {
  const { health, usage } = input;
  const turns = input.turns.map((t): Turn => ({ ...t, title: clip(t.title, TITLE_MAX), ask: clip(t.ask, ASK_MAX), place: place(t.place) }));
  const jobs = input.jobs.map((j): Job => ({ ...j, title: clip(j.title, TITLE_MAX), place: place(j.place) }));
  const notices = input.notices.map((n): Notice => ({ ...n, title: clip(n.title, TITLE_MAX) }));
  return {
    contract: CONTRACT_VERSION,
    health: { state: health.state, message: health.message === null ? null : clip(health.message, MESSAGE_MAX, '(내용 없음)') },
    turns: turns.sort(byAt).slice(0, LIST_MAX),
    jobs: jobs.sort((a, b) => Number(a.state === 'queued') - Number(b.state === 'queued') || byAt(a, b)).slice(0, LIST_MAX),
    notices: notices.sort((a, b) => byAt(b, a)).slice(0, NOTICE_MAX),
    ...(usage === undefined ? {} : { usage }),
  };
}

interface PlanWindow {
  readonly percent: number;
  readonly resetsAt: string | null;
}

/** 구독 사용률(core `api/usage.ts` 의 `PlanUsage`)을 약속의 모양으로. */
export function usageOf(p: { readonly fetchedAt: string; readonly fiveHour: PlanWindow; readonly sevenDay: PlanWindow | null }): Usage {
  const window = (id: UsageWindow['id'], w: PlanWindow): UsageWindow => {
    const reset = Date.parse(w.resetsAt ?? '');
    return { id, percent: Math.min(100, Math.max(0, w.percent)), resetsAt: Number.isNaN(reset) ? null : new Date(reset).toISOString() };
  };
  return { at: p.fetchedAt, windows: [window('5h', p.fiveHour), ...(p.sevenDay === null ? [] : [window('7d', p.sevenDay)])] };
}

/** 여러 플랫폼이 알려 준 사용량 가운데 가장 새것. 이미 초기화된 창은 뺀다. 아는 플랫폼이 없으면 null */
export function newestUsage(known: readonly (Usage | undefined)[], now: number): Usage | null {
  const newest = known.filter((u) => u !== undefined).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const windows = newest?.windows.filter((w) => w.resetsAt === null || Date.parse(w.resetsAt) > now) ?? [];
  return newest === undefined || windows.length === 0 ? null : { ...newest, windows };
}
