import { mount } from '@vue/test-utils';
import { beforeEach, expect, test } from 'vitest';

import OrderTable from '../src/components/OrderTable.vue';

const order = (id, amount, status = 'PAID') => Object.freeze({ id, customer: `고객${id}`, amount, status });
const ORDERS = [order(3, 1000), order(1, 20000), order(2, 300, 'CANCELLED')];

let w;
const at = (name) => w.find(`[data-test=${name}]`);
const total = () => at('picked-total').text();
const last = () => w.emitted('picked')?.at(-1)[0];
beforeEach(() => {
  w = mount(OrderTable, { propsData: { orders: ORDERS } });
});

test('고르면 합계와 이벤트가 바뀐다', async () => {
  expect(total()).toContain('0원');
  expect(total()).not.toContain('00원');
  await at('pick-1').setChecked(true);
  expect(total()).toContain('20,000원');
  expect(last()).toEqual([1]);
  await at('pick-3').setChecked(true);
  expect(total()).toContain('21,000원');
  expect(last()).toEqual([3, 1]); // 고른 순서가 아니라 목록의 순서
  await at('pick-1').setChecked(false);
  expect(total()).toContain('1,000원');
  expect(last()).toEqual([3]);
});

test('취소된 주문은 고르지 못한다', async () => {
  expect(at('pick-2').element.disabled).toBe(true);
  expect(at('pick-1').element.disabled).toBe(false);
});

test('전체 선택은 고를 수 있는 것만 고르고 푼다', async () => {
  expect(at('pick-all').element.checked).toBe(false);
  await at('pick-all').setChecked(true);
  expect(last()).toEqual([3, 1]);
  expect(at('pick-3').element.checked).toBe(true);
  expect(at('pick-2').element.checked).toBe(false);
  expect(at('pick-all').element.checked).toBe(true);
  await at('pick-3').setChecked(false);
  expect(at('pick-all').element.checked).toBe(false);
  await at('pick-3').setChecked(true);
  expect(at('pick-all').element.checked).toBe(true);
  await at('pick-all').setChecked(false);
  expect(last()).toEqual([]);
  expect(total()).not.toMatch(/[1-9]/);
});

test('고를 수 있는 것이 없으면 전체 선택을 누를 수 없다', async () => {
  await w.setProps({ orders: [order(2, 300, 'CANCELLED')] });
  expect(at('pick-all').element.disabled).toBe(true);
  expect(at('pick-all').element.checked).toBe(false);
  await w.setProps({ orders: [] });
  expect(at('pick-all').element.disabled).toBe(true);
  expect(at('pick-all').element.checked).toBe(false);
});

test('목록이 바뀌면 사라졌거나 취소된 것만 빠진다', async () => {
  await at('pick-all').setChecked(true);
  await w.setProps({ orders: [order(4, 50), order(1, 20000)] });
  expect(at('pick-1').element.checked).toBe(true);
  expect(at('pick-4').element.checked).toBe(false);
  expect(total()).toContain('20,000원');
  expect(last()).toEqual([1]);
  await w.setProps({ orders: [order(4, 50), order(1, 20000, 'CANCELLED')] });
  expect(at('pick-1').element.checked).toBe(false);
  expect(last()).toEqual([]);
  // 다시 나타나도 저절로 골라지지 않는다
  await w.setProps({ orders: [order(1, 20000)] });
  expect(at('pick-1').element.checked).toBe(false);
});

test('행의 내용은 그대로 보인다', () => {
  expect(at('row-1').text()).toContain('고객1');
  expect(at('row-1').text()).toContain('20,000원');
});
