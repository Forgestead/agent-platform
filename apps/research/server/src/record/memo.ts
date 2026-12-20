import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { MEMO_MAX } from '../api/research.ts';

/** 내 메모를 다듬는다: 앞뒤 빈칸을 떼고 비면 null(지우기). {@link MEMO_MAX}자를 넘으면 거부한다. */
export function cleanMemo(given: string): string | null {
  const memo = given.replace(/\r\n/g, '\n').trim();
  if ([...memo].length > MEMO_MAX) {
    throw new InputError(`메모는 ${MEMO_MAX}자까지입니다.`);
  }
  return memo === '' ? null : memo;
}
