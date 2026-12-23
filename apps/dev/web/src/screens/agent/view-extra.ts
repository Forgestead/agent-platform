import type { IssueSessionView, OpenIssueItem, OpenIssueList } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';
import type { RepoListItem } from '@api/settings.ts';

import { repoName, stateName } from './view-base.ts';

/** 에이전트 화면의 계산: 서브 에이전트, 작업 공간으로, 이슈 목록 창, 보기 설정(순수 함수, 시험한다). */

// ---------------------------------------------------------------- 서브 에이전트

export interface SubAgent {
  /** 시작 이벤트 id */
  readonly id: number;
  readonly desc: string;
  readonly at: number;
  /** run(실행 중) · done · err · lost(세션이 끝났는데 결과 기록이 없다) */
  readonly status: 'run' | 'done' | 'err' | 'lost';
  readonly sec: number;
  /** 펼쳐 볼 본문의 이벤트(결과가 있으면 결과, 없으면 시작 프롬프트) */
  readonly detailId: number;
  /** 결과 본문의 앞부분(실시간으로 받아 본문이 있을 때만) */
  readonly summary: string;
}

/**
 * 서브 에이전트(Agent/Task 도구) 현황. 시작: TOOL 「Agent <설명>」 / 완료: TOOL_RESULT 「↳ Agent 완료 (<설명>) · Ns」 —
 * 설명으로 짝짓는다(병렬이라 순서로는 못 맞춘다). `alive` 는 세션이 지금 작업 중인지.
 */
export function subagentList(events: readonly IssueEventView[], alive: boolean, now: number): SubAgent[] {
  const starts: { id: number; desc: string; at: number }[] = [];
  const done: { desc: string; sec: number; err: boolean; at: number; ev: IssueEventView }[] = [];
  for (const e of events) {
    const m = e.message ?? '';
    if (e.kind === 'TOOL' && /^(Agent|Task)\s/.test(m)) {
      starts.push({ id: e.id, desc: m.replace(/^(Agent|Task)\s+/, '').trim(), at: new Date(e.createdAt).getTime() });
    } else if (e.kind === 'TOOL_RESULT' && /^(↳|⚠) (Agent|Task) 완료/.test(m)) {
      const mm = /완료 \((.*)\) · (\d+)s( · 오류)?/.exec(m);
      done.push({
        desc: mm ? (mm[1] ?? '').trim() : '',
        sec: mm ? Number(mm[2]) : 0,
        err: !!mm?.[3],
        at: new Date(e.createdAt).getTime(),
        ev: e,
      });
    }
  }
  return starts.map((s) => {
    const i = done.findIndex((d) => d.desc === s.desc || (!d.desc && d.at > s.at));
    const d = i >= 0 ? done.splice(i, 1)[0] : undefined;
    const status = d !== undefined ? (d.err ? 'err' : 'done') : alive ? 'run' : 'lost';
    return {
      id: s.id,
      desc: s.desc,
      at: s.at,
      status,
      sec: d !== undefined ? d.sec : Math.round((now - s.at) / 1000),
      detailId: d !== undefined ? d.ev.id : s.id,
      summary: d?.ev.detail ? String(d.ev.detail).replace(/\s+/g, ' ').slice(0, 140) : '',
    };
  });
}

// ---------------------------------------------------------------- 작업 공간으로

const clip = (h: string, t: string | null, max: number): string => {
  const s = (t ?? '').replace(/\r/g, '').trim();
  return s ? `\n\n## ${h}\n${s.length > max ? `${s.slice(0, max)}\n…(이하 생략)` : s}` : '';
};

/** 이슈 세션의 기록(설계·변경 요약·검증)을 작업 공간 입력칸에 넘겨줄 글(localStorage `ws.draft`). */
export function workspaceDraft(s: IssueSessionView): { readonly text: string; readonly from: string } {
  const text =
    `아래는 이슈 ${s.projectPath}#${s.issueNumber} 「${s.issueTitle ?? ''}」 의 에이전트 작업 기록입니다. 이것을 근거로 다음 일을 해 주세요:\n\n(여기에 할 일을 적으세요)\n\n---\n` +
    (s.issueUrl ? `이슈: ${s.issueUrl}\n` : '') +
    `상태: ${stateName(s.state)}` +
    (s.branchName ? `\n브랜치: ${s.branchName}` : '') +
    (s.prUrl ? `\nPR: ${s.prUrl}` : '') +
    clip('설계안', s.designText, 7000) +
    clip('변경 요약', s.changeSummary, 5000) +
    clip('검증 결과', s.verifyResult, 4000);
  return { text, from: `이슈 ${repoName(s.projectPath)}#${s.issueNumber} 기록` };
}

// ---------------------------------------------------------------- 이슈 목록 창

/** 왼쪽 저장소 한 줄: 대상 프로젝트(★) 먼저, 그다음 대상이 아닌 내 저장소. */
export interface RepoEntry {
  readonly path: string;
  readonly target: boolean;
  /** 토큰의 내 저장소 목록에 있다 */
  readonly mine: boolean;
  readonly isPrivate: boolean;
  readonly archived: boolean;
}

export function repoEntries(
  targets: readonly string[],
  repos: readonly Pick<RepoListItem, 'path' | 'private' | 'archived'>[],
): RepoEntry[] {
  const tset = new Set(targets.map((p) => p.toLowerCase()));
  const mine = new Map(repos.map((r) => [r.path.toLowerCase(), r]));
  const out: RepoEntry[] = targets.map((p) => {
    const r = mine.get(p.toLowerCase());
    return { path: p, target: true, mine: r !== undefined, isPrivate: !!r?.private, archived: !!r?.archived };
  });
  repos.forEach((r) => {
    if (!tset.has(r.path.toLowerCase())) {
      out.push({ path: r.path, target: false, mine: true, isPrivate: !!r.private, archived: !!r.archived });
    }
  });
  return out;
}

/** 저장소 이름: 내 저장소면 소유자를 뗀다. */
export const repoEntryName = (e: Pick<RepoEntry, 'path' | 'mine'>): string =>
  e.mine ? e.path.split('/').slice(1).join('/') || e.path : e.path;

const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** 창을 열 때 고를 저장소: 마지막으로 본 것 → 목록 거르기의 프로젝트 → 첫 대상 → 맨 위. */
export function initialRepo(list: readonly RepoEntry[], last: string, projFilter: string): string {
  const has = (p: string) => (p ? list.find((e) => samePath(e.path, p)) : undefined);
  return (has(last) ?? has(projFilter) ?? list.find((e) => e.target) ?? list[0])?.path ?? '';
}

export const findRepo = (list: readonly RepoEntry[], path: string): RepoEntry | undefined => list.find((e) => samePath(e.path, path));

type IssueListOk = Extract<OpenIssueList, { ok: true }>;

/** 고른 저장소의 상태 줄 */
export function repoStatus(
  d: Pick<IssueListOk, 'archived' | 'target' | 'label'>,
  e: RepoEntry,
): { readonly kind: 'archived' | 'target' | 'other'; readonly text: string } {
  const archived = d.archived || e.archived;
  const target = d.target ?? e.target;
  if (archived && !target) {
    return { kind: 'archived', text: '보관된 저장소는 시작할 수 없습니다' };
  }
  if (target) {
    return {
      kind: 'target',
      text: ` 대상 — '${d.label}' 라벨 이슈 자동 처리 중${archived ? ' · 보관된 저장소는 시작할 수 없습니다' : ''}`,
    };
  }
  return { kind: 'other', text: '대상 아님 — 시작하면 대상에 추가됩니다' };
}

/**
 * 이슈 한 줄의 버튼: 진행 중·완료면 보기(완료는 다시 시작을 두지 않는다 — 올라간 브랜치·PR 과 겹치는 두 번째 PR 이 생긴다),
 * 처리하지 않는 이슈는 없음, 보관 저장소면 비활성, 그 밖에는 시작(세션이 있었으면 다시 시작).
 */
export function issueAction(
  it: Pick<OpenIssueItem, 'active' | 'state' | 'blocked'>,
  archived: boolean,
): { readonly kind: 'go' | 'start' | 'none'; readonly label: string; readonly disabled: boolean; readonly primary: boolean } {
  if (it.active || it.state === 'DONE') {
    return { kind: 'go', label: '보기', disabled: false, primary: false };
  }
  if (it.blocked) {
    return { kind: 'none', label: '', disabled: true, primary: false };
  }
  const label = it.state ? '다시 시작' : '시작';
  return { kind: 'start', label, disabled: archived, primary: !archived && !it.state };
}

/** 시작 전 확인 문구(없으면 묻지 않는다): 다시 시작이면 기록이 지워진다는 것, 대상이 아니면 대상에 추가된다는 것. */
export function startConfirm(
  it: Pick<OpenIssueItem, 'iid' | 'state'>,
  d: Pick<IssueListOk, 'project' | 'target' | 'label'> & { readonly issues: readonly Pick<OpenIssueItem, 'labels'>[] },
): string {
  const ref = `${d.project}#${it.iid}`;
  const parts: string[] = [];
  if (it.state) {
    parts.push(`${ref} 를 처음부터 다시 시작할까요?\n이전 세션의 설계·활동 기록은 지워집니다.`);
  }
  if (!d.target) {
    const n = d.issues.filter((x) => x.labels.includes(d.label)).length;
    parts.push(
      `${d.project} 를 대상 프로젝트에 추가하고 #${it.iid} 을 시작합니다. 대상이 되면 '${d.label}' 라벨 이슈(지금 목록에 ${n}건)도 자동으로 처리됩니다.`,
    );
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------- 보기 설정

/** 글자 크기 단계(탭 본문 전체를 확대 — `--pz`) */
export const FONT_SCALES: readonly number[] = [1, 1.1, 1.22, 1.35];

/** 저장된 글자 크기 단계(옛 값 s·m·l 도 읽는다). 모르는 값이면 0. */
export function fontIndex(raw: string | null): number {
  const legacy: Readonly<Record<string, number>> = { s: 0, m: 1, l: 2 };
  const n = raw === null ? 0 : (legacy[raw] ?? Number(raw));
  return Number.isInteger(n) ? Math.max(0, Math.min(FONT_SCALES.length - 1, n)) : 0;
}
