import { createNotices } from '@forgestead/ui/topbar/notices.ts';

/** 알림함(상단바의 종). 서버의 알림은 `/api/shell/status` 의 것이고, 화면의 토스트는 실패와 주의만 남긴다(`ui/toast.tsx`). */
export const notices = createNotices('ra-notices');
