import { ChangeFeed } from '@forgestead/agent-core/events/change-feed.ts';

import type { RecordChange } from '../api/types.ts';

/**
 * 기록 변경 알림(프로젝트·자료·판·질문). 작업 줄의 알림(core `JobEvents`)과 함께 SSE(`/api/events`)로 화면에 보낸다.
 * 화면은 알림을 받으면 그 프로젝트의 기록을 다시 읽어 그린다(`web/src/lib/use-load.ts` 의 `aboutProject`).
 * 알림 자체로 카드에 표시를 내지는 않는다. 카드의 「바뀜」은 앞 판과의 비교(`src/stage/diff.ts`)에서 온다.
 * 던지는 구독자는 빼고 나머지에 계속 보낸다(core `ChangeFeed`).
 */
export class RecordEvents extends ChangeFeed<RecordChange> {
  constructor() {
    super('기록 알림');
  }
}
