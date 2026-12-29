import type { AgentOverview, IssueSessionView } from '@api/agent.ts';
import type { PlanRow } from '@api/plan.ts';

import { STATE_NAMES, stateClass } from '../../lib/format.ts';
import { isWaiting, repoName } from './view-base.ts';
import { PLAN_BADGE } from './view-plan.ts';

/** 작업 목록의 계산(순수 함수, 시험한다): 계획과 GitHub 이슈를 「작업」 하나로 묶고 프로젝트마다 센다. */

/** ask: 사용자의 확인을 기다린다 · run: 진행 중이거나 대기 중 · done: 끝났다(완료, 중단, 실패, 닫은 계획) */
export type TaskGroup = 'ask' | 'run' | 'done';

export interface Task {
  /** `p<계획 id>` 또는 `s<세션 id>` */
  readonly key: string;
  readonly group: TaskGroup;
  readonly project: string;
  /** 제목 위의 작은 글: 「계획」, 「GitHub 이슈 #27」 */
  readonly kind: string;
  readonly title: string;
  /** 배지의 색과 글 */
  readonly badge: readonly [string, string];
  readonly failed: boolean;
  /** 계획의 진행(「이슈 1/3」). 없으면 '' */
  readonly progress: string;
  readonly at: string;
  /** 눌렀을 때 열 것: 세션이 있으면 그 세션, 없으면 계획 */
  readonly open: { readonly kind: 'session' | 'plan'; readonly id: number };
  /** 진행 상황을 보는 세션(모델 표시). 없으면 null */
  readonly sessionId: number | null;
}

const badgeOf = (state: string): readonly [string, string] => [stateClass(state), STATE_NAMES[state] ?? state];

type Overview = Pick<AgentOverview, 'sessions' | 'busyIds'>;

/** 확인할 일, 진행 중, 끝난 작업 순서. 그 안에서는 새것부터 */
export function buildTasks(ov: Overview, plans: readonly PlanRow[]): Task[] {
  const asks = (id: number, state: string): boolean => isWaiting(state) && !ov.busyIds.includes(id);
  // 닫은 계획의 이슈가 아직 진행 중이면 이슈로 따로 보인다
  const planned = new Set(plans.filter((p) => p.state !== 'CLOSED').flatMap((p) => p.sessionIds));
  const tasks = [
    ...plans.map((p) => planTask(p, asks)),
    ...ov.sessions
      .filter((s) => !planned.has(s.id) && (s.active || s.pending || !plans.some((p) => p.sessionIds.includes(s.id))))
      .map((s) => issueTask(s, asks(s.id, s.state))),
  ];
  const rank = { ask: 0, run: 1, done: 2 } as const;
  return tasks.sort((a, b) => rank[a.group] - rank[b.group] || Date.parse(b.at) - Date.parse(a.at));
}

function issueTask(s: IssueSessionView, ask: boolean): Task {
  return {
    key: `s${s.id}`,
    group: ask ? 'ask' : s.active || s.pending ? 'run' : 'done',
    project: s.projectPath,
    kind: `GitHub 이슈 #${s.issueNumber}`,
    title: s.issueTitle || '(제목 없음)',
    badge: badgeOf(s.state),
    failed: s.state === 'FAILED',
    progress: '',
    at: s.updatedAt,
    open: { kind: 'session', id: s.id },
    sessionId: s.id,
  };
}

function planTask(p: PlanRow, asks: (id: number, state: string) => boolean): Task {
  const cur = p.currentSession;
  const sessionAsks = cur !== null && asks(cur.id, cur.state);
  const counted = p.total === 0 ? '' : p.state === 'REVIEW' ? `이슈 ${p.total}개` : `이슈 ${Math.min(p.finished + 1, p.total)}/${p.total}`;
  const base = {
    key: `p${p.id}`,
    project: p.project,
    kind: '계획',
    title: p.title,
    failed: p.state === 'FAILED',
    progress: p.state === 'DONE' || p.state === 'CLOSED' ? `이슈 ${p.finished}/${p.total}` : counted,
    at: p.updatedAt,
    sessionId: cur?.id ?? null,
  };
  // 계획이 진행 중이고 사용자가 볼 것이 이슈에 있으면 그 이슈를, 아니면(승인, 일시정지, PR 병합 대기) 계획을 연다
  if (cur !== null && (sessionAsks || (p.state === 'RUNNING' && p.note === null))) {
    return { ...base, group: sessionAsks ? 'ask' : 'run', badge: badgeOf(cur.state), open: { kind: 'session', id: cur.id } };
  }
  const badge = p.state === 'RUNNING' && p.note !== null ? (['wait', '병합 대기'] as const) : PLAN_BADGE[p.state];
  return { ...base, group: planGroup(p), badge, open: { kind: 'plan', id: p.id } };
}

/** 서버의 `shell/status.ts` 의 `planAsk` 와 같은 기준 */
function planGroup(p: PlanRow): TaskGroup {
  switch (p.state) {
    case 'REVIEW':
    case 'FAILED':
      return 'ask';
    case 'PAUSED':
      return p.held ? 'run' : 'ask';
    case 'RUNNING':
      return p.note === null ? 'run' : 'ask';
    case 'DRAFTING':
      return 'run';
    case 'DONE':
    case 'CLOSED':
      return 'done';
  }
}

// ---------------------------------------------------------------- 프로젝트 줄

export interface ProjectChip {
  /** '' 이면 전체 */
  readonly path: string;
  readonly name: string;
  readonly ask: number;
  readonly run: number;
}

export interface ProjectChips {
  /** 지금 적용되는 값('' = 전체). 고른 프로젝트가 목록에 없으면 '' */
  readonly value: string;
  /** 프로젝트가 하나뿐이면 비어 있다 */
  readonly chips: readonly ProjectChip[];
}

/** 대상 프로젝트와 작업에 남아 있는 프로젝트. 확인할 일이 있는 것, 진행 중인 것이 앞에 온다. */
export function projectChips(projects: readonly string[], tasks: readonly Task[], chosen: string): ProjectChips {
  const all = [...new Set([...projects, ...tasks.map((t) => t.project)])];
  if (all.length < 2) {
    return { value: '', chips: [] };
  }
  const count = (path: string, group: TaskGroup): number =>
    tasks.filter((t) => t.group === group && (path === '' || t.project === path)).length;
  const chip = (path: string, name: string): ProjectChip => ({ path, name, ask: count(path, 'ask'), run: count(path, 'run') });
  const names = all.map(repoName);
  const rest = all
    // 이름이 같은 저장소가 있으면 소유자까지 적는다
    .map((p) => chip(p, names.filter((n) => n === repoName(p)).length > 1 ? p : repoName(p)))
    .sort((a, b) => b.ask - a.ask || b.run - a.run);
  return { value: all.includes(chosen) ? chosen : '', chips: [chip('', '전체'), ...rest] };
}
