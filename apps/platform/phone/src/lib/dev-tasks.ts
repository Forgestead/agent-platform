import {
  type Candidate,
  type DevOverview,
  type DevSession,
  planOpen,
  type PlanRow,
  planState,
  planWaits,
  repoName,
  stateName,
  stateTone,
} from './dev.ts';
import type { Tone } from './format.ts';
import { href } from './route.ts';

/** 개발의 「작업」 목록: 계획과 GitHub 이슈, 이슈 후보를 하나로 묶고 프로젝트마다 센다(PC 의 작업 화면과 같은 규칙). */

export type TaskGroup = 'ask' | 'run' | 'done';

export interface Task {
  readonly key: string;
  readonly group: TaskGroup;
  readonly project: string;
  readonly title: string;
  readonly meta: string;
  readonly label: string;
  readonly tone: Tone;
  readonly at: string;
  readonly href: string;
}

type Overview = Pick<DevOverview, 'busyIds' | 'sessions'>;

/** 확인할 일, 진행 중, 끝난 작업 순서. 그 안에서는 새것부터 */
export function tasksOf(ov: Overview, plans: readonly PlanRow[]): readonly Task[] {
  const all = new Set(plans.flatMap((p) => p.sessionIds ?? []));
  // 닫은 계획의 이슈가 아직 진행 중이면 이슈로 따로 보인다
  const hidden = new Set(plans.filter((p) => p.state !== 'CLOSED').flatMap((p) => p.sessionIds ?? []));
  const tasks = [
    ...plans.map((p) => planTask(p, ov)),
    ...ov.sessions.filter((s) => !hidden.has(s.id) && (s.active || s.waiting || !all.has(s.id))).map((s) => issueTask(s, ov)),
  ];
  const rank = { ask: 0, run: 1, done: 2 } as const;
  return tasks.sort((a, b) => rank[a.group] - rank[b.group] || Date.parse(b.at) - Date.parse(a.at));
}

function issueTask(s: DevSession, ov: Overview): Task {
  return {
    key: `s${s.id}`,
    group: s.waiting && !ov.busyIds.includes(s.id) ? 'ask' : s.active || s.waiting ? 'run' : 'done',
    project: s.projectPath,
    title: s.issueTitle ?? '(제목 없음)',
    meta: `이슈 #${s.issueNumber}`,
    label: stateName(s.state),
    tone: stateTone(s.state),
    at: s.updatedAt,
    href: href('dev', 'session', s.id),
  };
}

function planTask(p: PlanRow, ov: Overview): Task {
  const cur = p.currentSession ?? null;
  const ended = !planOpen(p.state);
  const count =
    p.total === 0
      ? ''
      : p.state === 'REVIEW'
        ? `, 이슈 ${p.total}개`
        : `, 이슈 ${ended ? p.finished : Math.min(p.finished + 1, p.total)}/${p.total}`;
  const base = { key: `p${p.id}`, project: p.project, title: p.title, meta: `계획${count}`, at: p.updatedAt };
  // 사용자가 볼 것이 이슈에 있으면 그 이슈를, 아니면(승인, 일시정지, PR 병합 대기) 계획을 연다
  const asks = cur !== null && stateTone(cur.state) === 'wait' && !ov.busyIds.includes(cur.id);
  if (cur !== null && (asks || (p.state === 'RUNNING' && p.note === null))) {
    return {
      ...base,
      group: asks ? 'ask' : 'run',
      label: stateName(cur.state),
      tone: stateTone(cur.state),
      href: href('dev', 'session', cur.id),
    };
  }
  return { ...base, group: ended ? 'done' : planWaits(p) ? 'ask' : 'run', ...planState(p.state), href: href('dev', 'plan', p.id) };
}

export interface ProjectChip {
  /** '' 이면 전체 */
  readonly path: string;
  readonly name: string;
  readonly ask: number;
  readonly run: number;
}

/** 프로젝트 줄. 확인할 일이 있는 것, 진행 중인 것이 앞에 온다. 프로젝트가 하나뿐이면 비어 있다 */
export function chipsOf(
  projects: readonly string[],
  tasks: readonly Pick<Task, 'project' | 'group'>[],
  candidates: readonly Pick<Candidate, 'project'>[],
): readonly ProjectChip[] {
  const all = [...new Set([...projects, ...tasks.map((t) => t.project), ...candidates.map((c) => c.project)])];
  if (all.length < 2) {
    return [];
  }
  const chip = (path: string, name: string): ProjectChip => {
    const mine = <T extends { readonly project: string }>(list: readonly T[]) => list.filter((x) => path === '' || x.project === path);
    return {
      path,
      name,
      ask: mine(tasks).filter((t) => t.group === 'ask').length + mine(candidates).length,
      run: mine(tasks).filter((t) => t.group === 'run').length,
    };
  };
  const names = all.map(repoName);
  const rest = all
    // 이름이 같은 저장소가 있으면 소유자까지 적는다
    .map((p) => chip(p, names.filter((n) => n === repoName(p)).length > 1 ? p : repoName(p)))
    .sort((a, b) => b.ask - a.ask || b.run - a.run);
  return [chip('', '전체'), ...rest];
}

const KEY = 'dev:project';

/** 마지막에 고른 프로젝트. '' 이면 전체 */
export function lastProject(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function keepProject(path: string): void {
  try {
    localStorage.setItem(KEY, path);
  } catch {
    // 다음에 전체를 연다
  }
}
