import { type HarnessStatusView, type LoopView, type Role, type RoleModels, ROLES, type ServerView, WORKER_NAMES } from '@api/harness.ts';

import type { Resource } from '../../lib/resource.ts';
import { LoopFields, type LoopPatch } from './LoopFields.tsx';
import { RunPlace } from './RunPlace.tsx';

export interface TeamPatch {
  readonly autoMerge?: boolean;
  readonly executor?: string;
  readonly models?: RoleModels;
  readonly loop?: LoopPatch;
}

const ROLE_NAMES: Readonly<Record<Role, string>> = {
  ...WORKER_NAMES,
  manager: '다음 할 일 정하기',
  verifier: '검증',
  auditor: '진행 점검',
  reviewer: '원고 점검',
};

/**
 * 연구 설정의 「에이전트」: 자동 진행의 한도와 시간대, 검증을 통과한 PR 자동 병합, 실험 실행 위치(이 PC 또는 SSH 로 닿는 다른 PC),
 * 역할별 모델.
 */
export function TeamFields({
  status,
  loop,
  model,
  patch,
  onChange,
  servers,
}: {
  readonly status: HarnessStatusView | null;
  readonly loop: LoopView | null;
  /** 기본 모델의 이름. */
  readonly model: string;
  readonly patch: TeamPatch;
  readonly onChange: (patch: TeamPatch) => void;
  readonly servers: Resource<ServerView[]>;
}) {
  if (status === null || loop === null) {
    return null;
  }
  const models = patch.models ?? status.models;
  return (
    <div className="tm-fields">
      <LoopFields view={loop} patch={patch.loop ?? {}} onChange={(next) => onChange({ ...patch, loop: next })} />
      <label className="check">
        <input
          type="checkbox"
          checked={patch.autoMerge ?? status.autoMerge}
          onChange={(e) => onChange({ ...patch, autoMerge: e.target.checked })}
        />
        <span>
          검증과 CI를 통과한 PR을 자동으로 병합
          <span className="hint"> 끄면 PR만 올리고 병합은 GitHub에서 직접 합니다. 병합한 뒤에 다음 할 일을 정합니다.</span>
        </span>
      </label>
      <RunPlace servers={servers} value={patch.executor ?? status.executor} onChange={(executor) => onChange({ ...patch, executor })} />
      <details className="fold">
        <summary>역할별 모델</summary>
        <div className="fold-body">
          <p className="hint">
            비워 두면 기본 모델({model})을 사용합니다. 검증을 다른 모델로 하면 같은 실수를 함께 놓칠 가능성이 줄어듭니다.
          </p>
          <div className="tm-models">
            {ROLES.map((role) => (
              <label key={role}>
                <span>{ROLE_NAMES[role]}</span>
                <input
                  className="in sm mono"
                  value={models[role] ?? ''}
                  onChange={(e) => onChange({ ...patch, models: { ...models, [role]: e.target.value } })}
                  placeholder="예: sonnet, opus"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
