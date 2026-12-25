import type { NotificationItem } from '@api/common.ts';
import { SCREENS } from '@api/screens.ts';
import { createNotices, type NoticeView } from '@forgestead/ui/topbar/notices.ts';

import { KEYS } from './storage.ts';

/** 알림함(상단바의 종, 부품은 packages/ui 의 `topbar/`). 화면의 토스트와 서버의 알림(`GET /api/notifications`, 1분마다)이 함께 쌓인다. */
export const notices = createNotices(KEYS.notices);

// platform: 3.3.0 전에 남긴 토스트 기록(화면 id 가 settings 로 바뀌었다)
const PAGE_NAMES: Readonly<Record<string, string>> = { platform: '설정', ...Object.fromEntries(SCREENS.map((s) => [s.id, s.label])) };
const KIND_NAMES: Readonly<Record<string, string>> = {
  issue: '이슈',
  plan: '계획',
  watch: '배포와 점검',
  research: '조사',
  system: '시스템',
  maintain: '플랫폼 관리',
  workspace: '작업 공간',
};

/** 토스트의 출처 글 */
export function pageName(page: string): string {
  return `${PAGE_NAMES[page] ?? page} 화면`;
}

/** 서버의 알림을 알림함의 줄로 */
export function noticeOf(n: NotificationItem): NoticeView {
  return { t: n.at, m: n.title, b: n.body, k: n.level, link: n.link, src: KIND_NAMES[n.kind] ?? n.kind };
}
