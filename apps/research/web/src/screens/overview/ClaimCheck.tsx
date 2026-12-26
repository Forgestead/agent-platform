import type { ClaimCheckItem, ClaimCheckView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { hrefOf, navigate } from '../../lib/router.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { Flask } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { newExperimentHref } from '../experiments/next-idea.ts';
import { proposalIdea } from './claim-check.ts';

/** 연구 지도에서 편 줄: 방향 점검의 판단, 근거로 삼은 논문, 다음에 할 일의 제안. */
export function ClaimBody({
  i,
  team,
  onHand,
}: {
  readonly i: ClaimCheckItem | null;
  readonly team: boolean;
  readonly onHand: (i: ClaimCheckItem) => void;
}) {
  const a = i?.assessment ?? null;
  if (i === null || a === null) {
    return (
      <p className="hint">{i === null ? '선행연구를 비교하면 이 주장의 방향을 점검할 수 있습니다.' : '아직 방향을 점검하지 않았습니다.'}</p>
    );
  }
  return (
    <>
      {a.unfounded ? <p className="hint clm-stale">아래는 지난 점검의 판단입니다. 받치던 기록이 다시 비교하면서 빠졌습니다.</p> : null}
      <LongText text={a.summary} lines={6} />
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
          <LongText text={a.proposal.brief} lines={4} />
          <div className="row">
            {a.proposal.route === 'TEAM' && team ? (
              <button type="button" className="btn sm" onClick={() => onHand(i)}>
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
  );
}

/** 할 일을 고쳐 시작하는 창. 핵심 주장이나 범위를 바꾸는 일은 승인 카드로 다시 묻는다. */
export function HandModal({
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

/** 주장의 쉬운 이름과 한 줄 뜻을 고치는 창. 고친 것은 방향을 다시 점검해도 남는다. */
export function NameModal({
  projectId,
  item,
  onSaved,
  onClose,
}: {
  readonly projectId: number;
  readonly item: ClaimCheckItem;
  readonly onSaved: (next: ClaimCheckView) => void;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(item.name?.name ?? '');
  const [meaning, setMeaning] = useState(item.name?.meaning ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await api.renameClaim(projectId, item.claim, name.trim(), meaning.trim()));
      toast('이름을 수정했습니다.', 'ok');
      onClose();
    } catch (e) {
      toast(errorText(e), 'err');
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`주장 이름 수정(${item.claim})`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn primary" disabled={busy || name.trim() === ''} onClick={() => void save()}>
            저장
          </button>
        </>
      }
    >
      {item.title === null ? null : <p className="hint">주장 원문: {item.title}</p>}
      <label className="lb" htmlFor="clm-name">
        이름
      </label>
      <input id="clm-name" className="in" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
      <label className="lb" htmlFor="clm-mean">
        한 줄 뜻
      </label>
      <input id="clm-mean" className="in" maxLength={50} value={meaning} onChange={(e) => setMeaning(e.target.value)} />
      <p className="hint">화면에 보이는 이름만 바뀝니다. 기준 문서의 주장 문장은 그대로입니다.</p>
    </Modal>
  );
}
