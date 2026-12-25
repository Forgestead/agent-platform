<template>
  <section>
    <input v-model="keyword" data-test="keyword" placeholder="고객 이름" @input="wait" @keydown.enter="search" />
    <p v-if="loading" data-test="loading">불러오는 중</p>
    <p v-if="error" data-test="error">{{ error }}</p>
    <OrderTable :orders="orders" />
    <button v-if="hasMore" type="button" data-test="more" :disabled="loading" @click="more">더 보기</button>
  </section>
</template>

<script>
import OrderTable from './OrderTable.vue';

const WAIT_MS = 300;
const PAGE_SIZE = 20;

export default {
  name: 'OrderSearch',
  components: { OrderTable },
  props: {
    fetchOrders: { type: Function, required: true },
  },
  data() {
    return { keyword: '', orders: [], loading: false, error: '', hasMore: false };
  },
  created() {
    // 화면에 쓰지 않는 값
    this.timer = undefined;
    this.turn = 0;
    this.shown = { keyword: '', page: 0 };
  },
  beforeDestroy() {
    clearTimeout(this.timer);
  },
  methods: {
    wait() {
      clearTimeout(this.timer);
      if (this.keyword.trim() === '') {
        this.search();
      } else {
        this.timer = setTimeout(this.search, WAIT_MS);
      }
    },
    async search() {
      clearTimeout(this.timer);
      const keyword = this.keyword.trim();
      this.hasMore = false;
      if (keyword === '') {
        this.turn++;
        this.orders = [];
        this.error = '';
        this.loading = false;
        return;
      }
      const got = await this.load(keyword, 1);
      if (got !== null) {
        this.orders = got;
      }
    },
    async more() {
      const got = await this.load(this.keyword.trim(), this.shown.page + 1);
      if (got !== null && !this.error) {
        const seen = new Set(this.orders.map((o) => o.id));
        this.orders = [...this.orders, ...got.filter((o) => !seen.has(o.id))];
      }
    },
    /** 한 쪽을 부른다. 그사이 다른 일을 했으면 null, 실패하면 오류를 남기고 빈 목록. */
    async load(keyword, page) {
      const turn = ++this.turn;
      this.loading = true;
      this.error = '';
      let got = [];
      let error = '';
      try {
        got = await this.fetchOrders(keyword, page);
      } catch (e) {
        error = e.message;
      }
      if (turn !== this.turn) {
        return null;
      }
      this.loading = false;
      this.error = error;
      if (!error) {
        this.shown = { keyword, page };
        this.hasMore = got.length === PAGE_SIZE;
      }
      return got;
    },
  },
};
</script>
