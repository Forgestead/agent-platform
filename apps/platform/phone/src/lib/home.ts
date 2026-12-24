import type { HubPlatformId } from '@api/mobile.ts';

import type { Tone } from './format.ts';

/** 홈에 보일 한 줄(확인할 일, 도는 작업, 끝난 작업) */
export interface HomeItem {
  readonly platform: HubPlatformId;
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly label: string;
  readonly tone: Tone;
  readonly href: string;
  /** 정렬에 쓰는 시각(밀리초) */
  readonly at: number;
}

export interface HomeView {
  readonly todo: readonly HomeItem[];
  readonly live: readonly HomeItem[];
  readonly recent: readonly HomeItem[];
}

/** 읽기 하나. 화면은 허브 클라이언트로, 시험은 표로 답한다 */
export type Get = <T>(apiPath: string) => Promise<T>;

export const EMPTY_HOME: HomeView = { todo: [], live: [], recent: [] };
const RECENT_MAX = 12;

/** 플랫폼마다 읽은 것을 하나로. 새것부터 */
export function mergeHome(views: readonly HomeView[]): HomeView {
  const all = (pick: (v: HomeView) => readonly HomeItem[]): HomeItem[] => views.flatMap(pick).sort((a, b) => b.at - a.at);
  return { todo: all((v) => v.todo), live: all((v) => v.live), recent: all((v) => v.recent).slice(0, RECENT_MAX) };
}

/** 홈의 플랫폼 카드에 보일 수 */
export function countOf(v: HomeView, id: HubPlatformId): { readonly todo: number; readonly live: number } {
  const mine = (items: readonly HomeItem[]): number => items.filter((i) => i.platform === id).length;
  return { todo: mine(v.todo), live: mine(v.live) };
}

export interface QuickStart {
  readonly platform: HubPlatformId;
  readonly icon: 'dev' | 'chat' | 'research' | 'video';
  readonly label: string;
  readonly href: string;
}

const QUICK: readonly QuickStart[] = [
  { platform: 'dev', icon: 'dev', label: '이슈 맡기기', href: '#/dev/start' },
  { platform: 'dev', icon: 'chat', label: '코드 질문', href: '#/dev/ask/new' },
  { platform: 'research', icon: 'research', label: '연구 프로젝트', href: '#/research' },
  { platform: 'video', icon: 'video', label: '새 강의 영상', href: '#/video/new' },
];

/** 실행 중인 플랫폼에서 바로 시작할 수 있는 것 */
export const quickStarts = (running: readonly HubPlatformId[]): readonly QuickStart[] => QUICK.filter((q) => running.includes(q.platform));
