import { COMMENT_STATE_LABELS, type CommentView, type ReviewBoard } from '@api/review.ts';
import type { SubmissionView } from '@api/submission.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { AppLink, Skeleton } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';
import { canDraft, cautions, COMMENT_TONE, commentsText } from './reviews.ts';
import { FormModal } from './SubmitModals.tsx';

type Change = (work: () => Promise<ReviewBoard>, done?: string) => Promise<boolean>;

/** 투고 하나의 심사 의견: 심사평을 의견별로 나누고, 의견마다 작업, 수정한 문장, 답변을 잇는다. 답변서는 사람이 보낸다. */
export function Reviews({ projectId, s, locked }: { readonly projectId: number; readonly s: SubmissionView; readonly locked: boolean }) {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<'letter' | CommentView | null>(null);
  const res = useResource(`review:${projectId}:${s.id}`, (signal) => api.review.board(projectId, s.id, signal), {
    projectId,
    kinds: ['h-submission', 'h-paper', 'h-task'],
    delay: 400,
  });
  const b = res.data;
  if (b === null) {
    return res.error === null ? <Skeleton lines={3} /> : <div className="form-err">{res.error}</div>;
  }
  const change: Change = async (work, done) => {
    setBusy(true);
    try {
      const next = await work();
      res.mutate(() => next);
      if (done !== undefined) {
        toast(done, 'ok');
      }
      return true;
    } catch (e) {
      toast(errorText(e), 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const reading = b.reading === 'RUNNING';
  const answering = b.answering === 'RUNNING';
  const off = locked || busy;
  const save = (c: CommentView, answer: string, confirmed: boolean) =>
    change(() => api.review.answer(projectId, c.id, { answer, confirmed }));
  return (
    <>
      <h3 className="sub-h">
        심사 의견
        <span className="sp" />
        {b.comments.length === 0 ? null : (
          <>
            <a className="btn xs ghost" href={appUrl(api.review.letterUrl(projectId, s.id))} download>
              답변서 다운로드
            </a>
            <button
              type="button"
              className="btn xs"
              disabled={off || !canDraft(b)}
              onClick={() => void change(() => api.review.draft(projectId, s.id), '답변 초안을 요청했습니다.')}
            >
              {answering ? <span className="spin" aria-hidden="true" /> : null}
              {answering ? '답변 작성 중' : '답변 초안 작성'}
            </button>
          </>
        )}
        <button type="button" className="btn xs" disabled={off || reading || answering} onClick={() => setAsk('letter')}>
          {reading ? <span className="spin" aria-hidden="true" /> : null}
          {reading ? '심사평 정리 중' : b.letter === '' ? '심사평 입력' : '심사평 수정'}
        </button>
      </h3>
      {b.letter === '' ? (
        <p className="tm-note">심사평을 붙여 넣으면 의견별로 나누고, 의견마다 작업과 수정한 문장, 답변을 연결합니다.</p>
      ) : null}
      {b.reading === 'FAILED' ? <p className="form-err">심사평을 정리하지 못했습니다. 「심사평 수정」에서 다시 저장해 주세요.</p> : null}
      {b.answering === 'FAILED' ? <p className="form-err">답변 초안을 끝내지 못했습니다. 다시 작성할 수 있습니다.</p> : null}
      {b.leftover.length === 0 ? null : (
        <>
          <p className="tm-note">의견에 넣지 못한 글이 있습니다. 답할 내용이 있는지 확인해 주세요.</p>
          <ul className="sd-gaps" aria-label="의견에 넣지 못한 글">
            {b.leftover.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </>
      )}
      {b.comments.length === 0 ? null : (
        <>
          <p className="tm-note">{commentsText(b.comments)} 답변은 확인한 뒤 투고 시스템에서 직접 제출해 주세요.</p>
          <ul className="pp-list" aria-label="심사 의견">
            {b.comments.map((c) => (
              <Item
                key={c.id}
                c={c}
                off={off || answering}
                onEdit={() => setAsk(c)}
                onConfirm={(confirmed) => void save(c, c.answer, confirmed)}
              />
            ))}
          </ul>
        </>
      )}
      {ask === 'letter' ? (
        <LetterModal
          letter={b.letter}
          onClose={() => setAsk(null)}
          onSave={(letter) => change(() => api.review.receive(projectId, s.id, letter), '심사평을 저장했습니다. 의견별로 나누고 있습니다.')}
        />
      ) : null}
      {ask !== null && typeof ask === 'object' ? (
        <AnswerModal c={ask} onClose={() => setAsk(null)} onSave={(answer) => save(ask, answer, false)} />
      ) : null}
    </>
  );
}

function Item({
  c,
  off,
  onEdit,
  onConfirm,
}: {
  readonly c: CommentView;
  readonly off: boolean;
  readonly onEdit: () => void;
  readonly onConfirm: (confirmed: boolean) => void;
}) {
  const warn = cautions(c);
  const confirmed = c.state === 'CONFIRMED';
  return (
    <li>
      <span className={`badge ${COMMENT_TONE[c.state]}`}>{COMMENT_STATE_LABELS[c.state]}</span>
      <div>
        <p>
          <b>
            {c.no}. {c.ask}
          </b>
        </p>
        <blockquote className="pp-quote rv-text">
          {c.quote}
          <cite>
            {c.reviewer}
            {c.major ? ', 중요한 의견' : ''}
          </cite>
        </blockquote>
        {c.tasks.length === 0 ? null : (
          <div className="pp-note">
            {c.tasks.map((t) => (
              <div key={t.id}>
                작업: <AppLink href={`/?task=${t.id}`}>{t.title}</AppLink> ({t.progress.label})
              </div>
            ))}
          </div>
        )}
        {c.answer === '' ? null : <p className="rv-answer rv-text">{c.answer}</p>}
        {c.changes.length === 0 ? null : (
          <details className="fold">
            <summary>수정한 문장 {c.changes.length}개</summary>
            <ul className="fold-body rv-changes">
              {c.changes.map((x) => (
                <li key={x.digest}>
                  {x.text} <span className="hint">{x.section === '' ? x.path : x.section}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {warn.length === 0 ? null : (
          <ul className="sd-gaps">
            {warn.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        <div className="rv-do">
          <button type="button" className="btn xs" disabled={off} onClick={onEdit}>
            {c.answer === '' ? '답변 작성' : '답변 수정'}
          </button>
          {c.answer === '' ? null : (
            <button
              type="button"
              className={`btn xs ${confirmed ? 'ghost' : 'primary'}`}
              disabled={off}
              onClick={() => onConfirm(!confirmed)}
            >
              {confirmed ? '확인 취소' : '답변 확인'}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function LetterModal({
  letter,
  onClose,
  onSave,
}: {
  readonly letter: string;
  readonly onClose: () => void;
  readonly onSave: (letter: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(letter);
  return (
    <FormModal title="심사평" ok="저장" ready={text.trim() !== ''} onClose={onClose} onOk={() => onSave(text)}>
      <label className="field">
        <span>심사평 전체</span>
        <textarea className="in" rows={12} data-autofocus value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="tm-note">
        받은 심사평을 고치지 말고 그대로 붙여 넣어 주세요. 심사평은 이 PC에만 저장하고 연구 저장소에 올리지 않습니다.
        {letter === '' ? '' : ' 다시 저장하면 의견을 새로 나누며, 문장이 같은 의견의 작업과 답변은 유지합니다.'}
      </p>
    </FormModal>
  );
}

function AnswerModal({
  c,
  onClose,
  onSave,
}: {
  readonly c: CommentView;
  readonly onClose: () => void;
  readonly onSave: (answer: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(c.answer);
  return (
    <FormModal title={`의견 ${c.no} 답변`} ok="저장" ready={text !== c.answer} onClose={onClose} onOk={() => onSave(text)}>
      <blockquote className="pp-quote rv-text">{c.quote}</blockquote>
      <label className="field">
        <span>답변</span>
        <textarea className="in" rows={8} data-autofocus value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="tm-note">답변을 지우고 저장하면 「답변 초안 작성」이 이 의견의 답변을 다시 작성합니다.</p>
    </FormModal>
  );
}
