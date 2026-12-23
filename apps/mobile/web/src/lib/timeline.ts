import { clock } from './format.ts';

/** 제품마다 조금씩 다른 활동 기록을 한 꼴로 맞춘 줄 */
export interface EventLine {
  readonly id: number;
  /** 어느 차례의 기록인지(dev). 다른 제품은 0 */
  readonly group: number;
  readonly kind: string;
  readonly text: string;
  readonly detail: string | null;
  /** 본문이 따로 있다(dev 는 누를 때 읽는다) */
  readonly more: boolean;
  readonly time: string;
}

export interface RawEvent {
  readonly id: number;
  readonly kind: string;
  readonly message: string | null;
  readonly detail?: string | null;
  readonly hasDetail?: boolean;
  /** dev: 어느 차례의 기록인지 */
  readonly sessionId?: number;
  /** dev(ISO) */
  readonly createdAt?: string;
  /** research, video(밀리초) */
  readonly at?: number;
}

export function eventLine(e: RawEvent): EventLine {
  const detail = e.detail ?? null;
  return {
    id: e.id,
    group: e.sessionId ?? 0,
    kind: e.kind,
    text: e.message ?? '',
    detail: detail === null || detail.trim() === '' || detail === e.message ? null : detail,
    more: e.hasDetail === true,
    time: clock(e.createdAt ?? e.at),
  };
}

/** 이어 받은 줄을 붙인다(같은 id 는 한 번만, id 순서). */
export function mergeEvents(old: readonly EventLine[], fresh: readonly RawEvent[]): readonly EventLine[] {
  const last = old.at(-1)?.id ?? 0;
  const added = fresh.filter((e) => e.id > last).map(eventLine);
  return added.length === 0 ? old : [...old, ...added.sort((a, b) => a.id - b.id)];
}

const TOOL_KINDS = new Set(['TOOL', 'TOOL_RESULT']);

/** 화면에 보일 줄. 도구 줄을 접으면 말과 상태만 남는다. 긴 기록은 끝의 `max` 줄만 그린다. */
export function visibleEvents(lines: readonly EventLine[], tools: boolean, max = 300): readonly EventLine[] {
  return (tools ? lines : lines.filter((l) => !TOOL_KINDS.has(l.kind))).slice(-max);
}
