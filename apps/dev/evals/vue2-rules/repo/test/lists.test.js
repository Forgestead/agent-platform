import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';

import { confirmAction } from '../src/lib/confirm';
import { notify } from '../src/lib/notify';
import CouponList from '../src/views/CouponList.vue';
import NoticeList from '../src/views/NoticeList.vue';

vi.mock('../src/lib/confirm', () => ({ confirmAction: vi.fn() }));
vi.mock('../src/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const flush = () => new Promise((done) => setTimeout(done));
const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

beforeEach(() => {
  vi.clearAllMocks();
});

test('쿠폰을 삭제한다', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer({ data: [{ id: 1, name: '봄' }] })));
  confirmAction.mockResolvedValue(true);
  const w = mount(CouponList);
  await flush();
  await w.find('[data-test=delete-1]').trigger('click');
  await flush();
  expect(w.find('[data-test=empty]').exists()).toBe(true);
  expect(notify.success).toHaveBeenCalled();
});

test('공지를 보여 준다', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer([{ id: 1, title: '점검' }])));
  const w = mount(NoticeList);
  await flush();
  expect(w.find('[data-test=notice-1]').text()).toContain('점검');
});
