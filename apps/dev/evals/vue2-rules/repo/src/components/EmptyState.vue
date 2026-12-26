<template>
  <p data-test="empty">{{ text }}</p>
</template>

<script>
export default {
  name: 'EmptyState',
  props: { text: { type: String, required: true } },
};
</script>
