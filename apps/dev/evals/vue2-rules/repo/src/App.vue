<template>
  <main>
    <nav>
      <button v-for="(label, name) in tabs" :key="name" type="button" @click="tab = name">{{ label }}</button>
    </nav>
    <component :is="tab" />
    <div v-if="dialog.answer" role="dialog">
      <p>{{ dialog.message }}</p>
      <button type="button" @click="dialog.answer(true)">확인</button>
      <button type="button" @click="dialog.answer(false)">취소</button>
    </div>
    <p v-for="(notice, i) in notices.list" :key="i" :class="notice.kind">{{ notice.text }}</p>
  </main>
</template>

<script>
import { dialog } from './lib/confirm';
import { notices } from './lib/notify';
import CouponList from './views/CouponList.vue';
import MemberList from './views/MemberList.vue';
import NoticeList from './views/NoticeList.vue';

export default {
  name: 'AdminApp',
  components: { CouponList, MemberList, NoticeList },
  data() {
    return { tab: 'CouponList', tabs: { CouponList: '쿠폰', MemberList: '회원', NoticeList: '공지' }, dialog, notices };
  },
};
</script>
