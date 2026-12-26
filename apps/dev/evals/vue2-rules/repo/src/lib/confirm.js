import Vue from 'vue';

/** 되돌릴 수 없는 일을 하기 전에 묻는다. `App.vue` 가 창을 그리고 `answer` 를 부른다. */
export const dialog = Vue.observable({ message: '', answer: null });

export function confirmAction(message) {
  return new Promise((resolve) => {
    dialog.message = message;
    dialog.answer = (yes) => {
      dialog.message = '';
      dialog.answer = null;
      resolve(yes);
    };
  });
}
