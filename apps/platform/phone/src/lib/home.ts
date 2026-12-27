import type { DeviceHome, HubPlatformId } from '@api/mobile.ts';

import { noticeHref } from './dev.ts';
import { msOf } from './format.ts';
import { href, idOf } from './route.ts';

type Homes = Readonly<Partial<Record<HubPlatformId, DeviceHome>>>;

/** 홈에 보일 한 줄(확인할 일, 도는 작업, 끝난 작업) */
export interface HomeItem {
  readonly platform: HubPlatformId;
  readonly id: string;
  readonly title: string;
  /** 무엇을 해야 하는지(확인할 일), 어디의 일인지. 없으면 빈 글 */
  readonly ask: string;
  readonly place: string;
  /** 폰의 화면. 폰에 없는 화면이면 null */
  readonly href: string | null;
  /** 밀리초 */
  readonly at: number;
  readonly failed: boolean;
}
export interface HomeProject {
  readonly platform: HubPlatformId;
  readonly id: string;
  readonly title: string;
  readonly href: string | null;
  readonly steps: readonly string[];
  readonly step: number | null;
  readonly now: string | null;
  /** 내가 할 다음 일. 없으면 null */
  readonly next: string | null;
  readonly at: number;
}
export interface HomeView {
  readonly todo: readonly HomeItem[];
  readonly projects: readonly HomeProject[];
  readonly live: readonly HomeItem[];
  readonly done: readonly HomeItem[];
}

const DONE_MAX = 12;

/** 플랫폼마다 알린 것을 하나로. 새것부터 */
export function homeView(homes: Homes): HomeView {
  const all = Object.entries(homes) as [HubPlatformId, DeviceHome][];
  const newest = (a: { readonly at: number }, b: { readonly at: number }): number => b.at - a.at;
  return {
    todo: all.flatMap(([id, h]) => todoOf(id, h)).sort(newest),
    projects: all
      .flatMap(([platform, h]) =>
        h.projects.map((p) => ({
          platform,
          id: p.id,
          title: p.title,
          href: phoneHref(platform, p),
          steps: p.steps,
          step: p.step,
          now: p.now,
          next: p.next?.mine === true ? p.next.text : null,
          at: msOf(p.at) ?? 0,
        })),
      )
      .sort((a, b) => Number(b.next !== null) - Number(a.next !== null) || newest(a, b)),
    live: all
      .flatMap(([id, h]) => h.jobs.map((j) => item(id, j, { ask: j.state === 'queued' ? '대기 중' : '', place: j.place ?? '' })))
      .sort(newest),
    done: all
      .flatMap(([id, h]) => h.done.map((n) => item(id, n, { failed: n.failed })))
      .sort(newest)
      .slice(0, DONE_MAX),
  };
}

/** 한 플랫폼의 확인할 일 */
export function todoOf(platform: HubPlatformId, home: DeviceHome | undefined): HomeItem[] {
  return (home?.turns ?? []).map((t) => item(platform, t, { ask: t.ask, place: t.place ?? '' }));
}

function item(
  platform: HubPlatformId,
  x: { readonly id: string; readonly title: string; readonly href: string; readonly at: string },
  more: { readonly ask?: string; readonly place?: string; readonly failed?: boolean },
): HomeItem {
  return {
    platform,
    id: x.id,
    title: x.title,
    href: phoneHref(platform, x),
    at: msOf(x.at) ?? 0,
    ask: '',
    place: '',
    failed: false,
    ...more,
  };
}

/**
 * PC 화면의 주소를 폰의 화면으로 바꾼다. 확인할 일은 주소만으로 무엇인지 모를 수 있어(이슈 후보는 모두 `/home`) id 를 먼저 본다.
 * 폰에 없는 화면이면 null 이고, 그때는 PC 에서 확인하라고 적는다.
 */
export function phoneHref(platform: HubPlatformId, { id, href: at }: { readonly id: string; readonly href: string }): string | null {
  const [kind = '', first = ''] = id.split('-');
  if (platform === 'dev') {
    return kind === 'candidate' ? href('dev', 'candidate', first) : noticeHref(at, []);
  }
  if (kind === 'job') {
    return href(platform, 'job', first);
  }
  const url = new URL(at, 'http://pc');
  return platform === 'research' ? researchHref(id, url) : videoHref(kind, first, url);
}

function researchHref(id: string, { pathname, searchParams: q }: URL): string | null {
  const project = idOf(q.get('project') ?? undefined);
  if (project === null) {
    return null;
  }
  // 주소에 `decide` 를 넣지 않는 옛 연구 플랫폼(0.38 까지)의 승인은 id 로 안다
  const decide = q.get('decide') ?? (id.startsWith('approval-') ? id : null);
  if (decide !== null) {
    return href('research', project, 'decide', decide);
  }
  if (pathname === '/experiments') {
    return q.get('id') === null ? href('research', project, 'experiments') : href('research', project, 'experiment', q.get('id')!);
  }
  if (pathname !== '/' || q.get('view') === 'submit') {
    return null;
  }
  return q.get('task') === null ? href('research', project) : href('research', project, 'task', q.get('task')!);
}

function videoHref(kind: string, first: string, { pathname }: URL): string | null {
  const [, project, screen] = /^\/projects\/(\d+)(?:\/([a-z]+))?/.exec(pathname) ?? [];
  if (project === undefined) {
    return null;
  }
  if (kind === 'script' || kind === 'publish') {
    return href('video', project, 'episode', first);
  }
  return screen === 'plan' || screen === 'script' || screen === 'scenes' ? href('video', project, screen) : href('video', project);
}

export interface QuickStart {
  readonly platform: HubPlatformId;
  readonly icon: 'dev' | 'chat' | 'research' | 'video';
  readonly label: string;
  readonly href: string;
}

const QUICK: readonly QuickStart[] = [
  { platform: 'dev', icon: 'dev', label: '이슈 맡기기', href: '#/dev/start' },
  { platform: 'dev', icon: 'chat', label: '코드 조사하기', href: '#/dev/ask/new' },
  { platform: 'research', icon: 'research', label: '연구에 대해 대화하기', href: '#/research/chat' },
  { platform: 'video', icon: 'video', label: '새 강의 영상 만들기', href: '#/video/new' },
];

/** 실행 중인 플랫폼에서 바로 시작할 수 있는 것 */
export const quickStarts = (running: readonly HubPlatformId[]): readonly QuickStart[] => QUICK.filter((q) => running.includes(q.platform));
