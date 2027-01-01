import type { ChatTurn } from '@api/chat.ts';
import type { ProjectRoute } from '@api/screens.ts';

/** 채팅 패널의 계산(순수 함수). */

/** 차례의 모양: 답, 도는 중, 줄 서는 중, 실패, 중단. */
export type TurnState = 'done' | 'running' | 'queued' | 'failed' | 'stopped';

export function turnState(t: Pick<ChatTurn, 'status'>): TurnState {
  switch (t.status) {
    case 'DONE':
      return 'done';
    case 'RUNNING':
      return 'running';
    case 'QUEUED':
      return 'queued';
    case 'ABORTED':
      return 'stopped';
    default:
      return 'failed';
  }
}

/** 이 차례부터 새 대화인가(앞에서 가장 가까운 세션과 다르다). 첫 차례는 아니다. */
export function startsNewSession(turns: readonly ChatTurn[], index: number): boolean {
  const session = turns[index]?.sessionId ?? null;
  const before =
    turns
      .slice(0, index)
      .filter((t) => t.sessionId !== null)
      .at(-1)?.sessionId ?? null;
  return session !== null && before !== null && session !== before;
}

const COMMON = ['지금 무슨 작업이 실행 중이야?'];

/** 빈 채팅에서 보이는 예시. 보는 화면에서 시킬 만한 것. */
export function examples(screen: ProjectRoute['screen']): readonly string[] {
  switch (screen) {
    case 'plan':
      return ['도입을 5초만 줄이고 그만큼 시연을 늘려 줘', ...COMMON];
    case 'script':
      return ['도입 내레이션만 더 짧고 가볍게 바꿔 줘', ...COMMON];
    case 'scenes':
      return ['3번째 장면만 칠판에 그리는 화면으로 바꿔 줘', ...COMMON];
    case 'video':
    case 'finish':
      return ['2번째 장면에 예시를 하나 더 넣어 줘', ...COMMON];
    case 'playlist':
      return ['첫 번째 영상의 제목을 더 궁금하게 바꿔 줘', ...COMMON];
    default:
      return ['이 자료에서 영상에 쓸 만한 부분이 어디야?', ...COMMON];
  }
}
