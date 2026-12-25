import Vue from 'vue';

import { fetchOrders } from './api';
import OrderSearch from './components/OrderSearch.vue';

new Vue({ render: (h) => h(OrderSearch, { props: { fetchOrders } }) }).$mount('#app');
