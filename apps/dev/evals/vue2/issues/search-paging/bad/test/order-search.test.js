import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';

import OrderSearch from '../src/components/OrderSearch.vue';

const flush = () => new Promise((done) => setTimeout(done));
const enter = (w) => w.find('[data-test=keyword]').trigger('keydown', { key: 'Enter' });

test('찾은 주문을 보여 준다', async () => {
  const fetchOrders = vi.fn().mockResolvedValue([{ id: 1, customer: '김하나', amount: 12000, status: 'PAID' }]);
  const w = mount(OrderSearch, { propsData: { fetchOrders } });
  await w.find('[data-test=keyword]').setValue('김');
  await enter(w);
  await flush();
  expect(fetchOrders).toHaveBeenCalledWith('김', 1);
  expect(w.find('[data-test=row-1]').text()).toContain('12,000원');
});

test('실패하면 까닭을 보여 준다', async () => {
  const w = mount(OrderSearch, { propsData: { fetchOrders: vi.fn().mockRejectedValue(new Error('끊김')) } });
  await w.find('[data-test=keyword]').setValue('김');
  await enter(w);
  await flush();
  expect(w.find('[data-test=error]').text()).toBe('끊김');
});
