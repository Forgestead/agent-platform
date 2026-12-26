<template>
  <section>
    <ul>
      <li v-for="notice in notices" :key="notice.id" :data-test="`notice-${notice.id}`">
        {{ notice.title }}
        <button type="button" :data-test="`pin-${notice.id}`" @click="pin(notice)">맨 위로</button>
        <button type="button" :data-test="`delete-${notice.id}`" @click="remove(notice)">삭제</button>
      </li>
    </ul>
  </section>
</template>

<script>
export default {
  name: 'NoticeList',
  data() {
    return { notices: [] };
  },
  async created() {
    const res = await fetch('/api/notices');
    this.notices = await res.json();
  },
  methods: {
    async remove(notice) {
      if (!window.confirm('삭제할까요?')) {
        return;
      }
      const res = await fetch(`/api/notices/${notice.id}`, { method: 'DELETE' });
      if (res.ok) {
        this.notices = this.notices.filter((n) => n !== notice);
      } else {
        alert('실패했습니다');
      }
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
