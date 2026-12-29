import type { IssueSessionView, PrReviewView } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';

import { isActive } from './view-base.ts';

/**
 * 에이전트 화면의 계산(순수 함수 — 시험한다). 옛 `agent.html` 의 같은 이름 함수와 같은 규칙.
 */

// ---------------------------------------------------------------- 주소

/**
 * 주소가 가리키는 것: 세션 `#s=<세션 id>` 또는 `#ref=<owner/repo#번호>`(알림함의 이슈 알림 — 그 이슈의 가장 최근 세션),
 * 계획 `#p=<계획 id>`, 새 작업 `#new`.
 */
export type HashTarget =
  { readonly kind: 'id' | 'plan'; readonly id: number } | { readonly kind: 'ref'; readonly ref: string } | { readonly kind: 'new' } | null;

export function parseHash(hash: string): HashTarget {
  const m = /#s=(\d+)/.exec(hash);
  if (m !== null) {
    return { kind: 'id', id: Number(m[1]) };
  }
  const p = /#p=(\d+)/.exec(hash);
  if (p !== null) {
    return { kind: 'plan', id: Number(p[1]) };
  }
  if (hash === '#new') {
    return { kind: 'new' };
  }
  const r = /#ref=([^&]+)/.exec(hash);
  if (r === null) {
    return null;
  }
  let ref = r[1] ?? '';
  try {
    ref = decodeURIComponent(ref);
  } catch {
    // 잘못된 % 표기 — 글자 그대로
  }
  return { kind: 'ref', ref };
}

/** 주소가 가리키는 세션 id. `#ref=` 는 목록에서 찾는다(없으면 null). `#s=` 는 목록에 없어도 그 id. */
export function hashSession(
  hash: string,
  sessions: readonly Pick<IssueSessionView, 'id' | 'projectPath' | 'issueNumber'>[],
): number | null {
  const t = parseHash(hash);
  switch (t?.kind) {
    case 'id':
      return t.id;
    case 'ref':
      return refSession(t.ref, sessions);
    default:
      return null;
  }
}

/** `owner/repo#번호` 이슈의 세션 id(목록에 없으면 null) */
export function refSession(ref: string, sessions: readonly Pick<IssueSessionView, 'id' | 'projectPath' | 'issueNumber'>[]): number | null {
  return sessions.find((s) => `${s.projectPath}#${s.issueNumber}` === ref)?.id ?? null;
}

// ---------------------------------------------------------------- 세션 상세 · 이벤트 합치기

/** 화면이 들고 있는 세션(조회 결과 + 실시간으로 더한 이벤트). */
export interface SessionData {
  readonly id: number;
  readonly session: IssueSessionView;
  /** id 순(실시간 이벤트와 조회 결과를 섞어도) */
  readonly events: readonly IssueEventView[];
  /**
   * 조회 커서: 서버에서 받아 온 이벤트의 가장 큰 id. 다음 증분 조회(`afterId`)가 여기서부터 읽는다.
   * 실시간 이벤트는 커서를 옮기지 않는다 — 조회 중에 놓친 이벤트가 있어도 다음 조회가 메운다.
   */
  readonly lastEventId: number;
  /** PR 리뷰 기록(최근 순 — 세션 상세 응답의 것 그대로). 조회할 때마다 통째로 바꾼다 */
  readonly reviews: readonly PrReviewView[];
}

/**
 * id 로 겹침을 빼고 id 순으로. id 가 없는 이벤트(기록 실패 — 실시간으로만 받는다)는 받은 자리에 둔다: 앞에 있던 이벤트 바로 뒤
 * (끝에 모아 두면 뒤에 온 이벤트들이 그 위로 쌓여 오래된 오류가 가장 새 일처럼 보인다).
 */
export function byId(events: readonly IssueEventView[]): IssueEventView[] {
  const seen = new Set<number>();
  const out: { e: IssueEventView; key: number }[] = [];
  let before = 0;
  for (const e of events) {
    if (e.id > 0) {
      if (seen.has(e.id)) {
        continue;
      }
      seen.add(e.id);
      before = e.id;
    }
    out.push({ e, key: e.id > 0 ? e.id : before + 0.5 });
  }
  return out.sort((a, b) => a.key - b.key).map((x) => x.e); // 안정 정렬 — 같은 자리의 기록 실패 이벤트는 받은 순서대로
}

/**
 * 조회 결과를 합친다. 같은 세션이면 가지고 있던 이벤트(실시간으로 받은 것 포함)와 섞어 id 순으로 — 다시 연결된 뒤 밀린 이벤트를
 * 읽어 와도 그 사이 실시간으로 먼저 온 것보다 앞에 놓인다. `full` 이면 조회 결과가 기준이고, 가지고 있던 것 중 조회 범위 밖
 * (받은 가장 큰 id 보다 새 것)만 남긴다. 다른 세션이면 새로 시작한다.
 * 리뷰 기록(`reviews`)은 응답의 것으로 통째로 바꾼다(증분이 없다 — 최근 20건). 응답에 없으면(배열이 아님) 같은 세션의 것을 그대로 둔다.
 */
export function mergeSession(
  prev: SessionData | null,
  id: number,
  session: IssueSessionView,
  events: readonly IssueEventView[],
  full: boolean,
  reviews?: readonly PrReviewView[] | null,
): SessionData {
  const same = prev !== null && prev.id === id;
  const fetchedMax = events.reduce((a, e) => Math.max(a, e.id), 0);
  let merged: IssueEventView[];
  if (!same) {
    merged = byId(events);
  } else if (full) {
    merged = byId([...events, ...prev.events.filter((e) => e.id > fetchedMax)]);
  } else {
    merged = byId([...prev.events, ...events]);
  }
  const lastEventId = Math.max(fetchedMax, same && !full ? prev.lastEventId : 0);
  return { id, session, events: merged, lastEventId, reviews: Array.isArray(reviews) ? reviews : same ? prev.reviews : [] };
}

/** 실시간 이벤트를 더한다(이 세션의 것이 아니거나 이미 있으면 그대로 돌려준다). 조회 커서는 옮기지 않는다. */
export function addLiveEvent(prev: SessionData, e: IssueEventView): SessionData {
  if (e.sessionId !== prev.id || (e.id > 0 && prev.events.some((x) => x.id === e.id))) {
    return prev;
  }
  return { ...prev, events: byId([...prev.events, e]) };
}

/**
 * 목록 조회로 본 세션이 화면의 것과 다를 때 어떻게 다시 읽을지: 같으면 none, 바뀌었으면 증분(inc),
 * 끝난 세션이 다시 시작됐으면 처음부터(full — 다시 시작하면 서버가 앞 회차의 이벤트를 지운다).
 */
export function reloadNeed(
  shown: Pick<IssueSessionView, 'state' | 'updatedAt'>,
  row: Pick<IssueSessionView, 'state' | 'updatedAt'>,
): 'none' | 'inc' | 'full' {
  if (shown.state === row.state && shown.updatedAt === row.updatedAt) {
    return 'none';
  }
  return !isActive(shown.state) && isActive(row.state) ? 'full' : 'inc';
}

/**
 * 증분 조회(`afterId`) 응답을 어떻게 다룰지.
 * - drop: 같은 세션을 처음부터 읽는 중이다 — 그 조회가 이 응답보다 새 것을 가져오고 스스로 메운다(먼저 온 증분이 반영되면
 *   순번 확인에 걸려 처음부터 읽은 결과가 버려진다).
 * - full: 화면의 세션은 끝났는데 응답은 진행 중이다 — 다시 시작됐다. 서버가 앞 회차의 이벤트를 지웠으니 합치지 말고 처음부터
 *   (합치면 앞 회차의 로그가 남고, 그 뒤 목록 조회는 이미 진행 중인 상태를 보고 다시 읽지 않는다).
 * - apply: 합친다.
 */
export function incrementalVerdict(
  shown: Pick<IssueSessionView, 'state'>,
  fetched: Pick<IssueSessionView, 'state'>,
  fullInFlight: boolean,
): 'apply' | 'drop' | 'full' {
  if (fullInFlight) {
    return 'drop';
  }
  return !isActive(shown.state) && isActive(fetched.state) ? 'full' : 'apply';
}

// 나눈 파일의 이름도 이 파일에서 그대로 가져올 수 있게 다시 내보낸다(3.9.2 에 나눔).
export * from './view-base.ts';
export * from './view-body.ts';
export * from './view-extra.ts';
export * from './view-plan.ts';
export * from './view-pr.ts';
export * from './view-review.ts';
export * from './view-steps.ts';
export * from './view-tasks.ts';
