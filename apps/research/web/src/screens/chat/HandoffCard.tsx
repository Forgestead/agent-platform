import type { HandoffView, HarnessStatusView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 답 안의 맡기기 제안. Claude 는 제안만 하고, 사람이 「맡기기」를 눌러야 연구팀이 시작한다. 맡길 내용은 보내기 전에 고칠 수 있다.
 * 답한 제안은 다시 물어보지 않는다: 맡긴 내용이나 「대화로 이어 갑니다」만 남는다.
 */
export function HandoffCard({
  projectId,
  h,
  team,
  onChange,
}: {
  readonly projectId: number;
  readonly h: HandoffView;
  readonly team: HarnessStatusView | null;
  readonly onChange: (h: HandoffView) => void;
}) {
  const [text, setText] = useState(h.brief);
  const [busy, setBusy] = useState(false);
  const id = `handoff-${h.id}`;
  const answer = async (accept: boolean) => {
    setBusy(true);
    try {
      onChange(await api.harness.answerHandoff(projectId, h.id, accept, accept ? text.trim() : ''));
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  if (h.state === 'KEPT') {
    return <p className="hint tm-kept">「{h.title}」은 맡기지 않고 대화로 이어 갑니다.</p>;
  }
  if (h.state === 'SENT') {
    return (
      <section className="tm-hand sent" aria-label={`연구팀에 맡김: ${h.title}`}>
        <div>
          <span className="chip sm accent">연구팀에 맡김</span> 이 대화의 내용을 함께 전달했습니다.
        </div>
        <LongText text={h.sentText ?? h.brief} lines={3} />
      </section>
    );
  }
  const off = team !== null && !team.enabled;
  return (
    <section className="tm-hand" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>이 일은 연구팀에 맡길까요?</h3>
      <p>{h.reason}</p>
      <label className="lb" htmlFor={id}>
        맡길 내용
      </label>
      <textarea id={id} className="in" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      {off ? (
        <p className="hint">
          {team.reason} {team.governance ? null : <AppLink href={hrefOf('start')}>연구 방향 정하기</AppLink>}
        </p>
      ) : (
        <p className="hint">이 대화에서 정한 내용도 함께 전달합니다.</p>
      )}
      <div className="row">
        <button
          type="button"
          className="btn sm primary"
          disabled={busy || off || team === null || text.trim() === ''}
          onClick={() => void answer(true)}
        >
          맡기기
        </button>
        <button type="button" className="btn sm" disabled={busy} onClick={() => void answer(false)}>
          여기서 계속하기
        </button>
      </div>
    </section>
  );
}
