import type { SetupReview, Term } from '@api/setup.ts';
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

/** 후보나 초안을 만들지 않은 에이전트가 약한 점을 찾는 중인지. 기다리지 않고 고를 수 있다. */
export function ReviewState({
  review,
  busy,
  retry,
}: {
  readonly review: SetupReview | null;
  readonly busy: boolean;
  readonly retry: () => void;
}) {
  return review?.state === 'RUNNING' ? (
    <p className="hint" role="status">
      <span className="spin" aria-hidden="true" /> 다른 에이전트가 약한 점을 찾고 있습니다. 끝나면 항목마다 표시합니다.
    </p>
  ) : review === null || review.state === 'FAILED' ? (
    <p className="hint">
      {review === null ? '약한 점을 아직 검토하지 않았습니다.' : '약한 점 검토를 끝내지 못했습니다.'}{' '}
      <button type="button" className="btn xs" disabled={busy} onClick={retry}>
        검토 시작
      </button>
    </p>
  ) : null;
}

/** 후보나 하위 주장 하나의 반대 검토. `no` 는 1부터. */
export function Objected({ review, no }: { readonly review: SetupReview | null; readonly no: number }) {
  const note = review?.notes.find((n) => n.no === no);
  return note === undefined ? null : (
    <span className="su-obj">
      <i>다른 에이전트가 찾은 약한 점</i>
      <span>{note.weakness}</span>
      <span className="hint">먼저 확인할 것: {note.check}</span>
    </span>
  );
}
