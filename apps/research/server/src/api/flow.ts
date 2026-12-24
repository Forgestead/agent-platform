import type { HandoffView, ManagerMessageView, TaskView } from './harness.ts';
import type { ChatTurn } from './views.ts';

/** 대화 화면의 한 줄기: 대화 차례와 진행 에이전트의 글, 작업을 시각순으로 이은 것(`GET /api/projects/:id/flow`). */
export type FlowItem =
  /** 대화 차례. 그 답이 낸 할 일이 있으면 함께 온다. */
  | { readonly type: 'turn'; readonly key: string; readonly at: number; readonly turn: ChatTurn; readonly handoff: HandoffView | null }
  /** 사람이 진행 에이전트에게 한 말. */
  | { readonly type: 'say'; readonly key: string; readonly at: number; readonly message: ManagerMessageView }
  /** Manager 의 글. */
  | { readonly type: 'team'; readonly key: string; readonly at: number; readonly message: ManagerMessageView }
  /** 작업의 진행 카드. 그 작업의 진행 알림은 `notes` 로 접는다. */
  | {
      readonly type: 'task';
      readonly key: string;
      readonly at: number;
      readonly task: TaskView;
      readonly notes: readonly ManagerMessageView[];
    }
  /** 작업에 잇지 못한 진행 알림(승인 요청과 결정 등). 잇따른 것은 하나로 접는다. */
  | { readonly type: 'notes'; readonly key: string; readonly at: number; readonly notes: readonly ManagerMessageView[] }
  /** 사람이 알아야 이어지는 알림(답하지 못함, 이어 갈 차례를 다 씀). */
  | { readonly type: 'alert'; readonly key: string; readonly at: number; readonly message: ManagerMessageView }
  /** 「새 대화」 구분선. */
  | { readonly type: 'new'; readonly key: string; readonly at: number };

export interface FlowView {
  readonly items: readonly FlowItem[];
}
