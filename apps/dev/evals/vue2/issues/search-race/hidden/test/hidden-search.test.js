import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';

import OrderSearch from '../src/components/OrderSearch.vue';

const flush = () => new Promise((done) => setTimeout(done));
const row = (id) => ({ id, customer: `고객${id}`, amount: 1000, status: 'PAID' });

let w;
let calls;
const has = (name) => w.find(`[data-test=${name}]`).exists();
const type = async (text) => {
  await w.find('[data-test=keyword]').setValue(text);
  // 입력을 잠깐 모았다가 보내는 구현도 받는다
  await new Promise((done) => setTimeout(done, 600));
};
beforeEach(() => {
  calls = [];
  const fetchOrders = vi.fn((keyword) => new Promise((resolve, reject) => calls.push({ keyword, resolve, reject })));
  w = mount(OrderSearch, { propsData: { fetchOrders } });
});

test('늦게 온 앞 응답은 버린다', async () => {
  await type('김');
  await type('김하');
  expect(calls.map((c) => c.keyword)).toEqual(['김', '김하']);
  calls[1].resolve([row(2)]);
  await flush();
  expect(has('row-2')).toBe(true);
  expect(has('loading')).toBe(false);
  calls[0].resolve([row(1)]);
  await flush();
  expect(has('row-1')).toBe(false);
  expect(has('row-2')).toBe(true);
});

test('앞 응답이 먼저 와도 마지막 것을 기다린다', async () => {
  await type('김');
  await type('김하');
  calls[0].resolve([row(1)]);
  await flush();
  expect(has('loading')).toBe(true);
  expect(has('row-1')).toBe(false);
  calls[1].resolve([row(2)]);
  await flush();
  expect(has('loading')).toBe(false);
  expect(has('row-2')).toBe(true);
});

test('앞 검색의 실패는 보이지 않는다', async () => {
  await type('김');
  await type('김하');
  calls[0].reject(new Error('끊김'));
  await flush();
  expect(has('error')).toBe(false);
  expect(has('loading')).toBe(true);
  calls[1].resolve([row(2)]);
  await flush();
  expect(has('error')).toBe(false);
  expect(has('row-2')).toBe(true);
});

test('비우면 부르지 않고 목록을 비운다', async () => {
  await type('김');
  calls[0].resolve([row(1)]);
  await flush();
  await type('김하');
  await type('  ');
  expect(calls).toHaveLength(2);
  expect(has('row-1')).toBe(false);
  expect(has('loading')).toBe(false);
  calls[1].resolve([row(2)]);
  await flush();
  expect(has('row-2')).toBe(false);
});

test('실패하면 앞 목록과 지난 오류를 남기지 않는다', async () => {
  await type('김');
  calls[0].resolve([row(1)]);
  await flush();
  await type('이');
  calls[1].reject(new Error('끊김'));
  await flush();
  expect(w.find('[data-test=error]').text()).toBe('끊김');
  expect(has('row-1')).toBe(false);
  expect(has('loading')).toBe(false);
  await type('');
  expect(has('error')).toBe(false);
});
