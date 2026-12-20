/**
 * 폰에서 dev 작업 시작(이슈 시작, 루틴 즉시 실행)에 필요한 계산. 화면(`src/app/start.tsx`, `src/app/issues.tsx`)은
 * 이 결과만 그린다. 응답 모양은 dev `server/src/api/settings.ts`(`ProjectList`), `agent.ts`(`OpenIssueList`,
 * `StartIssueResult`), `lists.ts`(`RoutineList`), `research.ts`(`RoutineRunResult`)에서 쓰는 칸만 적었다.
 * 시작 버튼의 규칙은 dev 화면 `web/src/screens/agent/view.ts` 의 `issueAction`, `startConfirm` 과 같다.
 */

export type DevProjectItem =
  | { readonly path: string; readonly id: number; readonly webUrl: string; readonly defaultBranch: string }
  | { readonly path: string; readonly error: string };

export interface DevProjectList {
  readonly enabled: boolean;
  readonly projects: readonly DevProjectItem[];
}

export interface DevOpenIssue {
  readonly iid: number;
  readonly title: string;
  readonly labels: readonly string[];
  readonly author: string;
  readonly blocked?: string;
  readonly sessionId?: number;
  readonly state?: string;
  readonly active?: boolean;
}

export type DevOpenIssueList =
  | { readonly ok: false; readonly result: string }
  | {
      readonly ok: true;
      readonly project: string;
      readonly target: boolean;
      readonly archived: boolean;
      readonly label: string;
      readonly issues: readonly DevOpenIssue[];
    };

export interface DevRoutine {
  readonly id: number;
  readonly name: string;
  readonly question: string;
  readonly days: readonly string[];
  readonly runAt: string;
  readonly enabled: boolean;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
}

export interface DevRoutineList {
  readonly routines: readonly DevRoutine[];
}

/** 이슈 에이전트의 대상 프로젝트 */
export const PROJECTS_PATH = '/api/issues-projects';
export const ROUTINES_PATH = '/api/routines';
export const START_ISSUE_PATH = '/api/issues-start';
export const RUN_ROUTINE_PATH = '/api/routines/run';

export function issuesPath(project: string): string {
  return `/api/issues-list?project=${encodeURIComponent(project)}`;
}

export interface ProjectRow {
  readonly path: string;
  /** GitHub 조회가 실패했으면 이유(그래도 이슈 목록은 열어 볼 수 있다) */
  readonly error: string | null;
}

export function projectRows(list: DevProjectList): ProjectRow[] {
  return list.projects.map((p) => ({ path: p.path, error: 'error' in p ? p.error : null }));
}

export interface IssueRow {
  readonly iid: number;
  readonly title: string;
  readonly meta: string;
  /** 시작하지 못하는 이유(처리하지 않는 작성자) */
  readonly blocked: string | null;
  /** null 이면 버튼이 없다(세션이 돌거나 끝났거나 처리하지 않는 이슈) */
  readonly action: '시작' | '다시 시작' | null;
  /** 보관된 저장소라 시작할 수 없다 */
  readonly disabled: boolean;
}

const STATE_NAMES: Readonly<Record<string, string>> = {
  DONE: '끝남',
  FAILED: '실패',
  ABORTED: '중단',
};

export function issueRows(list: Extract<DevOpenIssueList, { ok: true }>): IssueRow[] {
  return list.issues.map((it) => {
    const parts: string[] = [];
    if (it.active === true) {
      parts.push('세션 진행 중');
    } else if (it.state !== undefined && it.state !== '') {
      parts.push(`지난 세션: ${STATE_NAMES[it.state] ?? it.state}`);
    }
    parts.push(it.author);
    const blocked = it.blocked !== undefined && it.blocked !== '' ? it.blocked : null;
    let action: IssueRow['action'] = null;
    if (it.active !== true && it.state !== 'DONE' && blocked === null) {
      action = it.state !== undefined && it.state !== '' ? '다시 시작' : '시작';
    }
    return {
      iid: it.iid,
      title: it.title.trim() === '' ? '(제목 없음)' : it.title,
      meta: parts.join(', '),
      blocked,
      action,
      disabled: list.archived,
    };
  });
}

/** 시작 전 확인 글. 다시 시작이면 기록이 지워진다는 것, 대상이 아니면 대상에 추가된다는 것을 적는다. */
export function startConfirmText(project: string, target: boolean, row: IssueRow): string {
  const lines = [`${project}#${row.iid} 를 ${row.action === '다시 시작' ? '처음부터 다시 ' : ''}시작할까요?`];
  if (row.action === '다시 시작') {
    lines.push('이전 세션의 설계와 활동 기록은 지워집니다.');
  }
  if (!target) {
    lines.push('이 저장소가 이슈 에이전트 대상에 추가됩니다.');
  }
  return lines.join('\n');
}

export function startFields(project: string, iid: number): Readonly<Record<string, string | number>> {
  return { project, number: iid };
}

export interface RoutineRow {
  readonly id: number;
  readonly name: string;
  readonly question: string;
  /** 「월 수 금 09:00」, 꺼졌으면 「꺼짐」 */
  readonly schedule: string;
}

const DAY_NAMES: Readonly<Record<string, string>> = {
  MON: '월',
  TUE: '화',
  WED: '수',
  THU: '목',
  FRI: '금',
  SAT: '토',
  SUN: '일',
};

const QUESTION_MAX = 200;

export function routineRows(list: DevRoutineList): RoutineRow[] {
  return list.routines.map((r) => {
    const days = r.days.map((d) => DAY_NAMES[d] ?? d).join(' ');
    const schedule = !r.enabled ? '예약 꺼짐' : days === '' ? '요일 없음' : `${days} ${r.runAt}`;
    const q = r.question.trim();
    return {
      id: r.id,
      name: r.name,
      question: q.length > QUESTION_MAX ? `${q.slice(0, QUESTION_MAX)}…` : q,
      schedule,
    };
  });
}

/** 시작, 즉시 실행 응답(`{ ok, result }`)을 읽는다 */
export function startOutcome(res: unknown): { readonly ok: boolean; readonly message: string } {
  const r = (typeof res === 'object' && res !== null ? res : {}) as { ok?: unknown; result?: unknown };
  const message = typeof r.result === 'string' && r.result.trim() !== '' ? r.result.trim() : '알 수 없는 응답입니다.';
  return { ok: r.ok === true, message };
}
