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
  created() {
    this.turn = 0; // 화면에 쓰지 않는다
  },
  data() {
    return { keyword: '', orders: [], loading: false, error: '' };
  },
  methods: {
    async search() {
      this.error = '';
      if (this.keyword.trim() === '') {
        this.orders = [];
        this.loading = false;
        return;
      }
      const turn = ++this.turn;
      this.loading = true;
      let orders = [];
      let error = '';
      try {
        orders = await this.fetchOrders(this.keyword);
      } catch (e) {
        error = e.message;
      }
      if (turn !== this.turn) {
        return; // 그사이 다시 검색했다
      }
      this.orders = orders;
      this.error = error;
      this.loading = false;
    },
  },
};
</script>
