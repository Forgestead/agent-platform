import { STANDING_LABELS } from '@api/research.ts';
import type { ClaimCheckItem } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf, navigate } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { Flask, Layers, Refresh } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { newExperimentHref } from '../experiments/next-idea.ts';
import { checkNote, countTexts, proposalIdea } from './claim-check.ts';

/**
 * 「방향 점검」: 주장마다 선행연구의 뒷받침, 어긋남, 겹침과 다음에 할 일의 제안. 제안은 사람이 눌러야 실험이나 작업으로 이어진다.
 * 비교한 문헌이 없으면 보이지 않는다.
 */
export function ClaimCheckCard({ projectId, missing }: { readonly projectId: number; readonly missing: boolean }) {
  const res = useResource(`claim-check:${projectId}`, (signal) => api.claimCheck(projectId, signal), {
    projectId,
    kinds: ['claim-check', 'comparison', 'reference', 'setup', 'h-task'],
    jobKinds: ['CLAIM_CHECK'],
    delay: 400,
  });
  const running = useActiveOf(projectId, ['CLAIM_CHECK'])[0];
  const [busy, setBusy] = useState(false);
  const [handing, setHanding] = useState<ClaimCheckItem | null>(null);
  const v = res.data;
  if (v === null || v.compared === 0) {
    return res.error === null ? null : <div className="callout err">방향 점검을 불러오지 못했습니다: {res.error}</div>;
  }
  const check = async () => {
    setBusy(true);
    try {
      await api.submit.claimCheck(projectId);
      void app.loadActive();
      toast('방향 점검을 요청했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const on = busy || running !== undefined;
  return (
    <section className="card" aria-labelledby="ov-claims-h">
      <h2 className="card-h" id="ov-claims-h">
        <span className="ic">
          <Layers size={14} />
        </span>
        방향 점검
        {v.checkedAt === null ? null : <span className="sub">{ago(v.checkedAt)}</span>}
        <span className="sp" />
        <button type="button" className="btn sm" disabled={on || missing} onClick={() => void check()}>
          {on ? <span className="spin" aria-hidden="true" /> : <Refresh size={13} />}
          {running === undefined
            ? v.checkedAt === null
              ? '점검'
              : '다시 점검'
            : running.status === 'RUNNING'
              ? '점검 중'
              : '점검 대기 중'}
        </button>
      </h2>
      <p className={`hint${v.stale ? ' clm-stale' : ''}`}>{checkNote(v)}</p>
      {v.items.length === 0 ? null : (
        <ul className="clm-list">
          {v.items.map((i) => (
            <Claim key={i.claim} i={i} team={v.team} onHand={() => setHanding(i)} />
          ))}
        </ul>
      )}
      {handing === null ? null : <HandModal projectId={projectId} item={handing} onClose={() => setHanding(null)} />}
    </section>
  );
}

function Claim({ i, team, onHand }: { readonly i: ClaimCheckItem; readonly team: boolean; readonly onHand: () => void }) {
  const counts = countTexts(i.counts);
  const a = i.assessment;
  return (
    <li>
      <div className="clm-h">
        <b>{i.claim}</b>
        {i.title === null ? null : <span>{i.title}</span>}
        {a === null ? null : a.unfounded ? (
          <span className="chip sm" title={`지난 판단은 「${STANDING_LABELS[a.standing]}」이지만, 받치던 기록이 남아 있지 않습니다.`}>
            다시 점검 필요
          </span>
        ) : (
          <span className={`chip sm st-${a.standing.toLowerCase()}`}>{STANDING_LABELS[a.standing]}</span>
        )}
      </div>
      <p className="clm-counts">
        {counts.length === 0 ? (
          <span className="muted">뒷받침하거나 어긋나는 선행연구 없음</span>
        ) : (
          counts.map((c) => <span key={c.stance}>{c.text}</span>)
        )}
      </p>
      {a === null ? null : (
        <>
          {a.unfounded ? <p className="hint clm-stale">아래는 지난 점검의 판단입니다. 받치던 기록이 다시 비교하면서 빠졌습니다.</p> : null}
          <LongText text={a.summary} lines={4} />
          {a.papers.length === 0 ? null : (
            <div className="chips">
              {a.papers.map((r) => (
                <AppLink key={r.id} href={`/literature?tab=compare&ref=${r.id}`} className="chip sm" title={r.title}>
                  <span>{r.title}</span>
                </AppLink>
              ))}
            </div>
          )}
          {a.proposal === null ? null : (
            <div className="clm-next">
              <b>{a.proposal.title}</b>
              <LongText text={a.proposal.brief} lines={3} />
              <div className="row">
                {a.proposal.route === 'TEAM' && team ? (
                  <button type="button" className="btn sm" onClick={onHand}>
                    진행하기
                  </button>
                ) : (
                  <AppLink href={newExperimentHref(proposalIdea(i, a.proposal))} className="btn sm" title="새 실험 창에 미리 채웁니다">
                    <Flask size={12} /> 실험으로
                  </AppLink>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** 할 일을 고쳐 시작하는 창. 핵심 주장이나 범위를 바꾸는 일은 승인 카드로 다시 묻는다. */
function HandModal({
  projectId,
  item,
  onClose,
}: {
  readonly projectId: number;
  readonly item: ClaimCheckItem;
  readonly onClose: () => void;
}) {
  const [text, setText] = useState(proposalIdea(item, item.assessment?.proposal ?? { title: '', brief: '' }));
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api.harness.say(projectId, text.trim());
      onClose();
      toast('작업을 요청했습니다.', 'ok');
      navigate(hrefOf('chat'));
    } catch (e) {
      toast(errorText(e), 'err');
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="제안 진행하기"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn primary" disabled={busy || text.trim() === ''} onClick={() => void send()}>
            시작
          </button>
        </>
      }
    >
      <label className="lb" htmlFor="clm-hand">
        할 일
      </label>
      <textarea id="clm-hand" className="in" rows={8} value={text} onChange={(e) => setText(e.target.value)} data-autofocus />
      <p className="hint">핵심 주장, 판정 기준, 범위를 바꾸는 일은 진행하기 전에 승인을 요청합니다.</p>
    </Modal>
  );
}
