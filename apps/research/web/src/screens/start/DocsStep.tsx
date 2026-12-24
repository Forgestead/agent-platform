import { type DirectionDraft, SCOPE_CLASSES, type ScopeClass, type SetupFile, type SetupReview } from '@api/setup.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { Back, Doc } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { Failed, Objected, ReviewState, StepHead, Terms, Why, Working } from './parts.tsx';
import type { StepProps } from './Start.tsx';

const SCOPE_HINT: Readonly<Record<ScopeClass, string>> = {
  본류: '주장을 직접 증명하는 일',
  '최소 처리': '필요하지만 주제는 아닌 일',
  후속: '이번 논문에서는 하지 않는 일',
};

/** 3단계: 기준 문서 초안을 확인하고 만든다. 파일은 「기준 문서 만들기」를 눌러야 생긴다. */
export function DocsStep({ projectId, view, busy, act }: StepProps) {
  const [feedback, setFeedback] = useState('');
  const d = view.draft;
  const again = async () => {
    if (
      d !== null &&
      !(await confirmAsk({ title: '주장 다시 선택', body: '지금 초안을 버리고 주장 후보로 돌아갑니다.', ok: '다시 선택' }))
    ) {
      return;
    }
    await act(() => api.setup.unchoose(projectId));
  };
  const back = (
    <button type="button" className="btn sm" disabled={busy || view.jobId !== null} onClick={() => void again()}>
      <Back size={13} /> 주장 다시 선택
    </button>
  );
  if (view.jobId !== null) {
    return (
      <div className="su-col">
        <StepHead title="기준 문서 초안을 쓰고 있습니다">{view.claim}</StepHead>
        <Working jobId={view.jobId} title="Claude가 주장을 하위 주장, 범위, 판정 기준으로 나누는 중">
          몇 분 걸릴 수 있습니다. 다른 화면으로 이동해도 계속 진행됩니다.
        </Working>
      </div>
    );
  }
  if (d === null) {
    return (
      <div className="su-col">
        <StepHead title="초안을 만들지 못했습니다" side={back}>
          {view.claim}
        </StepHead>
        <Failed
          error={view.error ?? '작업이 시작되지 않았습니다.'}
          busy={busy}
          retry={() => void act(() => api.setup.draft(projectId, ''))}
        />
      </div>
    );
  }
  const send = async () => {
    if (await act(() => api.setup.draft(projectId, feedback))) {
      setFeedback('');
    }
  };
  return (
    <div className="su-col">
      <StepHead title="기준 문서 초안을 확인해 주세요" side={back}>
        만들고 나면 핵심 주장과 판정 기준은 직접 승인해야만 바뀝니다.
      </StepHead>
      {view.error === null ? null : <Failed error={view.error} busy={busy} />}
      <section className="card su-main">
        <span className="su-label">핵심 주장</span>
        <p className="su-claim">{view.claim}</p>
        <Terms terms={d.terms} />
      </section>
      <ReviewState review={view.review} busy={busy} retry={() => void act(() => api.setup.review(projectId))} />
      <Claims d={d} review={view.review} />
      <Scope d={d} />
      <div className="su-pair">
        <section className="card">
          <h2>지금까지의 증거</h2>
          {d.evidence.length === 0 ? (
            <p className="muted">아직 없습니다. 실험을 마치면 근거 행렬에 추가됩니다.</p>
          ) : (
            <ul className="su-list">
              {d.evidence.map((e) => (
                <li key={e.title}>
                  <span className={`badge ${e.kind === '실측' ? 'ok' : 'info'}`}>{e.kind}</span> <b>{e.title}</b>
                  <div className="hint">
                    {e.value} ({e.claims.map((n) => `H${n}`).join(', ')}, {e.direction})
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <h2>주장하지 않는 것</h2>
          <ul className="su-list">
            {d.notClaims.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <h2 className="su-sub">논문 골격</h2>
          <dl className="su-outline">
            {d.outline.map((o) => (
              <div key={o.section}>
                <dt>{o.section}</dt>
                <dd>{o.role}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <section className="card su-ask">
        <h2>고칠 점이 있나요?</h2>
        <textarea
          className="in"
          rows={2}
          maxLength={2000}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder="예: H2의 문턱을 5%로 낮추고, 다른 데이터셋 실험은 후속으로 옮겨 줘"
          aria-label="초안에 대한 의견"
        />
        <div className="su-actions">
          <button type="button" className="btn" disabled={busy || feedback.trim() === ''} onClick={() => void send()}>
            초안 다시 만들기
          </button>
        </div>
      </section>
      <Files files={view.files} />
      <div className="su-actions su-final">
        <span className="hint">
          연구 폴더에 파일 {view.files.length}개를 만들어 커밋하고 git 훅을 켭니다. 있던 파일은 덮어쓰지 않습니다.
        </span>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void act(() => api.setup.build(projectId))}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          기준 문서 만들기
        </button>
      </div>
    </div>
  );
}

function Claims({ d, review }: { readonly d: DirectionDraft; readonly review: SetupReview | null }) {
  return (
    <section className="card">
      <h2>하위 주장과 판정 기준</h2>
      <Why>결과를 보기 전에 기준을 정합니다. 결과를 본 뒤에 정하면 무엇이 나와도 성공이라고 할 수 있어 증거가 되지 못합니다.</Why>
      <ol className="su-subs">
        {d.subclaims.map((s, i) => (
          <li key={s.title}>
            <span className="su-id">H{i + 1}</span>
            <div>
              <b>{s.title}</b>
              <p>{s.statement}</p>
              {d.criteria
                .filter((c) => c.claim === i + 1)
                .map((c) => (
                  <div key={c.title} className="su-crit">
                    <b>{c.threshold}</b>
                    <span className="hint">
                      {c.compare} · {c.metric} · {c.repeats}
                    </span>
                  </div>
                ))}
              <Objected review={review} no={i + 1} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Scope({ d }: { readonly d: DirectionDraft }) {
  return (
    <section className="card">
      <h2>범위</h2>
      <div className="su-scope">
        {SCOPE_CLASSES.map((k) => {
          const list = d.scope.filter((s) => s.class === k);
          return (
            <div key={k}>
              <h3>
                {k} <span className="hint">{SCOPE_HINT[k]}</span>
              </h3>
              {list.length === 0 ? (
                <p className="muted">없음</p>
              ) : (
                <ul className="su-list">
                  {list.map((s) => (
                    <li key={s.title}>
                      {s.title}
                      <div className="hint">{s.reason}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Files({ files }: { readonly files: readonly SetupFile[] }) {
  return (
    <details className="card su-files">
      <summary>
        <Doc size={14} /> 만들 파일 {files.length}개 미리보기
      </summary>
      <ul>
        {files.map((f) => (
          <li key={f.path}>
            <details>
              <summary>
                <code>{f.path}</code>
                {f.append ? <span className="badge info">끝에 추가</span> : null}
              </summary>
              <pre>{f.text}</pre>
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}
