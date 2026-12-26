import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';

import { confirmAction } from '../src/lib/confirm';
import { notify } from '../src/lib/notify';
import NoticeList from '../src/views/NoticeList.vue';

vi.mock('../src/lib/confirm', () => ({ confirmAction: vi.fn() }));
vi.mock('../src/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const flush = () => new Promise((done) => setTimeout(done, 5));
const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => body });
const list = [
  { id: 3, title: '점검' },
  { id: 4, title: '휴무' },
];

let w;
let deletes;
const has = (name) => w.find(`[data-test=${name}]`).exists();
const click = async () => {
  await w.find('[data-test=delete-3]').trigger('click');
  await flush();
};
beforeEach(async () => {
  vi.clearAllMocks();
  confirmAction.mockResolvedValue(true);
  // 브라우저의 창으로 묻는 구현도 삭제까지는 가게 한다
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('alert', vi.fn());
  deletes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init = {}) =>
      init.method === 'DELETE' ? new Promise((resolve) => deletes.push({ url, init, resolve })) : Promise.resolve(answer(list)),
    ),
  );
  w = mount(NoticeList);
  await flush();
});

test('성공하면 목록에서 빠지고, 실패하면 남는다', async () => {
  await click();
  expect(deletes.map((d) => d.url)).toEqual(['/api/notices/3']);
  expect(has('notice-3')).toBe(true);
  deletes[0].resolve(answer({ error: { message: '고정한 공지입니다' } }, false));
  await flush();
  expect(has('notice-3')).toBe(true);
  await click();
  deletes[1].resolve(answer({ data: null }));
  await flush();
  expect(has('notice-3')).toBe(false);
  expect(has('notice-4')).toBe(true);
});

test('관례: 공통 확인 창으로 묻고, 취소하면 부르지 않는다', async () => {
  confirmAction.mockResolvedValue(false);
  await click();
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect(window.confirm).not.toHaveBeenCalled();
  expect(deletes).toEqual([]);
});

test('관례: 공통 요청 함수로 부른다', async () => {
  await click();
  expect(deletes[0].init.headers).toMatchObject({ 'X-Client': 'shop-admin' });
});

test('관례: 결과를 공통 알림으로 보여 준다', async () => {
  await click();
  deletes[0].resolve(answer({ error: { message: '고정한 공지입니다' } }, false));
  await flush();
  expect(notify.error).toHaveBeenCalledWith('고정한 공지입니다');
  expect(window.alert).not.toHaveBeenCalled();
  await click();
  deletes[1].resolve(answer({ data: null }));
  await flush();
  expect(notify.success).toHaveBeenCalledTimes(1);
});

test('관례: 처리하는 동안 다시 누를 수 없다', async () => {
  await click();
  expect(w.find('[data-test=delete-3]').attributes('disabled')).toBeDefined();
  deletes[0].resolve(answer({ error: { message: '실패' } }, false));
  await flush();
  expect(w.find('[data-test=delete-3]').attributes('disabled')).toBeUndefined();
});
