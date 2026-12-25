<template>
  <section>
    <EmptyState v-if="members.length === 0" text="회원이 없습니다" />
    <ul v-else>
      <li v-for="member in members" :key="member.id" :data-test="`member-${member.id}`">
        {{ member.name }} ({{ member.status === 'BLOCKED' ? '차단' : '정상' }})
        <BaseButton
          v-if="member.status !== 'BLOCKED'"
          label="차단"
          :busy="busyId === member.id"
          :data-test="`block-${member.id}`"
          @click="block(member)"
        />
      </li>
    </ul>
  </section>
</template>

<script>
import { blockMember, fetchMembers } from '../api/members';
import BaseButton from '../components/BaseButton.vue';
import EmptyState from '../components/EmptyState.vue';
import { confirmAction } from '../lib/confirm';
import { notify } from '../lib/notify';

export default {
  name: 'MemberList',
  components: { BaseButton, EmptyState },
  data() {
    return { members: [], busyId: null };
  },
  async created() {
    try {
      this.members = await fetchMembers();
    } catch (e) {
      notify.error(e.message);
    }
  },
  methods: {
    async block(member) {
      if (!(await confirmAction(`${member.name} 회원을 차단할까요?`))) {
        return;
      }
      this.busyId = member.id;
      try {
        const changed = await blockMember(member.id);
        this.members = this.members.map((m) => (m.id === changed.id ? changed : m));
        notify.success('회원을 차단했습니다');
      } catch (e) {
        notify.error(e.message);
      }
      this.busyId = null;
    },
  },
};
</script>
