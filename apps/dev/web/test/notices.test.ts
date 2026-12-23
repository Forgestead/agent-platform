import type { NotificationItem } from '@api/common.ts';
import { expect, test } from 'bun:test';

import { noticeOf, pageName } from '../src/lib/notices.ts';

test('서버의 알림: 종류를 출처 이름으로, 링크와 본문은 그대로', () => {
  const n: NotificationItem = { id: 1, kind: 'maintain', level: 'err', title: '서버', body: '본문', link: '#maintain', at: 20 };
  expect(noticeOf(n)).toEqual({ t: 20, m: '서버', b: '본문', k: 'err', link: '#maintain', src: '플랫폼 관리' });
});

test('토스트의 출처: 3.3.0 전에 남긴 플랫폼 화면의 것도 「설정 화면」으로 보인다', () => {
  expect(['research', 'platform', 'settings', 'nope'].map(pageName)).toEqual(['리서치 화면', '설정 화면', '설정 화면', 'nope 화면']);
});
