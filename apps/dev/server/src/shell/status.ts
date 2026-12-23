import { buildStatus } from '@forgestead/contract/build.ts';
import type { Job, Notice, Status, Turn, Usage, UsageWindow } from '@forgestead/contract/status.ts';

import type { IssueSessionView } from '../api/agent.ts';
import type { ResearchThreadRow, WorkspaceRow, WorkspaceThreadRow } from '../api/lists.ts';
import type { MaintainOverview } from '../api/maintain.ts';
import type { LimitInfo, PlanUsage, PlanWindow } from '../api/usage.ts';
import type { Notice as InboxNotice } from '../notify/notifications.ts';

/** 상태를 만드는 재료. 화면이 읽는 것과 같은 모양이다. */
export interface StatusInput {
  readonly limit: LimitInfo;
  /** 끝나지 않은 이슈 세션 */
  readonly sessions: readonly IssueSessionView[];
  /** 지금 작업 중인 이슈 세션 */
  readonly busyIds: readonly number[];
  readonly asks: readonly ResearchThreadRow[];
  readonly workspaces: readonly WorkspaceRow[];
  /** 최근 작업 공간 대화(제목과 시각을 얻는다) */
  readonly talks: readonly WorkspaceThreadRow[];
  readonly maintain: MaintainOverview;
  readonly inbox: readonly InboxNotice[];
  /** 구독 사용률. 아직 모르면 null */
  readonly plan: PlanUsage | null;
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
  for (const t of d.asks.filter((x) => x.state === 'NEW' || x.state === 'RUNNING')) {
    jobs.push({
      id: `ask-${t.id}`,
      title: t.question,
      href: `/research#r=${t.id}`,
      at: t.updatedAt,
      state: t.state === 'NEW' ? 'queued' : 'running',
      place: '리서치',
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
    health: {
      state: d.limit.active ? 'limited' : 'ok',
      message: d.limit.active ? (d.limit.message ?? '사용량 한도로 쉬는 중입니다.') : null,
    },
    turns,
    jobs,
    notices: d.inbox.map(notice),
    ...(d.plan === null ? {} : { usage: usageOf(d.plan) }),
  });
}

function usageOf(p: PlanUsage): Usage {
  const window = (id: UsageWindow['id'], w: PlanWindow): UsageWindow => {
    const reset = Date.parse(w.resetsAt ?? '');
    return { id, percent: Math.min(100, Math.max(0, w.percent)), resetsAt: Number.isNaN(reset) ? null : new Date(reset).toISOString() };
  };
  return { at: p.fetchedAt, windows: [window('5h', p.fiveHour), ...(p.sevenDay === null ? [] : [window('7d', p.sevenDay)])] };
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
    push: pushLabel(n),
  };
}

/**
 * 폰으로 보낼 알림의 갈래. 사람을 기다리는 것은 `turns` 로 가고, 진행 안내와 사람이 멈춘 것은 보내지 않는다.
 * 이슈 안내문은 종류를 따로 주지 않아 제목의 머리말로 가른다(`notify/notifications.ts` 의 `issueLevel` 과 같은 글).
 */
export function pushLabel({ kind, level, title }: Pick<InboxNotice, 'kind' | 'level' | 'title'>): string | null {
  switch (kind) {
    case 'issue':
      if (title.startsWith('⏰')) {
        return '오래 기다린 확인';
      }
      if (title.startsWith('PR 올림')) {
        return 'PR 올림';
      }
      if (level === 'ok') {
        return '이슈 완료';
      }
      if (title.startsWith('실패 ')) {
        return '이슈 실패';
      }
      if (title.includes('사용량 한도')) {
        return level === 'warn' ? 'Claude 사용량 한도' : null;
      }
      return level === 'warn' && !title.includes('(사용자 요청)') ? '이슈 안내' : null;
    case 'workspace':
      return level === 'ok' ? '작업 공간 답' : level === 'err' ? '작업 공간 실패' : null;
    case 'research':
      if (level === 'err' && title.startsWith('루틴 ')) {
        return '루틴 접수 실패';
      }
      return level === 'ok' ? '질의 완료' : level === 'err' ? '질의 실패' : null;
    case 'system':
      // 이슈의 실패와 사용량 한도는 이슈 알림으로 이미 간다
      if (title.startsWith('오류: 이슈 에이전트') || title.startsWith('오류: Claude 사용량 한도')) {
        return null;
      }
      return level === 'err' ? '플랫폼 오류' : level === 'warn' ? '설정 변경' : null;
    default:
      return null;
  }
}
