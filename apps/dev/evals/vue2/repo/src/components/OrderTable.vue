<template>
  <table>
    <thead>
      <tr>
        <th>번호</th>
        <th>고객</th>
        <th>금액</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="order in orders" :key="order.id" :data-test="`row-${order.id}`">
        <td>{{ order.id }}</td>
        <td>{{ order.customer }}</td>
        <td>{{ won(order.amount) }}</td>
      </tr>
    </tbody>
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
  methods: { won },
};
</script>
