import { ChangeFeed } from '@forgestead/agent-core/events/change-feed.ts';

/** 기록 종류. 화면은 이 이름으로 다시 읽을 곳과 잠깐 표시할 카드를 고른다. */
export type RecordKind =
  | 'project'
  | 'research-md'
  | 'stage'
  | 'positioning'
  | 'reference'
  | 'candidate'
  | 'paper-watch'
  | 'literature-run'
  | 'comparison'
  | 'claim-check'
  | 'experiment'
  | 'finding'
  | 'todo'
  // 「새 연구 시작하기」의 진행
  | 'setup'
  // 연구 하네스(작업, 검증 보고서, 승인, 실험 실행, Manager 대화, 후속 후보, 대화에서 넘긴 일, 자동 진행의 바퀴, 설정)
  | 'h-task'
  | 'h-report'
  | 'h-approval'
  | 'h-run'
  | 'h-message'
  | 'h-followup'
  | 'h-handoff'
  | 'h-round'
  | 'h-audit'
  | 'h-decision'
  | 'h-paper'
  | 'h-submission'
  | 'h-project';

export interface RecordChange {
  readonly type: 'record';
  readonly projectId: number;
  readonly kind: RecordKind;
  readonly id: number | null;
  /** 남긴 작업(사람이 바꿨으면 null). */
  readonly jobId: number | null;
}

export type RecordListener = (change: RecordChange) => void;

/** 기록 변경 알림. `/api/events` 가 구독해 화면에 보낸다. 던지는 구독자만 빼고 계속한다(core `ChangeFeed`). */
export class RecordEvents {
  readonly #feed = new ChangeFeed<RecordChange>('기록 알림');

  subscribe(listener: RecordListener): () => void {
    return this.#feed.subscribe(listener);
  }

  publish(projectId: number, kind: RecordKind, id: number | null = null, jobId: number | null = null): void {
    this.#feed.publish({ type: 'record', projectId, kind, id, jobId });
  }

  get size(): number {
    return this.#feed.size;
  }
}
