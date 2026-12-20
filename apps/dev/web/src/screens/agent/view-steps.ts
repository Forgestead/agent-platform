import type { AgentOverview, IssueSessionView, PrReviewView, RunningInfo } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';

import { dur, kfmt } from '../../lib/format.ts';
import { isActive, isWaiting, PR_STATES, PR_STEPS, repoName, stateName, STEP_OF_STATE, type StepSession, stepsFor } from './view-base.ts';

/** 에이전트 화면의 계산: 스테퍼 단계, 모델 아바타, 머리, 확인 카드(순수 함수, 시험한다). */

// ---------------------------------------------------------------- 단계 · 모델 아바타

export interface StepModel {
  readonly model: string;
  readonly effort: string;
  readonly runs: number;
}

/**
 * 「▶ <작업> 시작 (model/effort, …)」 의 작업 이름으로 단계를 정한다(분석·선분석·재설계 → 분석, 수정 → 코드 수정, 리뷰 → 검증,
 * PR 리뷰(「PR 리뷰 n회차」) → 리뷰, PR 수정(CI 수정·리뷰 지적 반영·PR 피드백·PR 검사·충돌 해결) → CI).
 * PR 단계의 이름은 앞머리로만 본다(뒤의 회차·덧붙임 글자가 달라져도 같은 칸) — 「리뷰」·「수정」 낱말 규칙보다 먼저.
 */
export function stepOfLabel(label: string): string | null {
  if (/^PR 리뷰/.test(label)) {
    return 'PR_REVIEWING'; // 「리뷰」 글자에 끌려 검증 칸(독립 리뷰어)으로 가지 않게
  }
  if (/^(CI 수정|리뷰 지적|PR 피드백|PR 검사|충돌 해결)/.test(label)) {
    return 'CI_WAIT'; // PR 수정(S11 의 이름) — 「수정」·「리뷰」 글자에 끌려 코드 수정·검증 칸으로 가지 않게 맨 앞에서
  }
  if (/^설계 수정/.test(label)) {
    return 'ANALYZING'; // 재설계(「설계 수정 n」) — 「수정」 글자에 끌려 코드 수정 칸으로 가지 않게
  }
  if (/리뷰/.test(label)) {
    return 'VERIFYING';
  }
  if (/수정/.test(label)) {
    return 'FIXING';
  }
  return /분석|설계/.test(label) ? 'ANALYZING' : null;
}

/**
 * 단계별로 쓴 모델. 뒤이어 「→ 'opus' 로 대체 실행」 경고가 오면 그 단계의 모델을 대체 모델로 바꾼다.
 * 돌려주는 순서는 단계를 마지막으로 돌린 순서다(마지막 것이 「마지막으로 돌린 단계」 — 피드백으로 수정을 다시 돌리면 수정이 뒤로).
 */
export function stepModels(events: readonly Pick<IssueEventView, 'kind' | 'message'>[]): Map<string, StepModel> {
  const out = new Map<string, StepModel>();
  let lastStep: string | null = null;
  for (const e of events) {
    const msg = e.message ?? '';
    if (e.kind === 'CLAUDE') {
      const m = /^▶\s*(.+?)\s*시작\s*\(([a-z0-9.-]+)\/([a-z]+)/.exec(msg);
      const k = m === null ? null : stepOfLabel(m[1] ?? '');
      if (m === null || k === null) {
        continue;
      }
      lastStep = k;
      const runs = (out.get(k)?.runs ?? 0) + 1;
      out.delete(k); // 다시 돌린 단계를 맨 뒤로(Map 은 처음 넣은 자리를 지킨다)
      out.set(k, { model: m[2] ?? '', effort: m[3] ?? '', runs });
    } else if (e.kind === 'ERROR' && lastStep !== null) {
      const f = /→\s*'([a-z0-9.-]+)'\s*로 대체 실행/.exec(msg);
      const cur = out.get(lastStep);
      if (f !== null && cur !== undefined) {
        out.set(lastStep, { ...cur, model: f[1] ?? cur.model });
      }
    }
  }
  return out;
}

export interface StepView {
  readonly k: string;
  readonly n: string;
  /** stp 다음에 붙는 클래스(done · cur · cur wait · fail) */
  readonly cls: string;
  readonly mark: string;
  /** 그 단계에 머문 시간 */
  readonly du: string;
  /** 단계에서 쓴 모델(노드 툴팁) */
  readonly title: string | null;
  /** CI 칸(자동 PR 수정 회차)·리뷰 칸(리뷰 회차)의 「n회차」 — 걸린 시간 아래에 그린다(노드 위는 아바타가 서는 자리). 없으면 '' */
  readonly round: string;
}

/**
 * 지금까지의 리뷰 회차: 리뷰 기록(`pr_review` 행)의 가장 큰 회차와 활동 줄 「▶ PR 리뷰 n회차 시작」의 가장 큰 n 중 큰 쪽.
 * 기록은 리뷰가 끝난 뒤에 생기므로 도는 중인 회차는 활동 줄에서 읽는다. 없으면 0.
 */
export function reviewRound(
  events: readonly Pick<IssueEventView, 'kind' | 'message'>[],
  reviews: readonly Pick<PrReviewView, 'round'>[] = [],
): number {
  let n = reviews.reduce((a, r) => Math.max(a, Number.isInteger(r.round) ? r.round : 0), 0);
  for (const e of events) {
    const m = e.kind === 'CLAUDE' ? /^▶\s*PR 리뷰\s*(\d+)\s*회차/.exec(e.message ?? '') : null;
    if (m !== null) {
      n = Math.max(n, Number(m[1]));
    }
  }
  return n;
}

/**
 * 스테퍼: 단계마다 상태·머문 시간·쓴 모델, 진행선 비율(0~1). 머문 시간은 상태 이벤트(STATE — `detail` 이 상태, 없으면 글의 → 뒤)
 * 사이의 간격이고, 진행 중인 마지막 단계는 지금까지. 실패·중단이면 실패한 단계에 ! 를 단다.
 * 칸은 세션마다 다르다(`stepsFor` — PR 뒤 자동화 세션은 CI·리뷰·병합 확인 칸이 더 있다). PR 수정에 머문 시간은 CI 칸에 든다.
 * 「n회차」: CI 칸은 자동 PR 수정 회차(CI 수정 + 리뷰 지적 반영), 리뷰 칸은 리뷰 회차(`reviews` — 세션 상세의 리뷰 기록, 없으면 활동 줄만 본다).
 */
export function stepsView(
  s: StepSession,
  events: readonly Pick<IssueEventView, 'kind' | 'message' | 'detail' | 'createdAt'>[],
  now: number,
  reviews: readonly Pick<PrReviewView, 'round'>[] = [],
): { readonly steps: StepView[]; readonly progress: number } {
  const { steps: list, order } = stepsFor(s);
  const cur = order[s.state] ?? 0;
  const terminal = s.state === 'FAILED' || s.state === 'ABORTED';
  const stateEv = events
    .filter((e) => e.kind === 'STATE')
    .map((e) => ({ st: e.detail || (e.message ?? '').split('→').pop()?.trim() || '', t: new Date(e.createdAt).getTime() }));
  const spent = new Map<string, number>();
  stateEv.forEach((x, i) => {
    const next = stateEv[i + 1];
    const end = next !== undefined ? next.t : !terminal && s.state !== 'DONE' ? now : x.t;
    const k = STEP_OF_STATE[x.st] ?? x.st; // PR 수정에 머문 시간은 CI 칸에
    // 지금 시각이 막 온 상태 이벤트보다 앞설 수 있다(몇 초마다 고치는 시계·서버와 브라우저의 시계 차) — 빼지 않게 0 아래로 내리지 않는다
    spent.set(k, (spent.get(k) ?? 0) + Math.max(0, end - x.t));
  });
  let failAt: string | null = null;
  if (terminal) {
    for (let i = stateEv.length - 1; i >= 0; i--) {
      const st = stateEv[i]?.st ?? '';
      if (order[st] !== undefined && st !== 'NEW') {
        failAt = STEP_OF_STATE[st] ?? st;
        break;
      }
    }
  }
  const failOrder = failAt === null ? null : (order[failAt] ?? null);
  const models = stepModels(events);
  const fixRounds = (s.ciFixRounds ?? 0) + (s.reviewFixRounds ?? 0);
  const reviewed = list === PR_STEPS ? reviewRound(events, reviews) : 0;
  const steps = list.map((x, i): StepView => {
    const o = order[x.k] ?? 0;
    let cls = '';
    let mark = String(i + 1);
    if (terminal) {
      if (x.k === failAt) {
        cls = 'fail';
        mark = '!';
      } else if (failOrder !== null && o < failOrder) {
        cls = 'done';
        mark = '✓';
      }
    } else if (s.state === 'DONE' || o < cur) {
      cls = 'done';
      mark = '✓';
    } else if (o === cur) {
      cls = x.wait && s.state === x.k ? 'cur wait' : 'cur'; // READY(설계 준비됨)·MERGING 은 그 칸이지만 기다리는 것이 아니다
    }
    const m = models.get(x.k);
    const ms = spent.get(x.k);
    if (x.k === 'PR_REVIEWING' && cls === 'done' && ms === undefined && reviewed === 0) {
      // 리뷰 없이 지나갔다(CI 수정 상한·충돌·리뷰 끔·설정 파일·크기 …) — ✓ 는 「리뷰 통과」로 읽힌다
      cls = 'done skip';
      mark = '–';
    }
    const n = x.k === 'CI_WAIT' ? fixRounds : x.k === 'PR_REVIEWING' ? reviewed : 0;
    const round = n > 0 ? `${n}회차` : '';
    const title = cls === 'done skip' ? '리뷰하지 않고 지나감' : m === undefined ? null : `${m.model} / ${m.effort} · ${m.runs}회 실행`;
    return { k: x.k, n: x.n, cls, mark, du: ms ? dur(ms) : '', title, round };
  });
  const segs = list.length - 1;
  const prog = s.state === 'DONE' ? segs : Math.max(0, Math.min(segs, terminal ? (failOrder !== null ? failOrder - 1 : 0) : cur - 1));
  return { steps, progress: prog / segs };
}

export const STAGE_KO: Readonly<Record<string, string>> = {
  ANALYZE: '기획 · 분석/설계',
  FIX: '개발 · 코드 수정',
  VERIFY: '테스트 · 독립 리뷰',
  REVIEW: '리뷰 · PR 리뷰',
};
const STAGE_STEP: Readonly<Record<string, string>> = { ANALYZE: 'ANALYZING', FIX: 'FIXING', VERIFY: 'VERIFYING', REVIEW: 'PR_REVIEWING' };
/** 단계별 통상 소요(분석 6분·개발 40분·검증 8분·PR 리뷰 3분) — 지나면 85% 근처에서 멈춘다 */
const STAGE_TAU: Readonly<Record<string, number>> = { ANALYZE: 6 * 60e3, FIX: 40 * 60e3, VERIFY: 8 * 60e3, REVIEW: 3 * 60e3 };

export interface RiderView {
  /** run(실행 중 — 통통 튄다) · idle(확인 대기 — 조는 모습) */
  readonly mode: 'run' | 'idle';
  readonly model: string;
  /** 꼬리표 글 */
  readonly info: string;
  readonly title: string;
  /** .flow 안의 가로 위치(CSS) */
  readonly left: string;
  /** 걸린 시간 · 진행률 추정(실행 중일 때만) */
  readonly elapsed: string;
}

/**
 * 스테퍼 위의 아바타: 실행 중이면 그 단계 위에서 다음 노드 쪽으로 천천히(1-e^(-경과/τ), 최대 85% — 도착은 상태 전이 때만),
 * 확인 대기면 그 단계 위에 서 있다. 끝난 세션은 null. 모델은 실행 중 모델 > 마지막으로 돌린 단계의 모델 > opus.
 */
export function riderView(
  s: StepSession,
  ri: RunningInfo | null,
  events: readonly Pick<IssueEventView, 'kind' | 'message'>[],
  now: number,
): RiderView | null {
  if (!isActive(s.state)) {
    return null;
  }
  const { steps: list, order } = stepsFor(s);
  // PR 수정의 실행 단계는 FIX(봇 검사 뒤의 재수정 포함)지만 아바타는 CI 칸에, PR 리뷰는 어느 차례든 리뷰 칸에 선다.
  // 실행 단계의 칸이 이 세션의 스테퍼에 없으면(-1) 상태의 칸으로
  const stepKey =
    s.state === 'PR_FIXING' ? 'CI_WAIT' : s.state === 'PR_REVIEWING' ? 'PR_REVIEWING' : ri === null ? undefined : STAGE_STEP[ri.stage];
  const byStage = stepKey !== undefined ? list.findIndex((x) => x.k === stepKey) : -1;
  let idx = byStage >= 0 ? byStage : (order[s.state] || 1) - 1;
  idx = Math.max(0, Math.min(list.length - 1, idx));
  const used = [...stepModels(events).values()];
  const model = ri !== null ? ri.model : (used[used.length - 1]?.model ?? 'opus');
  const elapsed = ri !== null ? now - ri.startedAt : 0;
  const frac = ri !== null ? Math.min(0.85, 1 - Math.exp(-elapsed / (STAGE_TAU[ri.stage] ?? 600e3))) : 0;
  const stage = ri === null ? '' : (STAGE_KO[ri.stage] ?? ri.stage);
  return {
    mode: ri !== null ? 'run' : 'idle',
    model,
    info: ri !== null ? `${model} · ${ri.effort} · ${stage}` : `${model} · ${stateName(s.state)}`,
    title: ri !== null ? `${model} / ${ri.effort} — ${stage} 실행 중` : `${model} — ${stateName(s.state)}`,
    left: `calc(10px + (100% - 20px) * ${(idx + 0.5 + frac) / list.length})`,
    elapsed: ri !== null ? `${dur(elapsed)} · ${Math.round((frac / 0.85) * 100)}%` : '',
  };
}

// ---------------------------------------------------------------- 머리 · 확인 카드

export interface Stats {
  readonly elapsed: string;
  readonly claudeRuns: number;
  readonly tools: number;
  /** 토큰(입력 ↑ · 출력 ↓) 또는 — */
  readonly tokens: string;
}

/** 구독제라 비용 대신 토큰: Claude 실행 완료 이벤트(「■ …」)의 「토큰 in=N out=M」 합. 걸린 시간은 첫 이벤트부터(진행 중이면 지금까지). */
export function statsOf(
  s: Pick<IssueSessionView, 'state' | 'createdAt' | 'updatedAt'>,
  events: readonly Pick<IssueEventView, 'kind' | 'message' | 'createdAt'>[],
  now: number,
): Stats {
  const claude = events.filter((e) => e.kind === 'CLAUDE' && (e.message ?? '').startsWith('■'));
  let tin = 0;
  let tout = 0;
  for (const e of claude) {
    const m = /토큰 in=(\d+) out=(\d+)/.exec(e.message ?? '');
    if (m !== null) {
      tin += Number(m[1]);
      tout += Number(m[2]);
    }
  }
  const first = new Date(events[0]?.createdAt ?? s.createdAt).getTime();
  const last = isActive(s.state) ? now : new Date(s.updatedAt).getTime();
  return {
    elapsed: dur(last - first),
    claudeRuns: claude.length,
    tools: events.filter((e) => e.kind === 'TOOL').length,
    tokens: tin || tout ? `↑${kfmt(tin)} ↓${kfmt(tout)}` : '—',
  };
}

export interface ActionView {
  /** 카드를 보일지(끝나지 않은 세션) */
  readonly show: boolean;
  readonly waiting: boolean;
  /** 진행·피드백을 막는다(대표 세션이 아니거나 앞 답변을 처리하는 중) */
  readonly blocked: boolean;
  readonly note: string;
}

export function actionView(
  s: Pick<IssueSessionView, 'id' | 'state' | 'projectPath' | 'issueNumber'>,
  ov: Pick<AgentOverview, 'activeIds' | 'busyIds'> | null,
): ActionView {
  const waiting = isWaiting(s.state);
  const mine = ov !== null && ov.activeIds.includes(s.id);
  const busyMine = ov !== null && ov.busyIds.includes(s.id);
  const multi = (ov?.activeIds.length ?? 0) > 1;
  return {
    show: isActive(s.state),
    waiting,
    blocked: !mine || busyMine,
    note:
      waiting && busyMine
        ? '이전 답변을 처리하는 중입니다…'
        : s.state === 'MERGE_WAIT'
          ? multi
            ? `동시 진행 중: 자기방에서는 「병합 ${repoName(s.projectPath)}#${s.issueNumber}」처럼 대상을 붙여 답합니다(병합 대기는 대상이 있어야 합니다)`
            : '메신저 자기방에서는 「병합」「중단」「diff」「피드백: …」 만 인정됩니다(「진행」은 병합이 아닙니다)'
          : waiting
            ? multi
              ? '동시 진행 중: 자기방에서는 「repo#1 진행」처럼 대상을 앞에 붙여 답합니다'
              : '메신저 자기방에서는 「진행」「중단」「diff」「피드백: …」 만 인정됩니다'
            : '',
  };
}

/**
 * 답변(`POST /api/issues-reply`)이 세션에 전달됐는가 — 서버의 답 「… 에 답변을 전달했습니다」로 가린다(화면 계약).
 * 받지 않은 답(지금은 답을 받지 않는 단계, 병합 대기 입력칸의 「병합」·「진행」·「검증」 안내 …)에는 그 말이 없다 —
 * 화면은 그 글을 오류 토스트로 보이고 입력칸을 남긴다.
 */
export const replyDelivered = (result: string | null | undefined): boolean => /전달했습니다/.test(result ?? '');

/**
 * 「중단」 확인 창의 글(에이전트 화면의 확인 카드·홈의 이슈 카드). PR 을 올린 뒤(CI 확인·PR 수정·병합 대기·병합 중)의 중단은
 * PR·브랜치를 남기고 세션만 닫는다 — 지우는 것은 이 PC 의 작업트리뿐이다. 어느 세션인지 모르면(null) PR 전의 글.
 */
export function abortConfirm(s: Pick<IssueSessionView, 'projectPath' | 'issueNumber' | 'state'> | null): string {
  if (s === null) {
    return '진행 중인 이슈를 중단할까요?\n작업트리의 변경은 버려집니다. 실행 중인 작업은 즉시 종료됩니다.';
  }
  const ref = `${s.projectPath}#${s.issueNumber}`;
  if (!PR_STATES.has(s.state)) {
    return `${ref} 를 중단할까요?\n작업트리의 변경은 버려집니다. 실행 중인 작업은 즉시 종료됩니다.`;
  }
  return (
    `${ref} 의 자동 처리를 중단할까요?\n` +
    'PR 과 브랜치는 그대로 남고 이 세션만 닫습니다(이슈도 닫지 않고, PR 에 중단했다는 코멘트를 남깁니다). 이 PC 의 작업트리는 지워져 아직 올리지 않은 변경은 버려집니다. 실행 중인 작업은 즉시 종료됩니다.' +
    (s.state === 'MERGING' ? '\n병합 요청이 이미 나갔으면, 병합되지 않았을 때만 중단됩니다.' : '')
  );
}

/** 브랜치 주소: 이슈 주소(`…/issues/12`)의 저장소 + `/tree/<브랜치>`. http(s) 가 아니면 null. */
export function branchUrl(issueUrl: string | null, branch: string | null): string | null {
  if (!issueUrl || !branch || !/^https?:\/\//.test(issueUrl)) {
    return null;
  }
  return `${issueUrl.replace(/\/issues\/\d+.*$/, '')}/tree/${branch}`;
}

/** 밖으로 여는 링크로 쓸 수 있는 주소(http·https 만) */
export const httpUrl = (u: string | null | undefined): string | null => (u && /^https?:\/\//.test(u) ? u : null);
