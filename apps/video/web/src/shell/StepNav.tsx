import { lockNotice } from '@api/flow.ts';
import { screenPath } from '@api/screens.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect } from 'react';

import { onLink } from '../lib/router.ts';
import { Check, Lock } from '../ui/icons.tsx';
import { toast } from '../ui/toast.tsx';
import { type NavStep, stepKeys } from './step-keys.ts';

/** 단계 줄: 영상 하나의 단계나, 기획부터 만드는 영상의 단계. */
export function StepNav({ list, here }: { readonly list: readonly NavStep[]; readonly here: string }) {
  useEffect(() => {
    stepKeys.set(list);
    return () => stepKeys.set([]);
  }, [list]);
  const notice = lockNotice(list);
  return (
    <>
      <nav className="steps" aria-label="단계">
        <ol>
          {list.map((s, i) => (
            <li key={s.key} className={s.state}>
              <StepLink step={s} no={i + 1} here={s.key === here} />
            </li>
          ))}
        </ol>
      </nav>
      {notice !== null && (
        <p className="hint steps-note">
          <Lock /> {notice}
        </p>
      )}
    </>
  );
}

function StepLink({ step, no, here }: { readonly step: NavStep; readonly no: number; readonly here: boolean }) {
  const body = (
    <>
      <span className="sn" aria-hidden>
        {step.state === 'done' ? <Check /> : step.state === 'locked' ? <Lock /> : no}
      </span>
      <span className="sx">
        <b>{step.label}</b>
        <span>{step.note}</span>
      </span>
    </>
  );
  // 잠긴 단계도 초점은 받는다: 왜 못 여는지 키보드와 화면 읽기로도 알 수 있게
  return step.lock !== null && !here ? (
    <button type="button" className="step" aria-disabled title={step.lock} onClick={() => toast(step.lock!)}>
      {body}
    </button>
  ) : (
    <a
      className="step"
      href={appUrl(screenPath(step.route))}
      title={`${step.label} (Alt+${no + 3})`}
      aria-current={here ? 'step' : undefined}
      onClick={onLink}
    >
      {body}
    </a>
  );
}
