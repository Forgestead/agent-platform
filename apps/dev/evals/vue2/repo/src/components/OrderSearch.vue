<template>
  <section>
    <input v-model="keyword" data-test="keyword" placeholder="고객 이름" @input="search" />
    <p v-if="loading" data-test="loading">불러오는 중</p>
    <p v-if="error" data-test="error">{{ error }}</p>
    <OrderTable :orders="orders" />
  </section>
</template>

<script>
import OrderTable from './OrderTable.vue';

export default {
  name: 'OrderSearch',
  components: { OrderTable },
  props: {
    fetchOrders: { type: Function, required: true },
  },
  data() {
    return { keyword: '', orders: [], loading: false, error: '' };
  },
  methods: {
    async search() {
      this.loading = true;
      this.error = '';
      try {
        this.orders = await this.fetchOrders(this.keyword);
      } catch (e) {
        this.error = e.message;
      }
      this.loading = false;
    },
  },
};
</script>
