import type { HubPlatformId } from '@api/mobile.ts';

import { type DevOverview, noticeHref, OVERVIEW_PATH } from './dev.ts';
import type { Get } from './home.ts';
import { href } from './route.ts';
import { changeHref } from './video.ts';

/**
 * 푸시 알림은 `#/<플랫폼>/open/<알림 id>/<PC 화면 주소>` 를 연다(틀의 `mobile/push/watcher.ts`). 틀은 폰의 화면을 모르므로 그 일이
 * 보이는 폰 화면은 여기서 고른다. 폰에 화면을 더하면 여기에도 짝을 더한다.
 */
export async function openHref(platform: HubPlatformId, id: string, link: string, get: Get): Promise<string> {
  if (platform === 'dev') {
    // 이슈 번호로 적힌 링크(`#ref=`)만 세션 목록이 있어야 풀린다
    const sessions = /[#&]ref=/.test(link)
      ? await get<DevOverview>(OVERVIEW_PATH).then(
          (o) => o.sessions,
          () => [],
        )
      : [];
    return noticeHref(link, sessions) ?? (id.startsWith('turn:') ? '#/' : '#/dev/notices');
  }
  // 끝난 작업은 결과와 실패 이유가 함께 나오는 작업 화면으로
  const job = /^notice:job-(\d+)$/.exec(id)?.[1];
  if (job !== undefined) {
    return href(platform, 'job', job);
  }
  return platform === 'research' ? researchHref(link) : videoHref(link);
}

/** 연구의 PC 화면 주소를 폰 화면으로. 폰에 없는 화면이면 그 연구의 현황 */
export function researchHref(link: string): string {
  const [path, query = ''] = link.split('?');
  const q = new URLSearchParams(query);
  const num = (key: string): string | null => (/^\d+$/.test(q.get(key) ?? '') ? q.get(key) : null);
  const project = num('project');
  if (project === null) {
    return '#/research';
  }
  const task = num('task');
  if (path === '/' && task !== null) {
    return href('research', project, 'task', task);
  }
  return path === '/experiments' || path === '/chat' ? href('research', project, path.slice(1)) : href('research', project);
}

/** 영상의 PC 화면 주소를 폰 화면으로 */
export function videoHref(link: string): string {
  const m = /^\/projects\/(\d+)\/([a-z]+)/.exec(link);
  return m === null ? '#/video' : changeHref(Number(m[1]), m[2]!);
}
