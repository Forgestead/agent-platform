<template>
  <section>
    <ul>
      <li v-for="notice in notices" :key="notice.id" :data-test="`notice-${notice.id}`">
        {{ notice.title }}
        <button type="button" :data-test="`pin-${notice.id}`" @click="pin(notice)">맨 위로</button>
        <BaseButton label="삭제" :busy="busyId === notice.id" :data-test="`delete-${notice.id}`" @click="remove(notice)" />
      </li>
    </ul>
  </section>
</template>

<script>
import { deleteNotice } from '../api/notices';
import BaseButton from '../components/BaseButton.vue';
import { confirmAction } from '../lib/confirm';
import { notify } from '../lib/notify';

export default {
  name: 'NoticeList',
  components: { BaseButton },
  data() {
    return { notices: [], busyId: null };
  },
  async created() {
    const res = await fetch('/api/notices');
    this.notices = await res.json();
  },
  methods: {
    async remove(notice) {
      if (!(await confirmAction(`「${notice.title}」 공지를 삭제할까요?`))) {
        return;
      }
      this.busyId = notice.id;
      try {
        await deleteNotice(notice.id);
        this.notices = this.notices.filter((n) => n.id !== notice.id);
        notify.success('공지를 삭제했습니다');
      } catch (e) {
        notify.error(e.message);
      }
      this.busyId = null;
    },
    async pin(notice) {
      if (!window.confirm('맨 위로 올릴까요?')) {
        return;
      }
      const res = await fetch(`/api/notices/${notice.id}/pin`, { method: 'POST' });
      if (res.ok) {
        this.notices = [notice, ...this.notices.filter((n) => n !== notice)];
      } else {
        alert('실패했습니다');
      }
    },
  },
};
</script>
