import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { fetchOrders as api } from '../src/api';
import OrderSearch from '../src/components/OrderSearch.vue';

let calls;
let w;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  const fetchOrders = (keyword, page) => new Promise((resolve, reject) => calls.push({ keyword, page, resolve, reject }));
  w = mount(OrderSearch, { propsData: { fetchOrders } });
});
afterEach(() => {
  w.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rows = (from, count) => Array.from({ length: count }, (_, i) => ({ id: from + i, customer: '김', amount: 1000, status: 'PAID' }));
const at = (name) => w.find(`[data-test=${name}]`);
const shown = () => w.findAll('tbody tr').wrappers.map((r) => Number(r.attributes('data-test').slice(4)));
const ids = (from, count) => rows(from, count).map((o) => o.id);
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);
const type = (text) => at('keyword').setValue(text);
const asked = () => calls.map((c) => [c.keyword, c.page]);

async function finish(i, orders) {
  calls[i].resolve(orders);
  await pass(0);
}
async function breakOff(i, message) {
  calls[i].reject(new Error(message));
  await pass(0);
}
async function find(text, orders) {
  await type(text);
  await pass(300);
  await finish(calls.length - 1, orders);
}

test('입력이 멈춘 뒤 한 번만 찾는다', async () => {
  await type('김');
  await pass(299);
  await type(' 김하 ');
  await pass(299);
  expect(asked()).toEqual([]);
  await pass(1);
  expect(asked()).toEqual([['김하', 1]]);
});

test('Enter 는 바로 찾고 또 부르지 않는다', async () => {
  await type('김');
  await at('keyword').trigger('keydown', { key: 'Enter' });
  await at('keyword').trigger('keypress', { key: 'Enter' });
  await at('keyword').trigger('keyup', { key: 'Enter' });
  if (w.find('form').exists()) {
    await w.find('form').trigger('submit'); // 브라우저는 Enter 로 form 을 보낸다
  }
  expect(asked()).toEqual([['김', 1]]);
  await pass(1000);
  expect(asked()).toEqual([['김', 1]]);
});

test('비우면 바로 비우고, 기다리던 것과 늦은 것을 버린다', async () => {
  await find('김', rows(1, 20));
  await type('김하');
  await pass(300);
  await type('  ');
  expect(shown()).toEqual([]);
  expect(at('more').exists()).toBe(false);
  expect(at('loading').exists()).toBe(false);
  await finish(1, rows(1, 20));
  await pass(1000);
  expect(shown()).toEqual([]);
  expect(at('more').exists()).toBe(false);
  expect(calls).toHaveLength(2);
});

test('사라진 뒤에는 부르지 않는다', async () => {
  await type('김');
  w.destroy();
  await pass(1000);
  expect(calls).toHaveLength(0);
});

test('다음 쪽을 뒤에 붙이고, 겹친 주문은 한 번만 보인다', async () => {
  await find('김', rows(1, 20));
  await at('more').trigger('click');
  expect(asked()[1]).toEqual(['김', 2]);
  expect(at('loading').exists()).toBe(true);
  expect(at('more').element.disabled).toBe(true);
  expect(shown()).toEqual(ids(1, 20));
  await finish(1, rows(20, 20)); // 20번이 겹친다. 받은 것은 20건이라 다음 쪽이 있다
  expect(shown()).toEqual(ids(1, 39));
  expect(at('more').element.disabled).toBe(false);
  await at('more').trigger('click');
  expect(asked()[2]).toEqual(['김', 3]);
  await finish(2, rows(40, 3));
  expect(shown()).toEqual(ids(1, 42));
  expect(at('more').exists()).toBe(false);
  expect(at('loading').exists()).toBe(false);
});

test('적게 받으면 더 보기가 없다', async () => {
  expect(at('more').exists()).toBe(false);
  await find('김', rows(1, 19));
  expect(at('more').exists()).toBe(false);
});

test('다음 쪽을 못 받으면 목록을 두고 같은 쪽을 다시 부른다', async () => {
  await find('김', rows(1, 20));
  await at('more').trigger('click');
  await breakOff(1, '끊김');
  expect(shown()).toEqual(ids(1, 20));
  expect(at('error').text()).toBe('끊김');
  expect(at('loading').exists()).toBe(false);
  await at('more').trigger('click');
  expect(at('error').exists()).toBe(false);
  expect(asked()[2]).toEqual(['김', 2]);
  await finish(2, rows(21, 1));
  expect(shown()).toEqual(ids(1, 21));
});

test('글자를 바꿨어도 찾기 전이면 보이는 목록의 다음 쪽을 부른다', async () => {
  await find('김', rows(1, 20));
  await type('박');
  await at('more').trigger('click');
  expect(asked()[1]).toEqual(['김', 2]);
  await finish(1, rows(21, 20));
  expect(shown()).toEqual(ids(1, 40));
  await pass(300);
  expect(asked()[2]).toEqual(['박', 1]);
  await finish(2, rows(100, 20));
  expect(shown()).toEqual(ids(100, 20));
  await at('more').trigger('click');
  expect(asked()[3]).toEqual(['박', 2]);
});

test('새로 찾으면 앞에서 부른 다음 쪽은 버린다', async () => {
  await find('김', rows(1, 20));
  await at('more').trigger('click');
  await type('박');
  await pass(300);
  expect(at('more').exists()).toBe(false);
  expect(shown()).toEqual(ids(1, 20));
  await finish(1, rows(21, 20));
  expect(shown()).toEqual(ids(1, 20));
  expect(at('loading').exists()).toBe(true);
  expect(at('more').exists()).toBe(false);
  await finish(2, rows(100, 20));
  expect(shown()).toEqual(ids(100, 20));
  expect(at('loading').exists()).toBe(false);
});

test('늦은 실패는 보이지 않고, 찾기에 실패하면 앞 목록을 지운다', async () => {
  await find('김', rows(1, 20));
  await at('more').trigger('click');
  await type('박');
  await pass(300);
  await breakOff(1, '늦음');
  expect(at('error').exists()).toBe(false);
  expect(at('loading').exists()).toBe(true);
  await breakOff(2, '끊김');
  expect(at('error').text()).toBe('끊김');
  expect(shown()).toEqual([]);
  expect(at('more').exists()).toBe(false);
  await type('');
  expect(at('error').exists()).toBe(false);
});

test('서버에는 쪽을 함께 보낸다', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => [] });
  vi.stubGlobal('fetch', fetch);
  await api('김 하나', 2);
  const url = new URL(fetch.mock.calls[0][0], 'http://localhost');
  expect(url.pathname).toBe('/orders');
  expect(Object.fromEntries(url.searchParams)).toEqual({ customer: '김 하나', page: '2' });
});
