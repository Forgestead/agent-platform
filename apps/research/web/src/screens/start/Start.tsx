import type { SetupView } from '@api/setup.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { app } from '../../lib/store.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Check, Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { BriefStep } from './BriefStep.tsx';
import { ClaimStep } from './ClaimStep.tsx';
import { DocsStep } from './DocsStep.tsx';
import { DoneStep } from './DoneStep.tsx';
import { Failed } from './parts.tsx';
import { STEPS, stepState } from './start-text.ts';

/** 단계 화면이 받는 것. `act` 는 요청을 보내고 바뀐 진행을 화면에 넣는다. 됐으면 true. */
export interface StepProps {
  readonly projectId: number;
  readonly view: SetupView;
  readonly busy: boolean;
  readonly act: (work: () => Promise<{ readonly setup: SetupView | null }>) => Promise<boolean>;
}

/**
 * 새 연구 시작하기(`/start`): 주제 -> 핵심 주장(연구자가 고름) -> 기준 문서. 상단 탭에는 없고, 등록 창과 다른 화면의 안내 띠에서 온다.
 * 진행은 서버가 정한다(`setup/setup-flow.ts`). 화면은 지금 단계만 그린다.
 */
export function Start({ projectId }: { readonly projectId: number }) {
  const res = useResource(`setup:${projectId}`, (signal) => api.setup.get(projectId, signal), {
    projectId,
    kinds: ['setup', 'project'],
    jobKinds: ['CLAIMS', 'DIRECTION'],
  });
  const [busy, setBusy] = useState(false);
  // 알림은 곧 사라진다. 따라 해야 할 안내(명령, 파일 이름)가 들 수 있어 다음 요청까지 화면에도 남긴다
  const [refused, setRefused] = useState('');
  const act: StepProps['act'] = async (work) => {
    setBusy(true);
    setRefused('');
    try {
      const next = await work();
      res.mutate(() => next);
      void app.loadActive();
      return true;
    } catch (e) {
      toast(errorText(e), 'err');
      setRefused(errorText(e));
      res.reload();
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (res.data === null) {
    return (
      <div className="wrap su">
        {res.error === null ? (
          <div className="card">
            <Skeleton lines={5} />
          </div>
        ) : (
          <div className="callout err" role="alert">
            <span className="ic">
              <Warn />
            </span>
            <span>
              진행 상태를 불러오지 못했습니다: {res.error}{' '}
              <button type="button" className="btn xs" onClick={res.reload}>
                새로고침
              </button>
            </span>
          </div>
        )}
      </div>
    );
  }
  const view = res.data.setup;
  if (view === null) {
    return <Intro busy={busy} onStart={() => void act(() => api.setup.start(projectId))} />;
  }
  const props: StepProps = { projectId, view, busy, act };
  return (
    <div className="wrap su">
      <Stepper view={view} />
      {view.step === 'BRIEF' ? (
        <BriefStep key={projectId} {...props} />
      ) : view.step === 'CLAIM' ? (
        <ClaimStep key={projectId} {...props} />
      ) : view.step === 'DOCS' ? (
        <DocsStep key={projectId} {...props} />
      ) : (
        <DoneStep key={projectId} {...props} />
      )}
      {refused === '' ? null : <Failed error={refused} busy={busy} />}
    </div>
  );
}

function Stepper({ view }: { readonly view: SetupView }) {
  return (
    <ol className="su-steps" aria-label="새 연구 시작하기 단계">
      {STEPS.map((s, i) => {
        const state = stepState(s.id, view.step);
        return (
          <li key={s.id} className={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="n">{state === 'done' ? <Check size={13} /> : i + 1}</span>
            {s.label}
            {state === 'done' ? <span className="sr-only"> 완료</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** 시작하지 않은 프로젝트(기존 연구)에서 왔을 때. */
function Intro({ busy, onStart }: { readonly busy: boolean; readonly onStart: () => void }) {
  return (
    <div className="wrap su">
      <section className="card su-intro">
        <h1>연구 방향부터 정하기</h1>
        <p>
          논문은 결과를 모은 글이 아니라 <b>주장 하나와 그 증거</b>입니다. 주장을 먼저 정해 두면 어떤 실험이 필요하고 무엇을 뺄지 판단할
          기준이 생깁니다.
        </p>
        <ol>
          <li>
            <b>주제</b> 관심 주제와 지금까지 한 것을 적습니다.
          </li>
          <li>
            <b>핵심 주장</b> Claude가 폴더를 읽고 후보 2~3개를 증거 상태와 함께 보여 줍니다. 선택은 직접 합니다.
          </li>
          <li>
            <b>기준 문서</b> 선택한 주장으로 범위, 판정 기준, 규칙을 만들고, 어긋난 커밋을 git 훅이 막습니다.
          </li>
        </ol>
        <button type="button" className="btn primary" disabled={busy} onClick={onStart}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          시작
        </button>
      </section>
    </div>
  );
}
