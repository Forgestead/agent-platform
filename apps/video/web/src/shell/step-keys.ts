/** 지금 보이는 단계(`StepNav.tsx`). 단축키 Alt+4 부터가 차례로 연다(`App.tsx`). */
import type { ProjectRoute } from '@api/screens.ts';

export interface NavStep {
  readonly key: string;
  readonly label: string;
  readonly state: string;
  readonly note: string;
  readonly lock: string | null;
  readonly route: ProjectRoute;
}

let current: readonly NavStep[] = [];

export const stepKeys = {
  get: (): readonly NavStep[] => current,
  set: (next: readonly NavStep[]): void => {
    current = next;
  },
};
