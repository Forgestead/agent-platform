import type { AutoMergeMode } from '../api/agent.ts';
import type { Settings } from '../setting/settings.ts';
import {
  KEY_AUTO_DESIGN,
  KEY_AUTO_MERGE,
  KEY_AUTO_MERGE_PAUSED,
  KEY_AUTO_REVIEW,
  KEY_CI_FIX_MAX,
  KEY_CI_TIMEOUT_MIN,
  KEY_DELETE_BRANCH,
  KEY_MAX_DIFF_FILES,
  KEY_MAX_DIFF_LINES,
  KEY_MERGE_DAILY_CAP,
  KEY_MERGE_POLICY_AT,
  KEY_PR_AUTOMATION,
  KEY_REVIEW_FIX_MAX,
  KEY_REVIEW_LEVEL,
  KEY_RISK_PATHS,
  KEY_SYNC_MAX,
} from './automation-keys.ts';
import { type MergePaused, type MergePausedRead, parseMergePaused } from './automation-notes.ts';
import { builtinRiskGlobs, parseRiskLines } from './merge-risk.ts';
import { sameProject, trimProjectPath } from './project-settings.ts';

/** CI 대기 상한(분): 기본·최소·최대(정한 것 (ab)). */
export const CI_TIMEOUT_MIN = { def: 60, min: 5, max: 1440 } as const;

/** CI 수정 반복 상한(회): 0 이면 CI 실패는 늘 사람에게 간다. */
export const CI_FIX_MAX = { def: 2, min: 0, max: 10 } as const;

/** 리뷰 지적 수정 반복 상한(회): 0 이면 리뷰 지적은 늘 사람에게 간다. */
export const REVIEW_FIX_MAX = { def: 2, min: 0, max: 5 } as const;

/** 기준 브랜치 합치기 상한(회 — BEHIND 따라잡기·충돌 해결, 3.9.0): 0 이면 늘 사람에게 간다. */
export const SYNC_MAX = { def: 2, min: 0, max: 5 } as const;

/** 하루 자동 병합 상한(건): 0 이면 자동 병합 없음. */
export const MERGE_DAILY_CAP = { def: 10, min: 0, max: 100 } as const;

/** 자동 병합할 변경의 줄 수 상한(더한 줄 + 지운 줄). */
export const MAX_DIFF_LINES = { def: 500, min: 1, max: 20000 } as const;

/** 자동 병합할 변경의 파일 수 상한. */
export const MAX_DIFF_FILES = { def: 30, min: 1, max: 500 } as const;

/** 자동 병합 모드(설정값). 기본 observe — 관문을 평가해 「자동이었다면」만 남기고 병합하지 않는다. */
export const AUTO_MERGE_MODES = ['off', 'observe', 'on'] as const satisfies readonly AutoMergeMode[];

export const AUTO_MERGE_DEFAULT: AutoMergeMode = 'observe';

/** 자동 병합 모드로 받는 글인가(off·observe·on, 앞뒤 공백·대소문자 무시). 아니면 null. */
export function parseAutoMergeMode(value: string | null | undefined): AutoMergeMode | null {
  const v = (value ?? '').trim().toLowerCase();
  return AUTO_MERGE_MODES.find((m) => m === v) ?? null;
}

/** 사용자 위험 경로 저장 결과(`setRiskPaths`). */
export type RiskPathsSave =
  | {
      readonly ok: true;
      /** 저장한 글에서 견줄 줄 수(빈 줄·주석 뺌) */
      readonly count: number;
      /** 앞 값의 glob 중 새 값에 없는 것의 수 — 0 이 아니면 위험 경로를 덜 보게 됐다 */
      readonly removed: number;
      /** 앞 값이 규칙에 맞지 않아(손으로 고친 값) 관문이 모든 PR 을 보류하던 것을 받을 수 있는 값으로 바꿨다 */
      readonly repaired: boolean;
      /** 끝 빗금도 `*`·`.` 도 없는 줄(「secrets」처럼 폴더 이름으로 보이는 줄) 수 — 그 이름의 파일에만 맞는다 */
      readonly bareNames: number;
    }
  | { readonly ok: false; readonly line: number; readonly why: string };

/**
 * 위험 경로 줄을 앞 값에서 새 값으로 바꿀 때 관문이 덜 보게 되는 정도(순수 함수). 앞 값의 glob(정규화한 것) 중 새 값에 없는 것의 수와,
 * 앞 값이 규칙에 맞지 않았는가(그동안 관문은 모든 PR 을 보류했다 — 받을 수 있는 값으로 바꾸면 풀린다). 새 값은 받을 수 있는 글이어야 한다.
 */
export function riskPathsWeakening(before: string, after: readonly string[]): { readonly removed: number; readonly repaired: boolean } {
  const old = parseRiskLines(before);
  if (!old.ok) {
    return { removed: 0, repaired: true };
  }
  const next = new Set(after);
  return { removed: new Set(old.patterns.filter((g) => !next.has(g))).size, repaired: false };
}

/** 줄 수가 아니라 「폴더 이름으로 보이는 줄」을 센다: 끝 빗금이 없고 마지막 조각에 `*`·`.` 이 없다(`secrets`, `/deploy/prod`). */
function bareNameCount(text: string): number {
  let n = 0;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.endsWith('/')) {
      continue;
    }
    const last = line.split('/').pop() ?? '';
    if (!last.includes('*') && !last.includes('.')) {
      n++;
    }
  }
  return n;
}

/** PR 리뷰 수준(설정값). off = CI 통과 뒤 리뷰 없이 병합 대기. `high` 는 내지 않는다(실측 — 범위 diff 를 읽지 않고 끝난 적이 있다). */
export const REVIEW_LEVELS = ['off', 'low', 'medium'] as const;

export type ReviewLevelSetting = (typeof REVIEW_LEVELS)[number];

export const REVIEW_LEVEL_DEFAULT: ReviewLevelSetting = 'low';

/** 리뷰 수준으로 받는 글인가(off·low·medium, 앞뒤 공백·대소문자 무시). 아니면 null. */
export function parseReviewLevel(value: string | null | undefined): ReviewLevelSetting | null {
  const v = (value ?? '').trim().toLowerCase();
  return REVIEW_LEVELS.find((l) => l === v) ?? null;
}

interface Range {
  readonly def: number;
  readonly min: number;
  readonly max: number;
}

export interface IssueAutomation {
  /** 설계 확인 자동: `## 확인 필요` 가 비었거나 「없음」인 설계안은 묻지 않고 수정한다(hotfix·재설계 제외). */
  autoDesign(): boolean;
  /** 리뷰 확인 자동: 봇 검사 OK + 독립 리뷰어 PASS 면 묻지 않고 커밋·푸시·Draft PR. */
  autoReview(): boolean;
  setAutoDesign(on: boolean): void;
  setAutoReview(on: boolean): void;
  /** PR 뒤 자동화(기본 꺼짐): PR 을 올린 뒤 CI 를 지켜보고, 실패하면 고쳐 푸시하고, 통과하면 병합 대기로 간다. */
  prAutomation(): boolean;
  setPrAutomation(on: boolean): void;
  /** CI 대기 상한(분, 5~1440, 기본 60). 넘으면 병합 대기로 사람에게 간다. */
  ciTimeoutMin(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setCiTimeoutMin(n: number): boolean;
  /** CI 수정 반복 상한(회, 0~10, 기본 2). */
  ciFixMax(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setCiFixMax(n: number): boolean;
  /** 병합 뒤 PR 브랜치 지우기(기본 켬). */
  deleteBranch(): boolean;
  setDeleteBranch(on: boolean): void;
  /** PR 리뷰 수준(off·low·medium, 기본 low — 모르는 글은 기본값). off 면 CI 통과 뒤 리뷰 없이 병합 대기. */
  reviewLevel(): ReviewLevelSetting;
  /** off·low·medium 이 아니면 저장하지 않고 false. */
  setReviewLevel(level: string): boolean;
  /** 리뷰 지적 수정 반복 상한(회, 0~5, 기본 2). */
  reviewFixMax(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setReviewFixMax(n: number): boolean;
  /** 기준 브랜치 합치기 상한(회, 0~5, 기본 2 — BEHIND 따라잡기·충돌 해결을 함께 센다, 3.9.0). */
  syncMax(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setSyncMax(n: number): boolean;
  // ---- 자동 병합 관문(3.7.0). 쓰기는 화면에서만(라우트가 `fromPage` 를 본다). 관문을 약하게 만드는 쓰기 뒤에는 부르는 쪽이
  // `touchPolicy` 와 알림을 한다(`mergePolicyLog`) — 쓰기 메서드는 스스로 부르지 않는다
  /** 자동 병합 모드(off·observe·on, 기본 observe — 모르는 글은 기본값). */
  autoMerge(): AutoMergeMode;
  /** off·observe·on 이 아니면 저장하지 않고 false. */
  setAutoMerge(mode: string): boolean;
  /** 하루 자동 병합 상한(건, 0~100, 기본 10). */
  mergeDailyCap(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setMergeDailyCap(n: number): boolean;
  /** 변경 줄 수 상한(1~20000, 기본 500). */
  maxDiffLines(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setMaxDiffLines(n: number): boolean;
  /** 변경 파일 수 상한(1~500, 기본 30). */
  maxDiffFiles(): number;
  /** 범위 밖·정수가 아니면 저장하지 않고 false. */
  setMaxDiffFiles(n: number): boolean;
  /** 사용자가 더한 위험 경로(줄마다 glob 하나, 기본 빈 글) — 저장된 글 그대로. 고정 목록은 `merge-risk.ts` 의 `RISK_PATHS_BUILTIN` */
  riskPaths(): string;
  /**
   * 사용자 위험 경로(글 전체)를 저장한다. 한 줄이라도 받을 수 없으면(`parseRiskLines`) 저장하지 않고 그 줄 번호·까닭.
   * 저장했으면 지금 견줄 줄 수와, 앞 값에 있던 glob 중 빠진 수(`removed`)·앞 값이 규칙에 맞지 않던 것을 고쳤는가(`repaired`) —
   * 둘 중 하나라도 있으면 관문을 약하게 만든 변경이다.
   */
  setRiskPaths(text: string): RiskPathsSave;
  /** 자동 병합을 멈춘 저장소 — 조회용(기본 빈 목록, 깨졌으면 빈 목록). 관문은 `mergePausedRead` 를 쓴다. */
  mergePaused(): MergePaused[];
  /** 자동 병합을 멈춘 저장소 — 관문용(깨졌으면 ok:false = 걸림). */
  mergePausedRead(): MergePausedRead;
  /**
   * 저장소의 자동 병합을 멈춘다(같은 저장소는 한 항목 — 경로는 `sameProject` 로 견준다). 새로 넣었으면 true, 이미 있었으면 그대로 두고 false.
   * 목록이 깨져 있으면 덮어쓰지 않고 false(깨진 동안 관문은 모든 저장소를 걸림으로 본다 — 덮어쓰면 그것이 풀린다).
   */
  pauseMerge(project: string, reason: string, now: Date): boolean;
  /** 멈춤을 푼다. 지웠으면 true, 없었거나 목록이 깨져 있으면 false. 이것은 관문을 약하게 만드는 변경이다 — 부르는 쪽이 `touchPolicy` 를 부른다. */
  resumeMerge(project: string): boolean;
  /**
   * 관문을 약하게 만든 마지막 시각(밀리초, `issue_merge_policy_at`). 적힌 적이 없으면 null. 손으로 고친 이상한 값이면 무한대 —
   * 어느 PR 도 「그 뒤에 올린 것」이 아니게 되어 관문이 걸린다.
   */
  policyAt(): number | null;
  touchPolicy(now: Date): void;
  /**
   * 견줄 위험 경로 glob: 고정 목록 + 저장된 사용자 줄(`parseRiskLines`). 저장된 줄이 규칙에 맞지 않으면(옛 값·손으로 고친 값) ok:false —
   * 관문은 걸림으로 본다(한 줄을 빼고 나머지로 보면 그 줄이 지키던 경로가 조용히 빠진다).
   */
  riskPatterns(): { readonly ok: true; readonly patterns: string[] } | { readonly ok: false };
}

/**
 * PR 리뷰가 실제로 도는 설치인가: 이슈 에이전트를 켰고(`ISSUE_ENABLED`) PR 을 만들고(`ISSUE_CREATE_PR`) PR 뒤 자동화를 켰고 리뷰 수준이 off 가 아니다.
 * 설치 점검의 PR 리뷰 항목이 이것이 참일 때만 `/code-review` 를 잰다 — 이슈 에이전트를 끈 설치는 저장된 설정(`bot_setting`)이 켜져 있어도
 * 리뷰가 돌 일이 없으니 Claude Code 를 띄우지 않는다.
 */
export function prReviewWanted(
  config: { readonly enabled: boolean; readonly createPr: boolean },
  automation: Pick<IssueAutomation, 'prAutomation' | 'reviewLevel'>,
): boolean {
  return config.enabled && config.createPr && automation.prAutomation() && automation.reviewLevel() !== 'off';
}

export function issueAutomation(settings: Pick<Settings, 'get' | 'set'>): IssueAutomation {
  const raw = (key: string): string => (settings.get(key) ?? '').trim();
  const on = (key: string) => raw(key).toLowerCase() === 'true';
  /** 비었으면 기본값, 아니면 'true' 일 때만 켬. */
  const flag = (key: string, def: boolean): boolean => {
    const v = raw(key).toLowerCase();
    return v === '' ? def : v === 'true';
  };
  /** 범위 안의 정수만, 아니면(없음·손으로 고친 이상한 값) 기본값. */
  const num = (key: string, r: Range): number => {
    const v = raw(key);
    const n = Number(v);
    return v !== '' && Number.isInteger(n) && n >= r.min && n <= r.max ? n : r.def;
  };
  /**
   * 관문의 상한(하루 상한·줄 수·파일 수): 없으면 기본값, 손으로 고친 이상한 값이면 가장 엄한 값(`min`) — 깨진 값이 기본값으로 돌아가
   * 사용자가 0 으로 꺼 둔 하루 상한이 10 이 되지 않게(PR #33 리뷰: 위험 경로·멈춘 목록·정책 시각처럼 깨지면 걸림 쪽으로).
   */
  const gateNum = (key: string, r: Range): number => {
    const v = raw(key);
    const n = Number(v);
    if (v === '') {
      return r.def;
    }
    return Number.isInteger(n) && n >= r.min && n <= r.max ? n : r.min;
  };
  const setNum = (key: string, r: Range, n: number): boolean => {
    if (!Number.isInteger(n) || n < r.min || n > r.max) {
      return false;
    }
    settings.set(key, String(n));
    return true;
  };
  const setFlag = (key: string, v: boolean): void => settings.set(key, v ? 'true' : 'false');
  return {
    autoDesign: () => on(KEY_AUTO_DESIGN),
    autoReview: () => on(KEY_AUTO_REVIEW),
    setAutoDesign: (v) => settings.set(KEY_AUTO_DESIGN, String(v)),
    setAutoReview: (v) => settings.set(KEY_AUTO_REVIEW, String(v)),
    prAutomation: () => flag(KEY_PR_AUTOMATION, false),
    setPrAutomation: (v) => setFlag(KEY_PR_AUTOMATION, v),
    ciTimeoutMin: () => num(KEY_CI_TIMEOUT_MIN, CI_TIMEOUT_MIN),
    setCiTimeoutMin: (n) => setNum(KEY_CI_TIMEOUT_MIN, CI_TIMEOUT_MIN, n),
    ciFixMax: () => num(KEY_CI_FIX_MAX, CI_FIX_MAX),
    setCiFixMax: (n) => setNum(KEY_CI_FIX_MAX, CI_FIX_MAX, n),
    deleteBranch: () => flag(KEY_DELETE_BRANCH, true),
    setDeleteBranch: (v) => setFlag(KEY_DELETE_BRANCH, v),
    reviewLevel: () => parseReviewLevel(raw(KEY_REVIEW_LEVEL)) ?? REVIEW_LEVEL_DEFAULT,
    setReviewLevel: (v) => {
      const level = parseReviewLevel(v);
      if (level === null) {
        return false;
      }
      settings.set(KEY_REVIEW_LEVEL, level);
      return true;
    },
    reviewFixMax: () => num(KEY_REVIEW_FIX_MAX, REVIEW_FIX_MAX),
    setReviewFixMax: (n) => setNum(KEY_REVIEW_FIX_MAX, REVIEW_FIX_MAX, n),
    syncMax: () => num(KEY_SYNC_MAX, SYNC_MAX),
    setSyncMax: (n) => setNum(KEY_SYNC_MAX, SYNC_MAX, n),
    autoMerge: () => parseAutoMergeMode(raw(KEY_AUTO_MERGE)) ?? AUTO_MERGE_DEFAULT,
    setAutoMerge: (v) => {
      const mode = parseAutoMergeMode(v);
      if (mode === null) {
        return false;
      }
      settings.set(KEY_AUTO_MERGE, mode);
      return true;
    },
    mergeDailyCap: () => gateNum(KEY_MERGE_DAILY_CAP, MERGE_DAILY_CAP),
    setMergeDailyCap: (n) => setNum(KEY_MERGE_DAILY_CAP, MERGE_DAILY_CAP, n),
    maxDiffLines: () => gateNum(KEY_MAX_DIFF_LINES, MAX_DIFF_LINES),
    setMaxDiffLines: (n) => setNum(KEY_MAX_DIFF_LINES, MAX_DIFF_LINES, n),
    maxDiffFiles: () => gateNum(KEY_MAX_DIFF_FILES, MAX_DIFF_FILES),
    setMaxDiffFiles: (n) => setNum(KEY_MAX_DIFF_FILES, MAX_DIFF_FILES, n),
    riskPaths: () => settings.get(KEY_RISK_PATHS) ?? '',
    setRiskPaths: (text) => {
      // 줄바꿈을 \n 으로 맞추고 끝의 빈 줄·공백만 뗀다(줄 번호가 화면의 입력과 어긋나지 않게 앞은 그대로)
      const value = text.replace(/\r\n|\r/g, '\n').trimEnd();
      const parsed = parseRiskLines(value);
      if (!parsed.ok) {
        return parsed;
      }
      const weakening = riskPathsWeakening(settings.get(KEY_RISK_PATHS) ?? '', parsed.patterns);
      settings.set(KEY_RISK_PATHS, value);
      return { ok: true, count: parsed.patterns.length, ...weakening, bareNames: bareNameCount(value) };
    },
    mergePaused: () => {
      const read = parseMergePaused(settings.get(KEY_AUTO_MERGE_PAUSED));
      return read.ok ? read.list : [];
    },
    mergePausedRead: () => parseMergePaused(settings.get(KEY_AUTO_MERGE_PAUSED)),
    pauseMerge: (project, reason, now) => {
      const read = parseMergePaused(settings.get(KEY_AUTO_MERGE_PAUSED));
      if (!read.ok || read.list.some((p) => sameProject(p.project, project))) {
        return false;
      }
      const entry: MergePaused = { project: trimProjectPath(project), at: now.toISOString(), reason };
      settings.set(KEY_AUTO_MERGE_PAUSED, JSON.stringify([...read.list, entry]));
      return true;
    },
    resumeMerge: (project) => {
      const read = parseMergePaused(settings.get(KEY_AUTO_MERGE_PAUSED));
      if (!read.ok) {
        return false;
      }
      const rest = read.list.filter((p) => !sameProject(p.project, project));
      if (rest.length === read.list.length) {
        return false;
      }
      settings.set(KEY_AUTO_MERGE_PAUSED, JSON.stringify(rest));
      return true;
    },
    policyAt: () => {
      const v = raw(KEY_MERGE_POLICY_AT);
      if (v === '') {
        return null;
      }
      const n = Number(v);
      return Number.isSafeInteger(n) && n >= 0 ? n : Number.POSITIVE_INFINITY;
    },
    touchPolicy: (now) => settings.set(KEY_MERGE_POLICY_AT, String(now.getTime())),
    riskPatterns: () => {
      const user = parseRiskLines(settings.get(KEY_RISK_PATHS) ?? '');
      return user.ok ? { ok: true, patterns: [...builtinRiskGlobs(), ...user.patterns] } : { ok: false };
    },
  };
}
