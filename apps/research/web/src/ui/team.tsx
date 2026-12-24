import { type Check, type CheckTone, TASK_STEPS, type TaskView } from '@api/harness.ts';

/** 에이전트가 한 일의 표시. 라벨과 색은 서버의 `taskProgress`, `runCheck` 가 정하고 화면은 그리기만 한다. */

const TONE_CLS: Readonly<Record<CheckTone, string>> = { busy: 'run', wait: 'wait', ok: 'ok', bad: 'err', plain: 'gray' };

/** 상태 라벨. 초록(「검증 통과」)은 다른 에이전트의 검증을 거친 것에만 쓴다. */
export function CheckBadge({ label, tone, spin = false }: Check & { readonly spin?: boolean }) {
  return (
    <span className={`badge ${TONE_CLS[tone]}`}>
      {spin && tone === 'busy' ? <span className="spin" aria-hidden="true" /> : null}
      {label}
    </span>
  );
}

/** 누가 한 일인지: 자동 흐름의 에이전트(검증을 거친다) 또는 직접 실행. */
export function ByChip({ team }: { readonly team: boolean }) {
  return <span className={`chip sm${team ? ' accent' : ''}`}>{team ? '에이전트' : '직접 실행'}</span>;
}

export type StepState = 'done' | 'now' | 'wait' | 'todo';

/** 네 단계의 상태. 지난 단계와 마지막 단계(반영됨)는 끝난 것, 서 있는 단계는 진행 중이거나 사람을 기다린다. */
export function stepStates(step: number, tone: CheckTone): StepState[] {
  return TASK_STEPS.map((_, i) => {
    if (i < step || (i === step && i === TASK_STEPS.length - 1)) {
      return 'done';
    }
    return i > step ? 'todo' : tone === 'wait' ? 'wait' : 'now';
  });
}

const STEP_WORDS: Readonly<Record<StepState, string>> = { done: '완료', now: '진행 중', wait: '확인 필요', todo: '예정' };

/** 진행 막대: 작업, 검증, PR, 반영. 더 가지 않는 일(실패, 취소)에는 그리지 않는다. */
export function StepBar({ step, tone }: Pick<TaskView, 'step' | 'tone'>) {
  if (step === null) {
    return null;
  }
  const states = stepStates(step, tone);
  return (
    <ol className="tm-steps" aria-label="진행 단계">
      {TASK_STEPS.map((name, i) => {
        const state = states[i] ?? 'todo';
        return (
          <li key={name} className={`s-${state}`} aria-current={i === step ? 'step' : undefined}>
            {name}
            <span className="sr-only"> {STEP_WORDS[state]}</span>
          </li>
        );
      })}
    </ol>
  );
}
