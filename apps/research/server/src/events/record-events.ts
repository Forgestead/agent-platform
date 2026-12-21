import { log } from '@forgestead/agent-core/log.ts';

/** 기록 종류. 화면은 이 이름으로 다시 읽을 곳과 잠깐 표시할 카드를 고른다. */
export type RecordKind =
  | 'project'
  | 'research-md'
  | 'stage'
  | 'positioning'
  | 'reference'
  | 'candidate'
  | 'comparison'
  | 'experiment'
  | 'finding'
  | 'todo'
  // 연구 하네스(작업, 검증 보고서, 승인, 실험 실행, Manager 대화, 후속 후보, 설정)
  | 'h-task'
  | 'h-report'
  | 'h-approval'
  | 'h-run'
  | 'h-message'
  | 'h-followup'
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

/** 기록 변경 알림. `/api/events` 가 구독해 화면에 보낸다. 던지는 구독자만 빼고 계속한다. */
export class RecordEvents {
  readonly #listeners = new Set<RecordListener>();

  subscribe(listener: RecordListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  publish(projectId: number, kind: RecordKind, id: number | null = null, jobId: number | null = null): void {
    const change: RecordChange = { type: 'record', projectId, kind, id, jobId };
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (e) {
        this.#listeners.delete(listener);
        log.warn(`기록 알림 구독자를 뺍니다: ${(e as Error).message}`);
      }
    }
  }

  get size(): number {
    return this.#listeners.size;
  }
}
