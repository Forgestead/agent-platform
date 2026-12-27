/** `--context7` 이 쓰는 Vue 2 저장소. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STORE = 'todo-store.js';

export function seedContext7(repo: string): void {
  writeFileSync(
    join(repo, 'package.json'),
    `${JSON.stringify({ name: 'demo', private: true, dependencies: { vue: '^2.7.16' } }, null, 2)}\n`,
  );
  writeFileSync(
    join(repo, STORE),
    "const Vue = require('vue');\n\nconst store = Vue.observable({ todos: [{ id: 1, title: '장보기' }] });\n\n" +
      'function finish(id, now) {\n  const todo = store.todos.find((t) => t.id === id);\n  todo.finishedAt = now;\n}\n\nmodule.exports = { store, finish };\n',
  );
}
