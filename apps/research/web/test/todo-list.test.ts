import { expect, test } from 'bun:test';

import { TODO_LIMIT, visibleTodos } from '../src/screens/overview/todo-list.ts';

const todos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

test('열린 할 일이 많으면 앞의 몇 개만 보이고 나머지 수를 알린다(50개여도 카드가 길어지지 않는다)', () => {
  const { shown, hidden } = visibleTodos(todos(50), false, new Set());
  expect(shown).toHaveLength(TODO_LIMIT);
  expect(hidden).toBe(50 - TODO_LIMIT);
  expect(visibleTodos(todos(50), true, new Set())).toEqual({ shown: todos(50), hidden: 0 });
  expect(visibleTodos(todos(TODO_LIMIT), false, new Set()).hidden).toBe(0);
});

test('방금 적은 할 일은 순서가 뒤라도 접히지 않는다', () => {
  const { shown, hidden } = visibleTodos(todos(20), false, new Set([20]));
  expect(shown.map((t) => t.id)).toEqual([...todos(TODO_LIMIT).map((t) => t.id), 20]);
  expect(hidden).toBe(20 - TODO_LIMIT - 1);
});
