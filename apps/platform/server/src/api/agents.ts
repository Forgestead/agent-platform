import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import type { HarnessItem } from '@forgestead/contract/harness.ts';

/** `GET /api/agents`, `PUT /api/agents`. 기본 에이전트는 core `team/builtin.ts` 에 있어 싣지 않는다. */
export interface AgentsView extends TeamBook {
  /** 저장할 때마다 오른다. 다른 창에서 바뀐 것을 덮어쓰지 않게 저장할 때 함께 보낸다. */
  readonly rev: number;
}

/** `GET /api/harness`. 스킬과 MCP 를 가진 플랫폼이 하나도 답하지 않으면 `ready` 가 false 다. */
export interface HarnessView {
  readonly ready: boolean;
  readonly skills: readonly HarnessItem[];
  readonly mcp: readonly HarnessItem[];
}
