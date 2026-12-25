import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import { buildStatus, latest, nextTurn, usageOf } from '@forgestead/contract/build.ts';
import type { Job, Notice, Project, PushKind, Status, Turn } from '@forgestead/contract/status.ts';

import type { IssueSessionView } from '../api/agent.ts';
import type { ResearchThreadRow, WorkspaceRow, WorkspaceThreadRow } from '../api/lists.ts';
import type { MaintainOverview } from '../api/maintain.ts';
import type { PlanView } from '../api/plan.ts';
import type { LimitInfo, PlanUsage } from '../api/usage.ts';
import type { CandidateView } from '../api/watch.ts';
import type { Notice as InboxNotice } from '../notify/notifications.ts';
import { STARTED_TITLE } from '../ops/alerts.ts';

/** 상태를 만드는 재료. 화면이 읽는 것과 같은 모양이다. */
export interface StatusInput {
  readonly limit: LimitInfo;
  /** 끝나지 않은 이슈 세션 */
  readonly sessions: readonly IssueSessionView[];
  /** 지금 작업 중인 이슈 세션 */
  readonly busyIds: readonly number[];
  readonly asks: readonly ResearchThreadRow[];
  /** 끝나지 않은 계획 */
  readonly plans: readonly PlanView[];
  /** 고르기를 기다리는 이슈 후보, 새것부터 */
  readonly candidates: readonly CandidateView[];
  readonly workspaces: readonly WorkspaceRow[];
  /** 최근 작업 공간 대화(제목과 시각을 얻는다) */
  readonly talks: readonly WorkspaceThreadRow[];
  readonly maintain: MaintainOverview;
  readonly inbox: readonly InboxNotice[];
  /** 구독 사용률. 아직 모르면 null */
  readonly plan: PlanUsage | null;
  /** 통합 화면의 배분이 새 자동 작업을 막는 이유 */
  readonly hold: PaceHold | null;
}

const ASKS: Readonly<Record<string, string>> = { DESIGN_WAIT: '설계 확인', REVIEW_WAIT: '변경 확인', MERGE_WAIT: '병합 확인' };

export function shellStatus(d: StatusInput, now: Date = new Date()): Status {
  const turns: Turn[] = [];
  const jobs: Job[] = [];
  for (const s of d.sessions.filter((x) => x.active || x.pending)) {
    const place = `${s.projectPath}#${s.issueNumber}`;
    const item = { id: `issue-${s.id}`, title: s.issueTitle ?? place, href: `/agent#s=${s.id}`, at: s.updatedAt, place };
    if (s.waiting && !d.busyIds.includes(s.id)) {
      turns.push({ ...item, id: `${item.id}-${s.state}`, ask: ASKS[s.state] ?? '확인' });
    } else {
      jobs.push({ ...item, state: s.pending ? 'queued' : 'running' });
    }
  }
  for (const p of d.plans) {
    const item = { id: `plan-${p.id}`, title: p.title, href: `/plan#p=${p.id}`, at: p.updatedAt, place: p.project };
    const ask = planAsk(p);
    if (ask !== null) {
      turns.push({ ...item, id: `${item.id}-${p.state}`, ask });
    } else if (p.state === 'DRAFTING') {
      jobs.push({ ...item, state: 'running' });
    }
  }
  // 배포와 CI 의 실패만 확인할 일로 낸다. 의존성 업데이트는 급하지 않아 현황에서만 보인다
  const failed = Map.groupBy(
    d.candidates.filter((c) => c.kind !== 'dependency'),
    (c) => c.project,
  );
  for (const [place, list] of failed) {
    const c = list[0]!;
    const title = list.length > 1 ? `${c.title} 외 ${list.length - 1}건` : c.title;
    turns.push({ id: `candidate-${c.id}`, title, href: '/home', at: c.at, ask: '이슈 후보 확인', place });
  }
  // 계획 초안은 위에서 계획으로 냈다
  for (const t of d.asks.filter((x) => x.kind !== 'plan' && (x.state === 'NEW' || x.state === 'RUNNING'))) {
    jobs.push({
      id: `ask-${t.id}`,
      title: t.question,
      href: `/research#r=${t.id}`,
      at: t.updatedAt,
      state: t.state === 'NEW' ? 'queued' : 'running',
      place: '조사',
    });
  }
  for (const w of d.workspaces.filter((x) => x.runningThread !== null)) {
    const talk = d.talks.find((t) => t.id === w.runningThread);
    const item = {
      id: `workspace-${w.id}-${w.runningThread}`,
      title: talk?.title ?? w.name,
      href: `/workspace#w=${w.id}&t=${w.runningThread}`,
      at: talk?.updatedAt ?? now.toISOString(),
      place: w.name,
    };
    if (w.waiting > 0) {
      turns.push({ ...item, ask: '실행 확인' });
    } else {
      jobs.push({ ...item, state: 'running' });
    }
  }
  if (d.maintain.enabled && d.maintain.runningThread !== null) {
    const id = d.maintain.runningThread;
    const row = d.maintain.threads.find((t) => t.id === id);
    const at = row?.updatedAt ?? now.toISOString();
    jobs.push({ id: `maintain-${id}`, title: row?.title ?? '플랫폼 관리', href: '/home', at, state: 'running', place: '플랫폼 관리' });
  }
  return buildStatus({
    hold: d.hold,
    health: {
      state: d.limit.active ? 'limited' : 'ok',
      message: d.limit.active ? (d.limit.message ?? '사용량 한도로 쉬는 중입니다.') : null,
    },
    turns,
    jobs,
    projects: [...plans(d, turns), ...repositories(d, turns), ...workspaces(d, turns, now)],
    notices: d.inbox.filter((n) => n.title !== STARTED_TITLE).map(notice),
    ...(d.plan === null ? {} : { usage: usageOf(d.plan) }),
  });
}

/** 계획이 사용자를 기다리는 일. 없으면 null */
function planAsk(p: PlanView): string | null {
  switch (p.state) {
    case 'REVIEW':
      return '계획 승인';
    case 'FAILED':
      return '계획 확인';
    case 'PAUSED':
      return p.held ? null : '계획 확인';
    case 'RUNNING':
      return p.note === null ? null : 'PR 병합';
    default:
      return null;
  }
}

const PLAN_STEPS = ['조사', '승인', '개발', '완료'] as const;

/** 끝나지 않은 계획. 다음 할 일에는 지금 이슈의 확인도 낸다 */
function plans(d: StatusInput, turns: readonly Turn[]): Project[] {
  return d.plans.map((p) => {
    const running = p.issues.find((i) => i.state === 'RUNNING')?.session?.id;
    const progress = `이슈 ${Math.min(p.finished + 1, p.total)}/${p.total} · ${p.current ?? ''}`;
    const now =
      p.state === 'DRAFTING'
        ? '이슈로 나누는 중'
        : p.state === 'REVIEW'
          ? `이슈 ${p.total}개로 나눴습니다`
          : p.state === 'FAILED'
            ? p.note
            : p.state === 'PAUSED'
              ? `일시정지 · ${progress}`
              : p.waiting !== null
                ? `다음 이슈 대기 · ${progress}`
                : progress;
    return {
      id: `plan-${p.id}`,
      title: p.title,
      href: `/plan#p=${p.id}`,
      at: p.updatedAt,
      steps: PLAN_STEPS,
      step: p.state === 'REVIEW' ? 1 : p.state === 'RUNNING' || p.state === 'PAUSED' ? 2 : 0,
      now,
      next: nextTurn(
        turns.filter((t) => t.id.startsWith(`plan-${p.id}-`) || (running !== undefined && t.id.startsWith(`issue-${running}-`))),
      ),
      auto: null,
    };
  });
}

const STEPS = ['분석', '개발', '검증', 'PR', '병합'] as const;
const STEP_OF: Readonly<Record<string, (typeof STEPS)[number]>> = {
  FIXING: '개발',
  VERIFYING: '검증',
  REVIEW_WAIT: '검증',
  PUSHING: 'PR',
  CI_WAIT: 'PR',
  PR_REVIEWING: 'PR',
  PR_FIXING: 'PR',
  MERGE_WAIT: '병합',
  MERGING: '병합',
};

/** 계획에 들지 않은, 끝나지 않은 이슈가 있는 저장소. 단계는 대표 이슈의 것이다: 사람을 기다리는 것, 도는 것, 대기 중인 것 순서로 고른다. */
function repositories(d: StatusInput, turns: readonly Turn[]): Project[] {
  const planned = new Set(d.plans.flatMap((p) => p.issues.map((i) => i.session?.id)));
  const open = Map.groupBy(
    d.sessions.filter((s) => (s.active || s.pending) && !planned.has(s.id)),
    (s) => s.projectPath,
  );
  return [...open].map(([path, sessions]) => {
    const rank = (s: IssueSessionView): number => (s.waiting && !d.busyIds.includes(s.id) ? 0 : s.pending ? 2 : 1);
    const lead = [...sessions].sort((a, b) => rank(a) - rank(b) || Date.parse(a.updatedAt) - Date.parse(b.updatedAt))[0]!;
    const name = `#${lead.issueNumber} ${lead.issueTitle ?? ''}`.trim();
    return {
      id: `repo-${path}`,
      title: path,
      href: `/agent#s=${lead.id}`,
      at: latest(new Date(lead.updatedAt), ...sessions.map((s) => new Date(s.updatedAt))),
      steps: STEPS,
      step: STEPS.indexOf(STEP_OF[lead.state] ?? '분석'),
      now: sessions.length > 1 ? `${name} 외 ${sessions.length - 1}건` : name,
      next: nextTurn(turns.filter((t) => t.id.startsWith('issue-') && t.place?.startsWith(`${path}#`))),
      auto: null,
    };
  });
}

/** 작업 공간은 끝이 없어 단계가 없다. 이만큼 쓰지 않은 것은 홈에 내지 않는다. */
const QUIET_MS = 14 * 24 * 60 * 60_000;

function workspaces(d: StatusInput, turns: readonly Turn[], now: Date): Project[] {
  return d.workspaces.flatMap((w) => {
    // `talks` 는 새것부터다
    const talk = d.talks.find((t) => (w.runningThread === null ? t.workspaceId === w.id : t.id === w.runningThread));
    if (talk === undefined || (w.runningThread === null && now.getTime() - Date.parse(talk.updatedAt) > QUIET_MS)) {
      return [];
    }
    return [
      {
        id: `workspace-${w.id}`,
        title: w.name,
        href: `/workspace#w=${w.id}&t=${talk.id}`,
        at: talk.updatedAt,
        steps: [],
        step: null,
        now: w.runningThread === null ? `최근 대화: ${talk.title}` : talk.title,
        next: nextTurn(turns.filter((t) => t.id.startsWith(`workspace-${w.id}-`))),
        auto: null,
      },
    ];
  });
}

const LEVELS: Readonly<Record<string, Notice['level']>> = { ok: 'ok', warn: 'warn', err: 'error' };

function notice(n: InboxNotice): Notice {
  return {
    id: String(n.id),
    title: n.title,
    // `#maintain`(플랫폼 관리 창)처럼 화면 주소가 아닌 링크는 첫 화면으로
    href: n.link !== null && /^\/(?!\/)[\x21-\x7e]*$/.test(n.link) ? n.link : '/home',
    at: n.createdAt.toISOString(),
    level: LEVELS[n.level] ?? 'info',
    ...(phonePush(n) ?? { push: null }),
  };
}

interface PhonePush {
  readonly push: string;
  readonly pushKind: PushKind;
}

/**
 * 폰으로 보낼 알림의 갈래와 종류. 사람을 기다리는 것은 `turns` 로 가고, 진행 안내와 사람이 멈춘 것은 보내지 않는다.
 * 이슈 안내문은 종류를 따로 주지 않아 제목의 머리말로 가른다(`notify/notifications.ts` 의 `issueLevel` 과 같은 글).
 */
export function phonePush({ kind, level, title }: Pick<InboxNotice, 'kind' | 'level' | 'title'>): PhonePush | null {
  switch (kind) {
    case 'issue':
      if (title.startsWith('⏰')) {
        return { push: '오래 기다린 확인', pushKind: 'confirm' };
      }
      if (title.startsWith('PR 올림')) {
        return { push: 'PR 올림', pushKind: 'done' };
      }
      if (level === 'ok') {
        return { push: '이슈 완료', pushKind: 'done' };
      }
      if (title.startsWith('실패 ')) {
        return { push: '이슈 실패', pushKind: 'done' };
      }
      if (title.includes('사용량 한도')) {
        return level === 'warn' ? { push: 'Claude 사용량 한도', pushKind: 'note' } : null;
      }
      return level === 'warn' && !title.includes('(사용자 요청)') ? { push: '이슈 안내', pushKind: 'note' } : null;
    case 'plan':
      return level === 'ok' ? { push: '계획 완료', pushKind: 'done' } : null;
    case 'workspace':
      return level === 'ok'
        ? { push: '작업 공간 답', pushKind: 'done' }
        : level === 'err'
          ? { push: '작업 공간 실패', pushKind: 'done' }
          : null;
    case 'research':
      if (level === 'err' && title.startsWith('루틴 ')) {
        return { push: '루틴 접수 실패', pushKind: 'note' };
      }
      return level === 'ok' ? { push: '질의 완료', pushKind: 'done' } : level === 'err' ? { push: '질의 실패', pushKind: 'done' } : null;
    case 'system':
      // 이슈의 실패와 사용량 한도는 이슈 알림으로 이미 간다
      if (title.startsWith('오류: 이슈 에이전트') || title.startsWith('오류: Claude 사용량 한도')) {
        return null;
      }
      return level === 'err'
        ? { push: '플랫폼 오류', pushKind: 'note' }
        : level === 'warn'
          ? { push: '설정 변경', pushKind: 'note' }
          : null;
    default:
      return null;
  }
}
