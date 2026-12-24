import type { HarnessStatusView } from '@api/harness.ts';

export interface TeamPatch {
  readonly autoMerge?: boolean;
  readonly executor?: string;
}

/** 프로젝트 설정의 「연구팀」: 검증을 통과한 PR 자동 병합, 실험 실행 위치(이 PC 또는 SSH 로 닿는 다른 PC). */
export function TeamFields({
  status,
  patch,
  onChange,
}: {
  readonly status: HarnessStatusView | null;
  readonly patch: TeamPatch;
  readonly onChange: (patch: TeamPatch) => void;
}) {
  if (status === null) {
    return null;
  }
  return (
    <fieldset className="field tm-fields">
      <legend className="lb">연구팀</legend>
      <label className="check">
        <input
          type="checkbox"
          checked={patch.autoMerge ?? status.autoMerge}
          onChange={(e) => onChange({ ...patch, autoMerge: e.target.checked })}
        />
        <span>
          검증과 CI를 통과한 PR을 자동으로 병합
          <span className="hint"> 끄면 PR만 올리고 병합은 GitHub에서 직접 합니다.</span>
        </span>
      </label>
      <label className="lb" htmlFor="ps-executor">
        실험 실행 위치
      </label>
      <input
        id="ps-executor"
        className="in sm mono"
        value={patch.executor ?? status.executor}
        onChange={(e) => onChange({ ...patch, executor: e.target.value.trim() })}
        placeholder="local"
        autoComplete="off"
        spellCheck={false}
      />
      <div className="hint">
        local은 이 PC에서 실행합니다. 다른 PC는 ssh:&lt;호스트&gt;:&lt;그 PC의 저장소 경로&gt;로 입력합니다(예: ssh:lab-pc:~/MSA). 실행 중인
        실험은 바뀌지 않습니다.
      </div>
    </fieldset>
  );
}
