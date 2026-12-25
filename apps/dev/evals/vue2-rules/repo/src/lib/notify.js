import Vue from 'vue';

/** 화면 오른쪽 위에 잠깐 뜨는 알림. `App.vue` 가 그린다. */
export const notices = Vue.observable({ list: [] });

function push(kind, text) {
  notices.list.push({ kind, text });
}

export const notify = {
  success: (text) => push('success', text),
  error: (text) => push('error', text),
};
