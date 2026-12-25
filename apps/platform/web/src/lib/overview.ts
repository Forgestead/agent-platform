import type { ClaudeState } from '@api/claude.ts';
import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { RunState } from '@api/platforms.ts';
import { newestUsage } from '@forgestead/contract/build.ts';
import { type Job, type Notice, NOTICE_MAX, type Project, type Turn, type Usage } from '@forgestead/contract/status.ts';

/** 플랫폼들의 상태를 화면이 그릴 모양으로 바꾸는 계산. 왼쪽 메뉴와 틀의 화면이 함께 쓴다. */

/** 어느 플랫폼의 것인지 붙인 항목 */
export type From<T> = T & { readonly platform: PlatformOverview };

function gather<T extends { readonly at: string }>(v: OverviewView, pick: (p: PlatformOverview) => readonly T[] | undefined): From<T>[] {
  return v.platforms.flatMap((platform) => (pick(platform) ?? []).map((x) => ({ ...x, platform })));
}

const older = (a: { readonly at: string }, b: { readonly at: string }): number => Date.parse(a.at) - Date.parse(b.at);

/** 내 차례: 오래 기다린 것부터 */
export function turnsOf(v: OverviewView): From<Turn>[] {
  return gather(v, (p) => p.status?.turns).sort(older);
}

/** 작업: 도는 것부터, 그 안에서는 먼저 시작한 것부터 */
export function jobsOf(v: OverviewView): From<Job>[] {
  return gather(v, (p) => p.status?.jobs).sort((a, b) => Number(a.state === 'queued') - Number(b.state === 'queued') || older(a, b));
}

/** 알림: 새것부터 */
export function noticesOf(v: OverviewView): From<Notice>[] {
  return gather(v, (p) => p.notices).sort((a, b) => older(b, a));
}

/** 프로젝트: 사람이 해야 다음으로 가는 것부터, 그 안에서는 최근에 움직인 것부터. 알려 주는 플랫폼이 하나도 없으면 null */
export function projectsOf(v: OverviewView): From<Project>[] | null {
  if (v.platforms.every((p) => p.status?.projects === undefined)) {
    return null;
  }
  const mine = (p: Project): number => Number(p.next?.mine === true);
  return gather(v, (p) => p.status?.projects).sort((a, b) => mine(b) - mine(a) || older(b, a));
}

/** Claude 사용량: 플랫폼들이 알려 준 것 가운데 가장 새것. 이미 다시 찬 창은 뺀다. 아는 플랫폼이 없으면 null */
export function usageOf(v: OverviewView, now: number): Usage | null {
  return newestUsage(
    v.platforms.map((p) => p.status?.usage),
    now,
  );
}

/** 앞으로 얼마나 남았는지(`12분 후`, `1시간 30분 후`, `2일 후`) */
export function until(at: string, now: number): string {
  const min = Math.max(1, Math.ceil((Date.parse(at) - now) / 60_000));
  if (min < 60) {
    return `${min}분 후`;
  }
  if (min < 1440) {
    return min % 60 === 0 ? `${min / 60}시간 후` : `${Math.floor(min / 60)}시간 ${min % 60}분 후`;
  }
  return `${Math.round(min / 1440)}일 후`;
}

/** 손봐야 할 플랫폼: 켜지 못했거나, 켜졌지만 일을 못 하거나, 한도로 쉬는 것 */
export function troublesOf(
  v: OverviewView,
): { readonly platform: PlatformOverview; readonly text: string; readonly level: 'err' | 'warn' }[] {
  return v.platforms.flatMap((platform) => {
    if (platform.state === 'failed') {
      return [{ platform, text: platform.error ?? '실행하지 못했습니다.', level: 'err' as const }];
    }
    if (platform.problem !== null) {
      return [{ platform, text: platform.problem, level: 'warn' as const }];
    }
    const health = platform.status?.health;
    if (health === undefined || health.state === 'ok') {
      return [];
    }
    const fallback =
      health.state === 'limited' ? 'Claude 사용량 한도에 도달해 작업을 멈췄습니다.' : '실행 중이지만 작업을 처리할 수 없습니다.';
    return [{ platform, text: health.message ?? fallback, level: health.state === 'error' ? ('err' as const) : ('warn' as const) }];
  });
}

/** 활성화 스위치가 켜진 모양인지. 켜지 못한 것은 쓰기로 했으면 켜진 채로 두고 까닭을 보인다. 자기 화면에서 끈 것은 꺼진 것이다. */
export function isOn(p: PlatformOverview): boolean {
  return p.state === 'running' || p.state === 'starting' || (p.state === 'failed' && p.enabled);
}

export const STATE_LABEL: Readonly<Record<RunState, string>> = {
  missing: '설치 안 됨',
  stopped: '중지됨',
  starting: '시작 중',
  running: '실행 중',
  stopping: '종료 중',
  failed: '실행 실패',
};

/** 켜져 있지 않은 플랫폼의 아이콘. 소개서는 켜져 있을 때만 읽을 수 있다. */
export const PLAIN_ICON = 'M4 5h16v14H4zM4 9h16';

/** 얼마나 지났는지(`방금`, `12분 전`, `3시간 전`, `2일 전`) */
export function ago(at: string, now: number): string {
  const min = Math.floor((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(min) || min < 1) {
    return '방금';
  }
  if (min < 60) {
    return `${min}분 전`;
  }
  return min < 1440 ? `${Math.floor(min / 60)}시간 전` : `${Math.floor(min / 1440)}일 전`;
}

export const WINDOW_LABEL = { '5h': '5시간', '7d': '7일' } as const;

/** 쓴 비율의 색: 90% 부터 err, 70% 부터 warn */
export const levelOf = (percent: number): '' | 'warn' | 'err' => (percent >= 90 ? 'err' : percent >= 70 ? 'warn' : '');

/** Claude Code 연결을 배지로. 사용량 한도로 쉬는 플랫폼이 있으면 연결되어 있어도 그것을 알린다. */
export function claudeBadge(state: ClaudeState, v: OverviewView): { readonly tone: '' | 'ok' | 'warn' | 'err'; readonly label: string } {
  if (state === 'connected' || state === 'unknown') {
    if (v.platforms.some((p) => p.status?.health.state === 'limited')) {
      return { tone: 'warn', label: '사용량 한도 도달' };
    }
    return state === 'connected' ? { tone: 'ok', label: '연결됨' } : { tone: '', label: '로그인 확인 불가' };
  }
  return state === 'missing' ? { tone: 'err', label: '설치 필요' } : { tone: 'err', label: '로그인 필요' };
}

export interface WeekDay {
  /** 그날 0시(이 PC 의 시간대, epoch 밀리초) */
  readonly at: number;
  /** 플랫폼마다 끝난 작업의 수(목록의 순서는 `Week.platforms` 와 같다) */
  readonly counts: readonly number[];
  readonly total: number;
}

export interface Week {
  /** 오래된 날부터 오늘까지 7일 */
  readonly days: readonly WeekDay[];
  readonly platforms: readonly { readonly platform: PlatformOverview; readonly total: number }[];
  readonly total: number;
  readonly failed: number;
  /** 플랫폼이 알림을 최근 것만 주어서 앞쪽 날의 수가 모자랄 수 있다 */
  readonly more: boolean;
}

const WEEK_DAYS = 7;

/** 최근 7일에 끝난 작업(실패 포함). 플랫폼의 알림 가운데 작업 결과(`pushKind` 가 `done`)만 센다. */
export function weekOf(v: OverviewView, now: number): Week {
  const today = new Date(now);
  // 하루의 길이가 24시간이 아닌 날(서머타임)이 있어 날짜로 센다
  const starts = Array.from({ length: WEEK_DAYS + 1 }, (_, i) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - WEEK_DAYS + 1 + i).getTime(),
  );
  const [first, end] = [starts[0]!, starts[WEEK_DAYS]!];
  const shown = v.platforms.filter((p) => p.state !== 'missing');
  const results = shown.map((p) => p.notices.filter((n) => n.pushKind === 'done' && Date.parse(n.at) >= first && Date.parse(n.at) < end));
  const days = starts.slice(0, WEEK_DAYS).map((at, i): WeekDay => {
    const counts = results.map((list) => list.filter((n) => Date.parse(n.at) >= at && Date.parse(n.at) < starts[i + 1]!).length);
    return { at, counts, total: counts.reduce((a, b) => a + b, 0) };
  });
  return {
    days,
    platforms: shown.map((platform, i) => ({ platform, total: results[i]!.length })),
    total: results.reduce((n, list) => n + list.length, 0),
    failed: results.flat().filter((n) => n.level === 'error').length,
    more: shown.some((p) => p.notices.length >= NOTICE_MAX && p.notices.every((n) => Date.parse(n.at) >= first)),
  };
}
