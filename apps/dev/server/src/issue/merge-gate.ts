import type { CiDetail, MergeGateItemView, MergeGateView } from '../api/agent.ts';
import { type PullStatus, rollupVerdict } from './ci.ts';
import { riskHits } from './merge-risk.ts';
import { sameProject } from './project-settings.ts';
import { BYTES_PER_LINE, RANGE_BYTES_MAX, type RangeFile, type RangeShape } from './range-shape.ts';
import { isTestPath, shortSha } from './texts.ts';

/** 자동 병합 관문(3.7.0)의 판정 — 읽어 온 값만 받는 순수 함수. 위험 규칙은 `merge-risk.ts`, 범위 모양은 `range-shape.ts`, 글은 `merge-gate-text.ts` 에 있다. */

/** 관문 항목의 이름(화면·까닭 글). 까닭의 「보류(…)」에 이 이름이 들어간다. */
export const GATE_ITEM_NAMES: Readonly<Record<MergeGateItemView['key'], string>> = {
  target: '자동 병합 대상',
  same: '같은 변경',
  ci: 'CI 통과',
  review: '리뷰 통과',
  risk: '위험 규칙',
  state: '병합 가능 상태',
  brake: '브레이크',
};

/** 병합해도 되는 `mergeStateStatus`. 그 밖(null·모르는 값 포함)은 걸림. */
export const MERGEABLE_STATES: ReadonlySet<string> = new Set(['CLEAN', 'HAS_HOOKS']);

/** 읽다가 실패한 값 — detail 에는 오류 종류 이름만 싣는다(절대 경로·GitHub 문구 없음). */
export interface GateReadError {
  readonly error: string;
}

/** 관문이 판정에 쓰는 값(모두 이미 읽은 것). 서비스가 모아 넘긴다. */
export interface GateFacts {
  readonly mode: 'observe' | 'on';
  /** 평가 시각(밀리초) */
  readonly at: number;
  /** 세션이 리뷰한 head(전체 SHA) */
  readonly head: string;
  readonly project: string;
  /** 세션 `base_branch` */
  readonly baseBranch: string | null;
  readonly workType: string | null;
  readonly mergeManual: boolean;
  /** 사람·봇이 이 head 의 병합을 시도했다(`merge_attempt_sha` 가 head) */
  readonly mergeTried: boolean;
  readonly pushedShas: readonly string[];
  readonly ciState: string | null;
  readonly ciDetail: CiDetail | null;
  /** PR 을 올린 시각(밀리초) — 없으면 걸림 */
  readonly prOpenedAt: number | null;
  /** 자동 병합 정책 시각(`policyAt()` — 이상한 값은 Infinity) */
  readonly policyAt: number | null;
  readonly basis:
    { readonly dev: string; readonly devSaved: boolean; readonly deploy: string; readonly deployGuessed: boolean } | GateReadError;
  readonly autoMergeDeploy: boolean;
  /** 이 저장소가 아직 대상 프로젝트인가(빠진 저장소의 진행 중인 PR 은 자동 병합하지 않는다 — PR #33 리뷰) */
  readonly targetProject: boolean;
  readonly issue: { readonly open: boolean } | GateReadError;
  /** 이 head 의 마지막 리뷰 행(없으면 null) */
  readonly review: {
    readonly verdict: string;
    readonly engine: string;
    readonly level: string;
    readonly denials: number;
    /** 그 리뷰가 본 범위의 patch-id(3.9.0, 없으면 null — 옛 행·읽지 못함) */
    readonly patchId?: string | null;
  } | null;
  /** 지금 범위(`<merge-base>...HEAD`)의 patch-id(3.9.0). 리뷰 행에 patch-id 가 있으면 같아야 한다. 빠지면(옛 호출) 보지 않는다 */
  readonly patchId?: string | null | GateReadError;
  /** 리뷰 전 확인이 구한 범위 파일(이름 바꾸기를 찾지 않은 목록) */
  readonly rangeFiles: readonly string[];
  readonly shape: RangeShape | GateReadError;
  readonly riskPatterns: { readonly ok: true; readonly patterns: readonly string[] } | { readonly ok: false };
  readonly maxDiffLines: number;
  readonly maxDiffFiles: number;
  /** 마지막으로 읽은 PR 상태 한 응답 */
  readonly status: PullStatus;
  /** PR 상태를 읽은 횟수(UNKNOWN 을 다시 읽었으면 1 보다 크다) */
  readonly statusReads: number;
  readonly paused: { readonly ok: true; readonly list: readonly { readonly project: string }[] } | { readonly ok: false };
  readonly dailyCap: number;
  /** 오늘 자동 병합한 수 + 지금 자동 병합 중인 다른 세션 수 */
  readonly todayAuto: number;
  /** 이 세션의 앞 평가(`merge_gate`) — `first` 를 잇는다 */
  readonly previous: MergeGateView | null;
}

function isReadError(v: object): v is GateReadError {
  return 'error' in v;
}

function item(key: MergeGateItemView['key'], fails: readonly string[], okDetail: string | null): MergeGateItemView {
  return { key, name: GATE_ITEM_NAMES[key], ok: fails.length === 0, detail: fails.length === 0 ? okDetail : fails.join(' · ') };
}

/** 앞 다섯 개를 쉼표로, 넘으면 「외 N개」. */
function firstFive(items: readonly string[]): string {
  return items.length <= 5 ? items.join(', ') : `${items.slice(0, 5).join(', ')} 외 ${items.length - 5}개`;
}

function targetItem(f: GateFacts): MergeGateItemView {
  const fails: string[] = [];
  const base = f.status.baseRef;
  if (base === null || base !== f.baseBranch) {
    fails.push(`PR 기준 브랜치(${base ?? '?'})가 세션 기준(${f.baseBranch ?? '?'})과 다름`);
  }
  let okDetail: string | null = null;
  if (isReadError(f.basis)) {
    fails.push(`개발·배포 브랜치를 읽지 못함(${f.basis.error})`);
  } else {
    const b = f.basis;
    if (f.baseBranch !== b.dev) {
      fails.push(`세션 기준(${f.baseBranch ?? '?'})이 지금 개발 브랜치(${b.dev})와 다름`);
    }
    if (!f.autoMergeDeploy) {
      if (!b.devSaved) {
        fails.push('개발 브랜치를 프로젝트 설정에 정하세요');
      } else if (b.dev === b.deploy) {
        fails.push(`개발 브랜치가 배포 브랜치(${b.deploy})와 같음`);
      }
    }
    okDetail = `개발 ${b.dev} → 배포 ${b.deploy}${b.deployGuessed ? '(추측)' : ''}${f.autoMergeDeploy ? ' · 배포 브랜치 자동 병합 허용' : ''}`;
  }
  if (!f.targetProject) {
    fails.push('대상 프로젝트에서 빠진 저장소');
  }
  if (f.workType === 'hotfix') {
    fails.push('hotfix 작업');
  }
  if (f.mergeManual) {
    fails.push('병합 대기를 거친 세션');
  }
  if (f.mergeTried) {
    fails.push('병합을 시도한 커밋');
  }
  if (isReadError(f.issue)) {
    fails.push(`이슈를 읽지 못함(${f.issue.error})`);
  } else if (!f.issue.open) {
    fails.push('이슈가 닫힘');
  }
  if (f.prOpenedAt === null) {
    fails.push('PR 을 올린 시각 기록이 없음');
  } else if (f.policyAt === Infinity) {
    fails.push('자동 병합 정책 시각을 읽지 못함');
  } else if (f.policyAt !== null && f.policyAt >= f.prOpenedAt) {
    fails.push('PR 을 올린 뒤 자동 병합 설정이 바뀜');
  }
  return item('target', fails, okDetail);
}

function sameItem(f: GateFacts): MergeGateItemView {
  const fails: string[] = [];
  if (!f.pushedShas.includes(f.head)) {
    fails.push(`봇이 올리지 않은 head(${shortSha(f.head)})`);
  }
  if (f.ciDetail === null || f.ciDetail.headSha !== f.head) {
    fails.push('CI 기록이 이 커밋의 것이 아님');
  } else if (f.ciState !== 'success' && f.ciState !== 'local_success') {
    fails.push(`CI 상태 ${f.ciState ?? '없음'}`);
  }
  if (f.review === null || f.review.verdict !== 'pass') {
    fails.push('이 커밋의 리뷰 통과 기록 없음');
  } else if (f.review.patchId != null && f.patchId !== undefined) {
    // 리뷰가 본 변경과 지금 범위가 같은가(patch-id — 기준 브랜치를 합친 뒤 앞 리뷰를 쓴 커밋도 여기서 다시 본다). 읽지 못하면 걸림
    if (f.patchId === null || typeof f.patchId !== 'string') {
      fails.push('patch-id 를 읽지 못함');
    } else if (f.patchId !== f.review.patchId) {
      fails.push('리뷰한 변경과 다름(patch-id)');
    }
  }
  const st = f.status;
  if (st.merged || st.state !== 'OPEN') {
    fails.push(`PR 이 열려 있지 않음(${st.merged ? 'MERGED' : st.state})`);
  }
  if (st.headRefOid !== f.head) {
    fails.push(`PR head 가 바뀜(${shortSha(st.headRefOid)})`);
  }
  return item('same', fails, `head ${shortSha(f.head)}`);
}

function ciItem(f: GateFacts): MergeGateItemView {
  const st = f.status;
  if (st.checksError != null) {
    return item('ci', ['체크를 읽지 못함'], null);
  }
  const presence = f.ciDetail !== null && f.ciDetail.headSha === f.head ? f.ciDetail.presence : null;
  const required = presence?.kind === 'required' ? presence.names : [];
  const verdict = rollupVerdict(st.checks, required, st.truncated);
  switch (verdict.kind) {
    case 'success': {
      const names = new Set(st.checks.map((c) => c.name));
      return item('ci', [], required.length > 0 ? `필수 체크 ${required.length}개 통과` : `체크 ${names.size}개 통과`);
    }
    case 'none':
      return f.ciState === 'local_success' ? item('ci', [], '검사 명령 통과(CI 없음)') : item('ci', ['체크가 없음'], null);
    case 'pending': {
      if (verdict.waiting.length === 0) {
        return item('ci', ['체크를 다 읽지 못함'], null); // 체크가 너무 많아 잘린 응답
      }
      const running = `도는 중: ${firstFive(verdict.waiting)}`;
      return item(
        'ci',
        [f.ciState === 'local_success' && st.checks.length > 0 ? `검사 명령 통과 뒤 체크가 생김(${running})` : running],
        null,
      );
    }
    case 'failure':
      return item('ci', [`실패: ${firstFive(verdict.failed.map((c) => c.name))}`], null);
  }
}

function reviewItem(f: GateFacts): MergeGateItemView {
  const r = f.review;
  if (r === null || r.verdict !== 'pass') {
    return item('review', [r === null ? '이 커밋의 리뷰 기록 없음' : `리뷰 판정 ${r.verdict}`], null);
  }
  const fails: string[] = [];
  if (r.engine !== 'code-review') {
    fails.push(r.engine === 'builtin' ? '내장 리뷰어의 통과' : `리뷰 엔진 ${r.engine}`);
  }
  if (r.denials > 0) {
    fails.push(`거부 ${r.denials}건이 있는 통과`);
  }
  const tests = f.rangeFiles.filter(isTestPath).length;
  if (r.level === 'low' && tests > 0) {
    fails.push(`low 리뷰는 시험 파일 ${tests}개를 읽지 않음`);
  }
  return item('review', fails, `${r.engine}/${r.level} · 거부 ${r.denials}`);
}

function riskItem(f: GateFacts): MergeGateItemView {
  if (isReadError(f.shape)) {
    return item('risk', [`범위를 읽지 못함(${f.shape.error})`], null);
  }
  const shape = f.shape;
  const fails: string[] = [];
  const pathsOf = (pick: (x: RangeFile) => boolean): string[] => shape.files.filter(pick).map((x) => x.path);
  const binary = pathsOf((x) => x.binary);
  if (binary.length > 0) {
    fails.push(`이진 파일: ${firstFive(binary)}`);
  }
  const gitlinks = pathsOf((x) => x.kind === 'gitlink');
  if (gitlinks.length > 0) {
    fails.push(`서브모듈: ${firstFive(gitlinks)}`);
  }
  const links = pathsOf((x) => x.kind === 'symlink');
  if (links.length > 0) {
    fails.push(`심볼릭 링크: ${firstFive(links)}`);
  }
  const modes = pathsOf((x) => x.modeChanged);
  if (modes.length > 0) {
    fails.push(`파일 모드 변경: ${firstFive(modes)}`);
  }
  const lines = shape.files.reduce((n, x) => n + x.added + x.deleted, 0);
  if (lines > f.maxDiffLines) {
    fails.push(`변경 ${lines}줄(상한 ${f.maxDiffLines}줄)`);
  }
  const paths = [...new Set([...f.rangeFiles, ...shape.files.map((x) => x.path)])];
  if (paths.length > f.maxDiffFiles) {
    fails.push(`파일 ${paths.length}개(상한 ${f.maxDiffFiles}개)`);
  }
  const maxBytes = f.maxDiffLines * BYTES_PER_LINE;
  if (shape.bytes === null) {
    fails.push(`diff 가 ${RANGE_BYTES_MAX / 1024 / 1024}MB 를 넘음`);
  } else if (shape.bytes > maxBytes) {
    fails.push(`diff ${shape.bytes}바이트(상한 ${maxBytes}바이트)`);
  }
  if (!f.riskPatterns.ok) {
    fails.push('위험 경로 규칙을 읽지 못함');
  } else {
    const hits = riskHits(paths, f.riskPatterns.patterns);
    if (hits.length > 0) {
      fails.push(`위험 경로: ${firstFive(hits)}`);
    }
  }
  return item('risk', fails, `${lines}줄 · 파일 ${paths.length}개`);
}

function stateItem(f: GateFacts): MergeGateItemView {
  const state = f.status.mergeStateStatus;
  if (state !== null && MERGEABLE_STATES.has(state)) {
    return item('state', [], state);
  }
  if (state === null) {
    return item('state', ['병합 상태를 읽지 못함'], null);
  }
  return item('state', [state === 'UNKNOWN' && f.statusReads > 1 ? `UNKNOWN(${f.statusReads}번 읽음)` : state], null);
}

function brakeItem(f: GateFacts): MergeGateItemView {
  const fails: string[] = [];
  if (!f.paused.ok) {
    fails.push('멈춘 저장소 목록을 읽지 못함');
  } else if (f.paused.list.some((p) => sameProject(p.project, f.project))) {
    fails.push('이 저장소의 자동 병합이 멈춤');
  }
  if (f.todayAuto >= f.dailyCap) {
    fails.push(`오늘 자동 병합 ${f.todayAuto}건(하루 상한 ${f.dailyCap}건)`);
  }
  return item('brake', fails, `오늘 자동 병합 ${f.todayAuto}건(하루 상한 ${f.dailyCap}건)`);
}

/**
 * 관문 판정(계획 9-2). 항목 일곱을 모두 보고(앞에서 걸려도 나머지를 본다 — 관찰 통계가 항목별로 센다) `MergeGateView` 를 만든다.
 * `first` 는 앞 평가가 있을 때만 — 앞 평가의 `first`(없으면 앞 평가 자신)를 그대로 잇는다.
 */
export function judgeGate(f: GateFacts): MergeGateView {
  const items = [targetItem(f), sameItem(f), ciItem(f), reviewItem(f), riskItem(f), stateItem(f), brakeItem(f)];
  const view: MergeGateView = {
    headSha: f.head,
    mode: f.mode,
    wouldMerge: items.every((i) => i.ok),
    items,
    at: new Date(f.at).toISOString(),
  };
  if (f.previous === null) {
    return view;
  }
  const p = f.previous;
  return { ...view, first: p.first ?? { headSha: p.headSha, wouldMerge: p.wouldMerge, at: p.at } };
}
