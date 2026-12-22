import { log } from '@forgestead/agent-core/log.ts';

import type { IssueAutomation } from './automation.ts';
import { KEY_AUTO_MERGE_PAUSED, KEY_MERGE_POLICY_AT } from './automation-keys.ts';
import type { PolicyChangeVia, ProjectPolicyChange } from './projects-policy.ts';

/** 자동 병합 설정의 안내 글, 멈춘 저장소 기록 읽기, 정책 변경 기록(정책 시각, 알림). */

/** 「예상하지 못한 병합」으로 자동 병합을 멈춘 저장소 하나(`issue_auto_merge_paused` 의 항목 — `api/settings.ts` 의 `mergePaused`). */
export interface MergePaused {
  readonly project: string;
  /** ISO */
  readonly at: string;
  readonly reason: string;
}

/** 멈춘 저장소 목록 읽기: 읽음(`list`) 또는 깨짐 — 관문은 깨진 값을 「걸림」으로 읽는다(어느 저장소가 멈췄는지 모른다). */
export type MergePausedRead = { readonly ok: true; readonly list: MergePaused[] } | { readonly ok: false };

/**
 * `issue_auto_merge_paused`(JSON 배열)를 읽는다. 빈 값이면 빈 목록. JSON 이 깨졌거나 배열이 아니거나 모양이 틀린 항목이
 * 하나라도 있으면 깨짐이다 — 이 키는 `pauseMerge`·`resumeMerge` 만 쓰므로 틀린 모양은 손으로 고친 값이다.
 */
export function parseMergePaused(text: string | null | undefined): MergePausedRead {
  const v = (text ?? '').trim();
  if (v === '') {
    return { ok: true, list: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(v);
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false };
  }
  const list: MergePaused[] = [];
  for (const item of parsed as unknown[]) {
    const r = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : null;
    if (r === null || typeof r.project !== 'string' || typeof r.at !== 'string' || typeof r.reason !== 'string') {
      return { ok: false };
    }
    list.push({ project: r.project, at: r.at, reason: r.reason });
  }
  return { ok: true, list };
}

/**
 * 자동 병합(관찰 포함)이 지금 돌지 않거나 모든 PR 을 보류하는 까닭 한 줄(`IssueAutomationView.autoMergeNote`). 모드가 off 면 null(끈 것이 까닭이다),
 * 돌 수 있으면 null. 관문은 리뷰가 방금 통과시킨 PR 에서만 열리므로 이슈 에이전트·PR 만들기·PR 뒤 자동화·리뷰 중 하나라도 꺼져 있으면 돌지 않는다.
 * 관문이 「걸림」으로 읽는 손상된 값(위험 경로·멈춘 저장소·정책 시각)도 알린다 — 켜 놓고 아무 일도 일어나지 않는 까닭이 화면에 보이게.
 */
export function autoMergeNote(
  config: { readonly enabled: boolean; readonly createPr: boolean },
  automation: Pick<
    IssueAutomation,
    'autoMerge' | 'prAutomation' | 'reviewLevel' | 'mergeDailyCap' | 'riskPatterns' | 'mergePausedRead' | 'policyAt'
  >,
): string | null {
  const mode = automation.autoMerge();
  if (mode === 'off') {
    return null;
  }
  if (!config.enabled) {
    return '이슈 에이전트가 꺼져 있습니다(ISSUE_ENABLED) — 자동 병합 관문이 돌지 않습니다';
  }
  if (!config.createPr) {
    return 'PR 을 만들지 않는 설치입니다(ISSUE_CREATE_PR=false) — 자동 병합 관문이 돌지 않습니다';
  }
  if (!automation.prAutomation()) {
    return 'PR 뒤 자동화가 꺼져 있습니다 — 자동 병합 관문이 돌지 않습니다';
  }
  if (automation.reviewLevel() === 'off') {
    return 'PR 리뷰가 꺼져 있습니다 — 관문은 리뷰를 통과한 PR 에서만 열리므로 돌지 않습니다';
  }
  if (!automation.riskPatterns().ok) {
    return '저장된 위험 경로에 받을 수 없는 줄이 있습니다 — 관문이 모든 PR 을 보류합니다(위험 경로를 다시 저장하세요)';
  }
  if (!automation.mergePausedRead().ok) {
    return `멈춘 저장소 목록(${KEY_AUTO_MERGE_PAUSED})이 손상됐습니다 — 관문이 모든 PR 을 보류합니다`;
  }
  if (automation.policyAt() === Number.POSITIVE_INFINITY) {
    return `정책 시각(${KEY_MERGE_POLICY_AT})이 손상됐습니다 — 관문이 모든 PR 을 보류합니다`;
  }
  if (mode === 'on' && automation.mergeDailyCap() === 0) {
    return '하루 자동 병합 상한이 0 입니다 — 관문은 평가하지만 병합하지 않습니다';
  }
  return null;
}

/** 알림함·메신저 글의 머리(「자동 병합 설정이 바뀜: 무엇 → 무엇」). */
export const POLICY_CHANGED_HEAD = '자동 병합 설정이 바뀜';

/** 알림 본문 — 정책 시각을 올린 뜻. */
export const POLICY_CHANGED_NOTE = '이 시각 전에 PR 을 올린 세션은 자동 병합하지 않고 사람에게 넘깁니다.';

/** 메신저 글에 싣는 「무엇」의 길이 상한(구성 묶음은 여러 프로젝트를 한 줄에 잇는다). */
const POLICY_TEXT_MAX = 600;

/**
 * 관문을 약하게 만든 변경의 기록(9-4): 정책 시각을 올리고(`touchPolicy` — 그 전에 PR 을 올린 세션은 관문 1 에서 걸린다)
 * 알림함(system, warn) + 메신저(시스템 알림 — 끌 수 있다)로 「자동 병합 설정이 바뀜: 무엇 → 무엇」을 남긴다.
 * 쓰기가 끝난 **뒤에, 같은 동기 구간에서** 부른다(관문의 동기 구간과 끼어들지 않게). 알림 글에 토큰·파일 경로를 싣지 않는다 —
 * 「무엇」은 고정 문구 + 값(모드·수·저장소 이름·브랜치 이름)만.
 */
export interface MergePolicyLog {
  /** 관문을 약하게 만든 변경: 정책 시각을 올리고 알린다. `link` 는 알림함 항목의 링크(없으면 이슈 자동화 구획). */
  weakened(what: string, link?: string): void;
  /**
   * 프로젝트 설정의 변경(`IssueProjects.setOnPolicyChange`). 개발 브랜치 자동 감지(`detect`)는 정책 시각만 올린다 — 프로젝트를 더하는
   * 응답이 감지한 브랜치를 이미 알린다. 그 밖(화면 저장·구성 묶음)은 `weakened` 와 같다.
   */
  projectsChanged(changes: readonly ProjectPolicyChange[], via: PolicyChangeVia): void;
}

export interface MergePolicyLogDeps {
  readonly automation: Pick<IssueAutomation, 'touchPolicy'>;
  readonly notifications: { add(kind: string, level: string, title: string, body?: string | null, link?: string | null): void };
  /** 메신저 자기 대화(조립이 `command/channels.ts` 의 `systemSender` — 시스템 알림 유형을 따르고 보낼 수 없으면 보내지 않는다). 없으면 알림함만 */
  readonly sendSelf?: ((text: string) => void) | null;
  readonly now?: () => Date;
}

export function mergePolicyLog(d: MergePolicyLogDeps): MergePolicyLog {
  const now = d.now ?? (() => new Date());
  const weakened = (what: string, link?: string): void => {
    // 정책 시각이 먼저다(던지면 그대로 올린다 — 알림이 실패해도 시각은 올라가야 한다)
    d.automation.touchPolicy(now());
    log.info(`${POLICY_CHANGED_HEAD}: ${what}`);
    d.notifications.add('system', 'warn', `${POLICY_CHANGED_HEAD}: ${what}`, POLICY_CHANGED_NOTE, link ?? '/settings#s=automation');
    if (d.sendSelf == null) {
      return;
    }
    try {
      const text = what.length > POLICY_TEXT_MAX ? `${what.slice(0, POLICY_TEXT_MAX)}…` : what;
      d.sendSelf(`[봇] ${POLICY_CHANGED_HEAD}: ${text}\n${POLICY_CHANGED_NOTE}`);
    } catch (e) {
      log.warn(`자동 병합 설정 변경 알림 전달 실패(무시): ${e instanceof Error ? e.name : typeof e}`);
    }
  };
  return {
    weakened,
    projectsChanged(changes, via) {
      const real = changes.filter((c) => c.changes.length > 0);
      if (real.length === 0) {
        return;
      }
      const what = real.map((c) => `${c.project} ${c.changes.join(' · ')}`).join(' / ');
      if (via === 'detect') {
        d.automation.touchPolicy(now());
        log.info(`${POLICY_CHANGED_HEAD}(알림 없음 — 개발 브랜치 자동 감지): ${what}`);
        return;
      }
      const link = real.length === 1 ? `/settings#s=projects&p=${encodeURIComponent(real[0]!.project)}` : '/settings#s=projects';
      weakened(via === 'bundle' ? `구성 묶음 가져오기 — ${what}` : what, link);
    },
  };
}
