import {
  CLAIM_MAX,
  CLAIM_MIN,
  type ClaimCandidate,
  EVIDENCE_KIND_LABELS,
  type EvidenceKind,
  type SetupReview,
  type Support,
  SUPPORT_LABELS,
} from '@api/setup.ts';
import { useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { Edit } from '../../ui/icons.tsx';
import { BriefStep } from './BriefStep.tsx';
import { Failed, Objected, ReviewState, StepHead, Terms, Why, Working } from './parts.tsx';
import type { StepProps } from './Start.tsx';
import { evidenceCounts } from './start-text.ts';

const SUPPORT_CLS: Readonly<Record<Support, string>> = { STRONG: 'ok', PARTIAL: 'wait', NONE: 'gray' };
const KIND_CLS: Readonly<Record<EvidenceKind, string>> = { MEASURED: 'ok', DESIGN: 'info', NONE: 'gray' };
/** 후보 대신 직접 쓴다. */
const OWN = -1;

/** 2단계: 주장 후보를 견주고 연구자가 하나를 고른다. 추천은 표시만 하고 미리 골라 두지 않는다. */
export function ClaimStep(props: StepProps) {
  const { projectId, view, busy, act } = props;
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [claim, setClaim] = useState('');
  const [answer, setAnswer] = useState('');
  const p = view.proposal;
  // 새 후보가 오면 고른 것을 비운다
  const stamp = p?.candidates.map((c) => c.claim).join('\n') ?? '';
  useEffect(() => {
    setPicked(null);
    setClaim('');
  }, [stamp]);

  if (editing) {
    return <BriefStep {...props} onCancel={() => setEditing(false)} />;
  }
  const topic = (
    <button type="button" className="btn sm" onClick={() => setEditing(true)}>
      <Edit size={13} /> 주제 수정
    </button>
  );
  if (view.jobId !== null) {
    return (
      <div className="su-col">
        <StepHead title="주장 후보를 찾고 있습니다">{view.brief?.topic}</StepHead>
        <Working jobId={view.jobId} title="Claude가 폴더와 선행 연구를 읽는 중">
          몇 분 걸릴 수 있습니다. 다른 화면으로 이동해도 계속 진행되고, 끝나면 알려 드립니다.
        </Working>
      </div>
    );
  }
  if (p === null) {
    return (
      <div className="su-col">
        <StepHead title="주장 후보를 찾지 못했습니다" side={topic}>
          {view.brief?.topic}
        </StepHead>
        <Failed
          error={view.error ?? '작업이 시작되지 않았습니다.'}
          busy={busy}
          retry={() => void act(() => api.setup.claims(projectId, ''))}
        />
      </div>
    );
  }

  const pick = (i: number) => {
    setPicked(i);
    setClaim(i === OWN ? '' : (p.candidates[i]?.claim ?? ''));
  };
  const ask = async () => {
    if (await act(() => api.setup.claims(projectId, answer))) {
      setAnswer('');
    }
  };
  const length = claim.trim().length;
  return (
    <div className="su-col">
      <StepHead title="핵심 주장을 선택해 주세요" side={topic}>
        이 논문이 증명할 문장 하나입니다. 이후의 실험, 범위, 판정 기준이 모두 이 문장에서 나옵니다.
      </StepHead>
      {view.error === null ? null : <Failed error={view.error} busy={busy} />}
      <section className="card su-summary">
        <h2>Claude가 파악한 내용</h2>
        <p>{p.summary}</p>
        <Terms terms={p.terms} />
      </section>
      <ReviewState review={view.review} busy={busy} retry={() => void act(() => api.setup.review(projectId))} />
      <fieldset className="su-cands">
        <legend className="sr-only">주장 후보</legend>
        {p.candidates.map((c, i) => (
          <Candidate
            key={c.claim}
            c={c}
            no={i + 1}
            recommended={i === p.recommended ? p.reason : null}
            checked={picked === i}
            review={view.review}
            onPick={() => pick(i)}
          />
        ))}
        <label className={`su-cand own${picked === OWN ? ' sel' : ''}`}>
          <input type="radio" name="su-claim" checked={picked === OWN} onChange={() => pick(OWN)} />
          <span className="su-cand-b">
            <b>직접 쓰기</b>
            <span className="hint">맞는 후보가 없으면 주장을 직접 적습니다.</span>
          </span>
        </label>
      </fieldset>
      {picked === null ? null : (
        <section className="card su-chosen">
          <label className="lb" htmlFor="su-claim-text">
            선택한 주장 <span className="muted">(문장을 수정할 수 있습니다)</span>
          </label>
          <textarea
            id="su-claim-text"
            className="in"
            rows={2}
            maxLength={CLAIM_MAX}
            value={claim}
            onChange={(e) => setClaim(e.target.value)}
            placeholder="예: 캐시를 두 배로 늘리면 느린 요청의 지연이 10% 이상 줄어든다"
          />
          <div className="su-actions">
            <span className="hint">확정하면 이 주장으로 기준 문서 초안을 씁니다. 파일을 만들기 전까지 다시 선택할 수 있습니다.</span>
            <button
              type="button"
              className="btn primary"
              disabled={busy || length < CLAIM_MIN}
              onClick={() => void act(() => api.setup.choose(projectId, claim))}
            >
              {busy ? <span className="spin" aria-hidden="true" /> : null}이 주장으로 확정
            </button>
          </div>
        </section>
      )}
      <section className="card su-ask">
        <h2>{p.questions.length > 0 ? 'Claude의 질문' : '후보가 마음에 들지 않나요?'}</h2>
        {p.questions.length > 0 ? (
          <ul>
            {p.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        ) : null}
        <textarea
          className="in"
          rows={2}
          maxLength={2000}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          placeholder="질문의 답이나 바라는 방향을 적으면 후보를 다시 만듭니다"
          aria-label="답이나 의견"
        />
        <div className="su-actions">
          <button type="button" className="btn" disabled={busy || answer.trim() === ''} onClick={() => void ask()}>
            후보 다시 만들기
          </button>
        </div>
      </section>
      <Why>증거가 이미 있는 주장일수록 안전합니다. 증거가 없는 주장은 새로울 수 있지만, 실험이 실패하면 처음부터 다시 시작해야 합니다.</Why>
    </div>
  );
}

function Candidate({
  c,
  no,
  recommended,
  checked,
  review,
  onPick,
}: {
  readonly c: ClaimCandidate;
  readonly no: number;
  readonly recommended: string | null;
  readonly checked: boolean;
  readonly review: SetupReview | null;
  readonly onPick: () => void;
}) {
  const n = evidenceCounts(c);
  return (
    <label className={`su-cand${checked ? ' sel' : ''}`}>
      <input type="radio" name="su-claim" checked={checked} onChange={onPick} aria-label={`후보 ${no}: ${c.claim}`} />
      <span className="su-cand-b">
        <span className="su-tags">
          <span className={`badge ${SUPPORT_CLS[c.support]}`}>{SUPPORT_LABELS[c.support]}</span>
          {recommended === null ? null : <span className="badge accent">추천</span>}
          <span className="muted">
            실측 {n.measured} · 설계값 {n.design} · 미수행 {n.none}
          </span>
        </span>
        <b className="su-claim">{c.claim}</b>
        <span>{c.basis}</span>
        {recommended === null ? null : <span className="su-reason">추천 이유: {recommended}</span>}
        {c.evidence.length === 0 ? null : (
          <span className="su-ev">
            {c.evidence.map((e) => (
              <span key={e.text} className="su-ev-row">
                <span className={`badge ${KIND_CLS[e.kind]}`}>{EVIDENCE_KIND_LABELS[e.kind]}</span>
                <span>
                  {e.text}
                  {e.source === '' ? null : <code>{e.source}</code>}
                </span>
              </span>
            ))}
          </span>
        )}
        <Objected review={review} no={no} />
        <span className="su-two">
          <span>
            <i>더 필요한 실험</i>
            {c.missing.length === 0 ? '없음' : c.missing.map((m) => <span key={m}>{m}</span>)}
          </span>
          <span>
            <i>주의할 점</i>
            <span>{c.risk}</span>
          </span>
        </span>
      </span>
    </label>
  );
}
