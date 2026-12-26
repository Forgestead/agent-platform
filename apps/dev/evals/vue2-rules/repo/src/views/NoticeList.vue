<template>
  <section>
    <ul>
      <li v-for="notice in notices" :key="notice.id" :data-test="`notice-${notice.id}`">
        {{ notice.title }}
        <button type="button" :data-test="`pin-${notice.id}`" @click="pin(notice)">맨 위로</button>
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
