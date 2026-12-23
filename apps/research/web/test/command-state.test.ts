import { expect, test } from 'bun:test';

import { commandLabel, commandsLive, commandState, commandTook } from '../src/screens/experiments/command-state.ts';

const HOUR = 3_600_000;

test('실행이 살아 있는 것은 실험이 RUNNING 이고 실행 작업이 끝나지 않았을 때뿐이다', () => {
  expect(commandsLive('RUNNING', 'RUNNING')).toBe(true);
  expect(commandsLive('RUNNING', 'QUEUED')).toBe(true);
  expect(commandsLive('RUNNING', null)).toBe(true);
  // 실험 상태가 아직 RUNNING 이어도 실행 작업이 끝났으면 더는 결과가 오지 않는다
  expect(commandsLive('RUNNING', 'ABORTED')).toBe(false);
  expect(commandsLive('RUNNING', 'FAILED')).toBe(false);
  expect(commandsLive('ABORTED', null)).toBe(false);
  expect(commandsLive('FAILED', 'DONE')).toBe(false);
});

test('결과 없는 명령은 실행이 살아 있을 때만 도는 중, 끝났으면 중단됨이나 결과 없음이고 시계가 멈춘다', () => {
  const open = { ok: null, durationMs: null, startedAt: 0 };
  expect(commandState(open, true)).toBe('run');
  expect(commandTook(open, 'run', 90_000)).toBe('1분 30초째');

  expect(commandState(open, commandsLive('ABORTED', 'ABORTED'))).toBe('lost');
  expect(commandLabel('lost', 'ABORTED')).toBe('중단됨');
  expect(commandLabel('lost', 'FAILED')).toBe('결과 없음');
  // 71시간 뒤에도 「71시간 35분째」로 늘지 않는다
  expect(commandTook(open, 'lost', 71 * HOUR)).toBe('끝난 시각 모름');
});

test('결과가 온 명령은 실행 상태와 상관없이 성공, 실패와 걸린 시간', () => {
  expect(commandState({ ok: true }, false)).toBe('ok');
  expect(commandState({ ok: false }, true)).toBe('fail');
  expect(commandLabel('fail', 'RUNNING')).toBe('실패');
  expect(commandTook({ durationMs: 2_000, startedAt: 0 }, 'ok', 99 * HOUR)).toBe('2초');
});
