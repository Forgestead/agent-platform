import { expect, test } from 'bun:test';

import { youtubeAlert } from '../src/lib/youtube.ts';

test('톱니바퀴의 표시는 쓰던 연결이 끊겼을 때만 뜬다', () => {
  const base = { configured: true, connected: false, lost: false, channelId: null, channelTitle: null };
  expect(youtubeAlert(null)).toBeNull();
  expect(youtubeAlert(base)).toBeNull();
  expect(youtubeAlert({ ...base, connected: true })).toBeNull();
  expect(youtubeAlert({ ...base, lost: true })).toContain('끊겼습니다');
});
