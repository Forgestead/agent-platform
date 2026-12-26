<template>
  <button type="button" :disabled="busy" @click="$emit('click')">{{ busy ? '처리 중' : label }}</button>
</template>

<script>
export default {
  name: 'BaseButton',
  props: {
    label: { type: String, required: true },
    /** 요청이 끝날 때까지 다시 누르지 못하게 한다. */
    busy: { type: Boolean, default: false },
  },
};
</script>
