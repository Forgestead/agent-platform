import type { ViewMode } from './view-files.ts';

/** 입력칸과 창 사이 신호의 순수 함수: 경로 넣기, 인용, 넘겨받은 글. */

/** 넘겨받은 글 안에서 사용자가 채울 자리(리서치·에이전트의 `workspaceDraft` 가 넣는다) — 고른 상태로 둔다 */
export const DRAFT_MARK = '(여기에 할 일을 입력하세요)';

/** 넘겨받은 글을 버리는 나이 */
export const DRAFT_MAX_AGE_MS = 10 * 60_000;

/** 입력칸에 파일 경로를 넣는다(`@` 로 찾기를 열었으면 그 `@` 를 바꾼다). 새 글과 커서 위치. */
export function insertPath(
  value: string,
  selStart: number,
  selEnd: number,
  path: string,
  mentionPos: number | null,
): { readonly value: string; readonly caret: number } {
  const ins = `\`${path}\` `;
  let a = selStart;
  let b = selEnd;
  if (mentionPos !== null && value[mentionPos] === '@') {
    a = mentionPos;
    b = mentionPos + 1;
  }
  return { value: value.slice(0, a) + ins + value.slice(b), caret: a + ins.length };
}

/** 인용을 입력칸에 더한다: 이어 붙이기(`inline`, 경로) 또는 빈 줄을 두고 아래에. */
export function appendQuote(value: string, q: string, inline: boolean): string {
  if (inline) {
    return value + q;
  }
  return (value.trim() ? `${value.replace(/\s+$/, '')}\n\n` : '') + q;
}

/** 입력칸에서 방금 친 `@` 가 낱말 첫 글자인가(파일 찾기를 연다). `pos` 는 그 `@` 의 위치. */
export function isMention(value: string, pos: number): boolean {
  return pos >= 0 && value[pos] === '@' && (pos === 0 || /\s/.test(value[pos - 1] ?? ''));
}

export interface QuotePick {
  readonly text: string;
  /** 파일에서 긁었으면 그 경로(답변이면 null) */
  readonly path: string | null;
  /** 원문 보기에서 긁었으면 줄 번호(처음·끝) */
  readonly lines: readonly [number, number] | null;
}

/** 긁은 글 다듬기: 앞의 빈 줄과 끝의 공백을 뗀다. */
export const pickText = (s: string): string => s.replace(/\r/g, '').replace(/^\n+|\s+$/g, '');

/**
 * 원문 보기에서 긁은 줄 번호. `head` = 원문 처음부터 긁기 시작한 곳까지의 글, `selected` = 긁은 글 그대로.
 * 긁기가 앞 줄 끝의 줄바꿈부터 시작했으면 그만큼 뒤 줄로 친다.
 */
export function quoteLines(head: string, selected: string): readonly [number, number] {
  const lead = selected.length - selected.replace(/^\n+/, '').length;
  const a = head.split('\n').length + lead;
  return [a, a + pickText(selected).split('\n').length - 1];
}

/** 입력칸에 넣을 인용(`경로` N–M줄 의 이 부분: + `> ` 줄들). 3,000자를 넘으면 자른다. */
export function quoteText(p: QuotePick): string {
  let t = p.text;
  if (t.length > 3000) {
    t = `${t.slice(0, 3000)}\n…(이하 생략)`;
  }
  const L = p.lines;
  const where = L === null ? '' : L[0] === L[1] ? ` ${L[0]}줄` : ` ${L[0]}–${L[1]}줄`;
  const head = p.path !== null ? `\`${p.path}\`${where}의 이 부분:` : '위 답변의 이 부분:';
  return `${head}\n${t
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')}\n\n`;
}

/** 다른 화면이 넘겨준 글(`ws.draft` — `{text, from, at, session?}`). `session` 은 글을 넘긴 이슈 세션. 모양이 다르거나 10분 지났으면 null. */
export function readDraft(
  raw: unknown,
  now: number,
): { readonly text: string; readonly from: string; readonly session: number | null } | null {
  if (raw === null || typeof raw !== 'object') {
    return null;
  }
  const d = raw as { text?: unknown; from?: unknown; at?: unknown; session?: unknown };
  if (typeof d.text !== 'string' || d.text === '') {
    return null;
  }
  const at = typeof d.at === 'number' ? d.at : 0;
  if (now - at > DRAFT_MAX_AGE_MS) {
    return null;
  }
  return {
    text: d.text,
    from: typeof d.from === 'string' && d.from !== '' ? d.from : '전달받은 내용',
    session: typeof d.session === 'number' && Number.isInteger(d.session) && d.session > 0 ? d.session : null,
  };
}

/** 대화 창 → 파일 창: 연 파일(`ws.popopen`) */
export interface PopOpen {
  readonly ws: number;
  readonly path: string;
  readonly mode: ViewMode | null;
  readonly turn: number | null;
}

const MODES: readonly string[] = ['source', 'preview', 'diff', 'turn'];

export function readPopOpen(raw: unknown): PopOpen | null {
  if (raw === null || typeof raw !== 'object') {
    return null;
  }
  const d = raw as { ws?: unknown; path?: unknown; mode?: unknown; turn?: unknown };
  if (typeof d.ws !== 'number' || typeof d.path !== 'string' || d.path === '') {
    return null;
  }
  return {
    ws: d.ws,
    path: d.path,
    mode: typeof d.mode === 'string' && MODES.includes(d.mode) ? (d.mode as ViewMode) : null,
    turn: typeof d.turn === 'number' ? d.turn : null,
  };
}

/** 파일 창 → 대화 창: 긁은 인용·경로(`ws.quote`) */
export function readQuote(raw: unknown): { readonly ws: number; readonly text: string; readonly inline: boolean } | null {
  if (raw === null || typeof raw !== 'object') {
    return null;
  }
  const d = raw as { ws?: unknown; text?: unknown; inline?: unknown };
  return typeof d.ws === 'number' && typeof d.text === 'string' && d.text !== ''
    ? { ws: d.ws, text: d.text, inline: d.inline === true }
    : null;
}
