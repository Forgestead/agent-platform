import type { ChatTurn } from '@api/chat.ts';
import { describe, expect, test } from 'bun:test';

import { startsNewSession, turnState } from '../src/chat/chat-view.ts';

const turn = (sessionId: string | null) => ({ sessionId }) as ChatTurn;

describe('채팅 패널의 계산', () => {
  test('새 대화의 금은 세션이 바뀐 첫 차례에만 긋는다(실패해 세션이 없는 차례는 건너뛴다)', () => {
    const turns = [turn('a'), turn('a'), turn(null), turn('b'), turn('b')];
    expect(turns.map((_, i) => startsNewSession(turns, i))).toEqual([false, false, false, true, false]);
  });

  test('작업 상태를 차례의 모양으로 바꾼다', () => {
    expect((['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED'] as const).map((status) => turnState({ status }))).toEqual([
      'queued',
      'running',
      'done',
      'failed',
      'stopped',
    ]);
  });
});
