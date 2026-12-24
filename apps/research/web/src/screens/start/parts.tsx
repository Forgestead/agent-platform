import type { Term } from '@api/setup.ts';
import type { ReactNode } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { app } from '../../lib/store.ts';
import { Bulb, Stop, Warn } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';

/** 단계 머리: 제목과 한 줄 설명. */
export function StepHead({ title, children, side }: { readonly title: string; readonly children: ReactNode; readonly side?: ReactNode }) {
  return (
    <header className="su-head">
      <div>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
      {side === undefined ? null : <div className="su-side">{side}</div>}
    </header>
  );
}

/** 왜 이렇게 하는지. */
export function Why({ children }: { readonly children: ReactNode }) {
  return (
    <div className="su-why">
      <Bulb size={15} />
      <div>{children}</div>
    </div>
  );
}

/** Claude 가 일하는 동안. 다른 화면으로 옮겨도 된다. */
export function Working({ jobId, title, children }: { readonly jobId: number; readonly title: string; readonly children: ReactNode }) {
  const stop = async () => {
    if (
      !(await confirmAsk({ title: '작업 중지', body: '지금 작업을 중지합니다. 나중에 다시 시도할 수 있습니다.', ok: '중지', danger: true }))
    ) {
      return;
    }
    try {
      await api.jobs.abort(jobId);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  return (
    <section className="card su-working" role="status">
      <span className="spin" aria-hidden="true" />
      <div>
        <b>{title}</b>
        <p>{children}</p>
      </div>
      <div className="row">
        <button type="button" className="btn sm" onClick={() => app.setDrawer(true)}>
          활동 보기
        </button>
        <button type="button" className="btn sm danger" onClick={() => void stop()}>
          <Stop size={13} /> 중지
        </button>
      </div>
    </section>
  );
}

/** 마지막 작업이 실패한 이유. `retry` 가 있으면 다시 시도 단추. */
export function Failed({ error, busy, retry }: { readonly error: string; readonly busy: boolean; readonly retry?: () => void }) {
  return (
    <div className="callout err" role="alert">
      <span className="ic">
        <Warn />
      </span>
      <span className="su-fail">{error}</span>
      {retry === undefined ? null : (
        <button type="button" className="btn xs" disabled={busy} onClick={retry}>
          다시 시도
        </button>
      )}
    </div>
  );
}

export function Terms({ terms }: { readonly terms: readonly Term[] }) {
  if (terms.length === 0) {
    return null;
  }
  return (
    <details className="su-terms">
      <summary>용어 풀이 {terms.length}개</summary>
      <dl>
        {terms.map((t) => (
          <div key={t.term}>
            <dt>{t.term}</dt>
            <dd>{t.meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
