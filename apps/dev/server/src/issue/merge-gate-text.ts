import type { MergeGateView } from '../api/agent.ts';
import { GATE_ITEM_NAMES } from './merge-gate.ts';
import { REASON_LOCAL_OBSERVE_WOULD_MERGE, REASON_OBSERVE_WOULD_MERGE, reasonGateHeld, reasonObserveHold } from './texts.ts';

/** 자동 병합 관문 결과의 글(까닭, 알림 줄)과 저장한 평가 읽기. 순수 함수만 둔다. */

/** 걸린 항목의 이름(항목 순서). */
export function heldNames(view: MergeGateView): string[] {
  return view.items.filter((i) => !i.ok).map((i) => i.name);
}

/**
 * 관문 결과로 병합 대기의 까닭을 만든다(`local` = 검사 명령으로 통과한 PR). 관찰 모드면 「자동이었다면 병합/보류」, 켬이면 보류.
 * 켬인데 모두 지난 평가가 여기 오는 것은 병합 요청을 보내지 않았거나(요청 직전 설정 철회) GitHub 이 거부해 시도 기록을 지운 경우다 —
 * 시도 기록이 남아 있으면(결과 모름) 부르는 쪽(`#reviewedReason`)이 먼저 「자동 병합을 시도한 커밋」으로 적는다. 그래서 여기서는
 * 「시도했다」고 적지 않고 보류로 적는다(PR #33 리뷰).
 */
export function gateWaitReason(view: MergeGateView, local: boolean): string {
  if (view.mode === 'observe') {
    return view.wouldMerge
      ? local
        ? REASON_LOCAL_OBSERVE_WOULD_MERGE
        : REASON_OBSERVE_WOULD_MERGE
      : reasonObserveHold(heldNames(view), local);
  }
  return reasonGateHeld(view.wouldMerge ? [GATE_PASSED_NOT_MERGED] : heldNames(view), local);
}

/** 켬 모드에서 관문을 모두 지났는데 병합하지 않은 세션의 보류 까닭(요청 직전 설정 철회·GitHub 거부 뒤 다시 만들 때). */
export const GATE_PASSED_NOT_MERGED = '관문은 지났으나 병합하지 않음';

/** 병합 대기 알림의 관문 줄(둘째 줄부터 싣는다): 머리 한 줄 + 걸린 항목마다 `· 이름 — detail`. */
export function gateLines(view: MergeGateView): string[] {
  const head =
    view.mode === 'observe'
      ? `자동 병합 관문(관찰 모드): 자동이었다면 ${view.wouldMerge ? '병합' : '보류'}`
      : `자동 병합 관문: ${view.wouldMerge ? '모두 통과' : '보류'}`;
  return [head, ...view.items.filter((i) => !i.ok).map((i) => `· ${i.name}${i.detail === null ? '' : ` — ${i.detail}`}`)];
}

const GATE_KEYS: ReadonlySet<string> = new Set(Object.keys(GATE_ITEM_NAMES));

/** `issue_session.merge_gate` 를 읽는다. 비었거나 모양이 틀리면 null(평가가 없는 것으로 — 그 head 는 다시 판정하지 않고 사람에게 간다). */
export function parseMergeGate(text: string | null | undefined): MergeGateView | null {
  if (text == null || text.trim() === '') {
    return null;
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) {
    return null;
  }
  const g = v as Record<string, unknown>;
  const itemsOk =
    Array.isArray(g.items) &&
    g.items.every((i: unknown) => {
      const x = i as Record<string, unknown> | null;
      return typeof x === 'object' && x !== null && typeof x.key === 'string' && GATE_KEYS.has(x.key) && typeof x.ok === 'boolean';
    });
  if (
    typeof g.headSha !== 'string' ||
    (g.mode !== 'observe' && g.mode !== 'on') ||
    typeof g.wouldMerge !== 'boolean' ||
    typeof g.at !== 'string' ||
    !itemsOk
  ) {
    return null;
  }
  return v as MergeGateView;
}
