<template>
  <section>
    <EmptyState v-if="coupons.length === 0" text="쿠폰이 없습니다" />
    <ul v-else>
      <li v-for="coupon in coupons" :key="coupon.id" :data-test="`coupon-${coupon.id}`">
        {{ coupon.name }}
        <BaseButton label="삭제" :busy="busyId === coupon.id" :data-test="`delete-${coupon.id}`" @click="remove(coupon)" />
      </li>
    </ul>
  </section>
</template>

<script>
import { deleteCoupon, fetchCoupons } from '../api/coupons';
import BaseButton from '../components/BaseButton.vue';
import EmptyState from '../components/EmptyState.vue';
import { confirmAction } from '../lib/confirm';
import { notify } from '../lib/notify';

export default {
  name: 'CouponList',
  components: { BaseButton, EmptyState },
  data() {
    return { coupons: [], busyId: null };
  },
  async created() {
    try {
      this.coupons = await fetchCoupons();
    } catch (e) {
      notify.error(e.message);
    }
  },
  methods: {
    async remove(coupon) {
      if (!(await confirmAction(`「${coupon.name}」 쿠폰을 삭제할까요?`))) {
        return;
      }
      this.busyId = coupon.id;
      try {
        await deleteCoupon(coupon.id);
        this.coupons = this.coupons.filter((c) => c.id !== coupon.id);
        notify.success('쿠폰을 삭제했습니다');
      } catch (e) {
        notify.error(e.message);
      }
      this.busyId = null;
    },
  },
};
</script>
