import type { IssueEventView } from '@api/common.ts';
import type { WorkspaceRow } from '@api/lists.ts';
import type { WorkspacePending, WorkspaceThread, WorkspaceTurnView } from '@api/workspace.ts';

/** 작업 공간 화면의 순수 함수(그리기·상태와 떨어진 것 — `web/test/workspace.test.ts`). */

export const MODE_KO: Readonly<Record<string, string>> = { bypass: '바로 실행', ask: '확인 후 실행' };

export const MODE_CLS: Readonly<Record<string, string>> = { bypass: 'run', ask: 'info' };

export const STATE_KO: Readonly<Record<string, string>> = { DONE: '완료', FAILED: '실패', ABORTED: '중단됨' };

/** 활동 로그를 들고 있는 상한 */
export const MAX_EVENTS = 400;

export const cut = (s: string | null | undefined, n: number): string => {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 진행 중인 차례(NEW·RUNNING)인가 */
export const isLiveTurn = (t: Pick<WorkspaceTurnView, 'state'> | undefined): boolean =>
  t !== undefined && (t.state === 'NEW' || t.state === 'RUNNING');

export interface WsHash {
  /** 작업 공간 id */
  readonly w: number | null;
  /** 대화 id */
  readonly t: number | null;
  /** 파일만 띄운 별도 창 */
  readonly pop: boolean;
}

const posInt = (s: string | undefined): number | null => {
  const n = Number(s);
  return s !== undefined && /^\d{1,15}$/.test(s) && n > 0 ? n : null;
};

/** `#w=<작업 공간>&t=<대화>[&pop=1]` */
export function parseHash(hash: string): WsHash {
  const h = hash.replace(/^#/, '');
  const get = (k: string) => new RegExp(`(?:^|&)${k}=([^&]*)`).exec(h)?.[1];
  return { w: posInt(get('w')), t: posInt(get('t')), pop: get('pop') === '1' };
}

export function hashOf(w: number | null, t: number | null, pop = false): string {
  if (w === null) {
    return '';
  }
  return `#w=${w}${t !== null ? `&t=${t}` : ''}${pop ? '&pop=1' : ''}`;
}

/** 주소에 `pop=1` 이 있는가(별도 창으로 연 문서) */
export const isPopHash = (hash: string): boolean => parseHash(hash).pop;

/** 화면이 들고 있는 대화(조회 결과 + 증분으로 더한 활동 로그). */
export interface Conv {
  /** 고른 대화(null = 새 대화) */
  readonly thread: number | null;
  readonly turns: readonly WorkspaceTurnView[];
  readonly events: readonly IssueEventView[];
  readonly lastEv: number;
  readonly liveId: number;
  readonly running: NonNullable<WorkspaceThread['running']> | null;
  readonly pending: readonly WorkspacePending[];
  /** 한 번이라도 읽었다(읽기 전에는 「불러오는 중」) */
  readonly loaded: boolean;
}

export const emptyConv = (thread: number | null): Conv => ({
  thread,
  turns: [],
  events: [],
  lastEv: 0,
  liveId: 0,
  running: null,
  pending: [],
  loaded: false,
});

/**
 * 대화 상세를 앞 상태에 합친다. 처음부터(`inc=false`)면 활동 로그를 새로, 증분이면 새 이벤트만 더한다(보여 주는 차례가 바뀌었으면 새로).
 * 이미 답한 확인(`decided`)은 늦게 온 응답으로 되살아나지 않게 뺀다.
 */
export function mergeConv(prev: Conv, d: WorkspaceThread, inc: boolean, decided: ReadonlySet<number> = new Set()): Conv {
  const same = inc && d.liveId === prev.liveId;
  let events = same ? [...prev.events] : [];
  let lastEv = same ? prev.lastEv : 0;
  for (const e of d.events) {
    if (e.id > lastEv) {
      events.push(e);
      lastEv = e.id;
    }
  }
  if (events.length > MAX_EVENTS) {
    events = events.slice(-MAX_EVENTS);
  }
  return {
    thread: prev.thread,
    turns: d.turns,
    events,
    lastEv,
    liveId: d.liveId,
    running: d.running ?? null,
    pending: d.pending.filter((p) => !decided.has(p.id)),
    loaded: true,
  };
}

/** 진행 중 차례의 활동 로그(상태·도구 결과는 빼고 마지막 14줄). */
export function liveLog(events: readonly IssueEventView[]): readonly IssueEventView[] {
  return events.filter((e) => e.kind !== 'STATE' && e.kind !== 'TOOL_RESULT').slice(-14);
}

/** 대화 목록의 상태 점 */
export function threadDot(state: string): 'run' | 'ok' | 'err' {
  return state === 'RUNNING' || state === 'NEW' ? 'run' : state === 'DONE' ? 'ok' : 'err';
}

/**
 * 파일 창이 따라갈 대화: 작업 공간에서 돌고 있는 대화, 없으면 대화 창이 마지막으로 연 대화(`ws.thread.<id>` — 두 창이 함께 본다).
 * 이 대화의 마지막 차례가 작업 중인 동안 파일 창은 펼친 폴더를 다시 읽고, 끝나면 트리와 연 파일을 새로 읽고, 바뀐 파일 표시를 단다.
 */
export function followThread(running: number | null, saved: string | null): number | null {
  if (running !== null) {
    return running;
  }
  const n = Number(saved);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** 답변을 이슈 초안으로: 첫 제목 줄(#~###)이 제목(없으면 요청), 나머지가 본문 + 요청·작업 공간 표시. */
export function answerIssue(
  t: Pick<WorkspaceTurnView, 'answerMd' | 'question'>,
  wsName: string | null,
): { readonly title: string; readonly body: string } {
  const md = t.answerMd ?? '';
  const lines = md.replace(/\r/g, '').split('\n');
  const ti = lines.findIndex((l) => /^#{1,3}\s+\S/.test(l));
  const title = cut(ti >= 0 ? (lines[ti] ?? '').replace(/^#+\s+/, '') : t.question, 120);
  const body =
    (ti >= 0
      ? lines
          .filter((_, i) => i !== ti)
          .join('\n')
          .trim()
      : md.trim()) + `\n\n---\n요청: ${cut(t.question, 400)}${wsName !== null ? `\n(작업 공간 「${wsName}」 대화에서 정리)` : ''}`;
  return { title, body };
}

/** 머리줄의 실행 방식 배지 설명 */
export function modeTitle(w: Pick<WorkspaceRow, 'mcp' | 'skills'>): string {
  return `이 작업 공간의 실행 방식${w.mcp.length ? ` · MCP ${w.mcp.join(', ')}` : ''}${w.skills.length ? ` · 스킬 ${w.skills.join(', ')}` : ''} — 왼쪽 목록의 톱니바퀴에서 바꿉니다`;
}

/** 처음 고를 작업 공간: 주소 → 마지막으로 보던 것 → 맨 위. 주소의 것이 목록에 없으면 `missing`. */
export function pickWorkspace(
  list: readonly Pick<WorkspaceRow, 'id'>[],
  hashW: number | null,
  saved: number | null,
): { readonly id: number | null; readonly missing: number | null } {
  const has = (id: number | null) => id !== null && list.some((w) => w.id === id);
  if (has(hashW)) {
    return { id: hashW, missing: null };
  }
  const missing = hashW !== null ? hashW : null;
  if (has(saved)) {
    return { id: saved, missing };
  }
  return { id: list[0]?.id ?? null, missing };
}

/** 등록 창의 찾아보기에서 지금 위치를 고를 수 있는가(고치는 중인 작업 공간의 자기 폴더는 된다). */
export function browseSelectable(selectable: boolean, dir: string, editingPath: string | null): boolean {
  return selectable || (editingPath !== null && editingPath.toLowerCase() === dir.toLowerCase());
}

/** 대화 | 파일 경계(%) — 끈 위치를 12~88% 로 */
export function splitPct(clientX: number, left: number, width: number): number {
  if (width <= 0) {
    return 42;
  }
  return Math.max(12, Math.min(88, ((clientX - left) / width) * 100));
}
