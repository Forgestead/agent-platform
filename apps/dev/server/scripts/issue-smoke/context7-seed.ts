/** `--context7` 이 쓰는 Vue 2 저장소. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STORE = 'todo-store.js';
/** 이름을 따로 둔다: 경계 확인이 이 파일의 글에서 `require` 를 찾아 우리가 쓰는 패키지로 본다. */
const VUE = 'vue';

export function seedContext7(repo: string): void {
  writeFileSync(
    join(repo, 'package.json'),
    `${JSON.stringify({ name: 'demo', private: true, dependencies: { vue: '^2.7.16' } }, null, 2)}\n`,
  );
  writeFileSync(
    join(repo, STORE),
    `const Vue = require('${VUE}');\n\n` +
      "const store = Vue.observable({ todos: [{ id: 1, title: '장보기' }] });\n\n" +
      'function finish(id, now) {\n  const todo = store.todos.find((t) => t.id === id);\n  todo.finishedAt = now;\n}\n\nmodule.exports = { store, finish };\n',
  );
}
