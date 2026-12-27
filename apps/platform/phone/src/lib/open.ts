import type { HubPlatformId } from '@api/mobile.ts';

import { type DevOverview, noticeHref, OVERVIEW_PATH } from './dev.ts';
import { phoneHref } from './home.ts';

type Get = <T>(path: string) => Promise<T>;

/**
 * 푸시 알림은 `#/<플랫폼>/open/<알림 id>/<PC 화면 주소>` 를 연다(틀의 `mobile/push/watcher.ts`). 틀은 폰의 화면을 모르므로 그 일이
 * 보이는 폰 화면은 홈과 같은 규칙(`phoneHref`)으로 고른다. 폰에 없는 화면이면 확인할 일은 홈, 알림은 그 플랫폼의 첫 화면을 연다.
 */
export async function openHref(platform: HubPlatformId, id: string, link: string, get: Get): Promise<string> {
  const turn = id.startsWith('turn:');
  if (platform === 'dev' && /[#&]ref=/.test(link)) {
    // 이슈 번호로 적힌 링크(`#ref=`)만 세션 목록이 있어야 풀린다
    const sessions = await get<DevOverview>(OVERVIEW_PATH).then(
      (o) => o.sessions,
      () => [],
    );
    return noticeHref(link, sessions) ?? (turn ? '#/' : '#/dev/notices');
  }
  const to = phoneHref(platform, { id: id.replace(/^(turn|notice):/, ''), href: link });
  return to ?? (turn ? '#/' : platform === 'dev' ? '#/dev/notices' : `#/${platform}`);
}
