<template>
  <table>
    <thead>
      <tr>
        <th>
          <input
            type="checkbox"
            data-test="pick-all"
            :checked="allPicked"
            :disabled="pickable.length === 0"
            @change="pickAll($event.target.checked)"
          />
        </th>
        <th>번호</th>
        <th>고객</th>
        <th>금액</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="order in orders" :key="order.id" :data-test="`row-${order.id}`">
        <td>
          <input
            type="checkbox"
            :data-test="`pick-${order.id}`"
            :checked="picked.includes(order.id)"
            :disabled="order.status === 'CANCELLED'"
            @change="pick(order.id, $event.target.checked)"
          />
        </td>
        <td>{{ order.id }}</td>
        <td>{{ order.customer }}</td>
        <td>{{ won(order.amount) }}</td>
      </tr>
    </tbody>
    <tfoot>
      <tr>
        <td colspan="4">고른 금액 <span data-test="picked-total">{{ won(total) }}</span></td>
      </tr>
    </tfoot>
  </table>
</template>

<script>
import { won } from '../format';

export default {
  name: 'OrderTable',
  props: {
    /** `{ id, customer, amount, status }` 의 목록. */
    orders: { type: Array, required: true },
  },
  data() {
    return { picked: [] };
  },
  computed: {
    pickable() {
      return this.orders.filter((o) => o.status !== 'CANCELLED');
    },
    allPicked() {
      return this.pickable.length > 0 && this.pickable.every((o) => this.picked.includes(o.id));
    },
    total() {
      return this.orders.filter((o) => this.picked.includes(o.id)).reduce((sum, o) => sum + o.amount, 0);
    },
  },
  watch: {
    orders() {
      const left = this.pickable.map((o) => o.id).filter((id) => this.picked.includes(id));
      if (left.length !== this.picked.length) {
        this.update(left);
      }
    },
  },
  methods: {
    won,
    pick(id, on) {
      this.update(this.pickable.map((o) => o.id).filter((x) => (x === id ? on : this.picked.includes(x))));
    },
    pickAll(on) {
      this.update(on ? this.pickable.map((o) => o.id) : []);
    },
    update(ids) {
      this.picked = ids;
      this.$emit('picked', ids);
    },
  },
};
</script>
