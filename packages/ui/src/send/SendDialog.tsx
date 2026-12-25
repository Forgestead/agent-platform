import {
  type Received,
  type Receiver,
  TRANSFER_BODY_MAX,
  TRANSFER_FILES_MAX,
  TRANSFER_TITLE_MAX,
  type TransferKind,
} from '@forgestead/contract/transfer.ts';
import { useEffect, useId, useRef, useState } from 'react';

import { Close } from '../icons.tsx';
import { type Draft, type Figure, send } from './send.ts';

const NOTES: Readonly<Record<TransferKind, string>> = {
  issue: '이슈 후보로 추가합니다. 개발 플랫폼에서 등록하기 전에는 GitHub에 올라가지 않습니다.',
  video: '영상 프로젝트를 새로 만들어 내용은 설명으로, 그림은 자료로 넣습니다. 그림은 Claude가 바로 분석합니다.',
};

export interface SendDialogProps {
  readonly kind: TransferKind;
  readonly title: string;
  readonly receivers: readonly Receiver[];
  readonly start: { readonly draft: Draft } | { readonly error: string };
  readonly onClose: () => void;
}

/** 보내기 창: 받을 곳, 제목, 내용, 그림을 확인하고 보낸다. 보낸 뒤에는 받은 화면으로 가는 링크를 보인다. */
export function SendDialog({ kind, title, receivers, start, onClose }: SendDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="send-dlg" aria-labelledby={`${id}-h`} onClose={onClose}>
      <header>
        <h2 id={`${id}-h`}>{title}</h2>
        <button type="button" className="icon-btn" aria-label="창 닫기" onClick={() => ref.current?.close()}>
          <Close />
        </button>
      </header>
      {'error' in start ? (
        <div className="callout err" role="alert">
          보낼 내용을 불러오지 못했습니다: {start.error}
        </div>
      ) : (
        <SendForm kind={kind} receivers={receivers} draft={start.draft} onCancel={() => ref.current?.close()} />
      )}
    </dialog>
  );
}

function SendForm({
  kind,
  receivers,
  draft,
  onCancel,
}: {
  readonly kind: TransferKind;
  readonly receivers: readonly Receiver[];
  readonly draft: Draft;
  readonly onCancel: () => void;
}) {
  const id = useId();
  const figures = draft.figures ?? [];
  const [toId, setToId] = useState(receivers[0]?.id ?? '');
  const to = receivers.find((r) => r.id === toId) ?? receivers[0];
  const places = to?.places ?? null;
  // 고를 것이 하나뿐이면 골라 둔다. 여럿이면 잘못 보내지 않게 비워 둔다
  const [picked, setPicked] = useState('');
  const place = places?.length === 1 ? places[0]! : picked;
  const [title, setTitle] = useState(draft.title.slice(0, TRANSFER_TITLE_MAX));
  const [body, setBody] = useState(draft.body.slice(0, TRANSFER_BODY_MAX));
  const [chosen, setChosen] = useState<ReadonlySet<Figure>>(new Set(figures.slice(0, TRANSFER_FILES_MAX)));
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Received | null>(null);
  if (to === undefined) {
    return null;
  }

  const submit = async () => {
    setBusy(true);
    setAnswer(null);
    try {
      const data = { kind, title, body, place: places === null ? null : place, from: draft.from.slice(0, TRANSFER_TITLE_MAX) };
      setAnswer(
        await send(
          to,
          data,
          figures.filter((f) => chosen.has(f)),
        ),
      );
    } catch {
      setAnswer({ ok: false, result: `${to.label} 플랫폼에 연결할 수 없습니다. 실행 중인지 확인하세요.` });
    } finally {
      setBusy(false);
    }
  };

  if (answer?.ok === true) {
    return (
      <>
        <div className="callout info" role="status">
          {answer.result}
        </div>
        <footer>
          <button type="button" className="btn" onClick={onCancel}>
            닫기
          </button>
          <a className="btn primary" href={answer.href}>
            {to.label}에서 열기
          </a>
        </footer>
      </>
    );
  }
  const ready = to.blocked === null && title.trim() !== '' && body.trim() !== '' && (places === null || places.includes(place));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="hint">{NOTES[kind]}</p>
      {receivers.length > 1 ? (
        <label>
          받을 플랫폼
          <select className="in" value={to.id} onChange={(e) => setToId(e.target.value)}>
            {receivers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {to.blocked === null ? null : <div className="callout warn">{to.blocked}</div>}
      {places === null || places.length === 0 ? null : (
        <label>
          대상 프로젝트
          <select className="in" value={place} onChange={(e) => setPicked(e.target.value)}>
            <option value="">선택</option>
            {places.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        제목
        <input className="in" value={title} maxLength={TRANSFER_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        내용
        <textarea
          className="in"
          rows={kind === 'video' ? 12 : 7}
          value={body}
          maxLength={TRANSFER_BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      {figures.length === 0 ? null : (
        <fieldset aria-describedby={`${id}-n`}>
          <legend>
            그림 {chosen.size}/{figures.length}
          </legend>
          <div className="send-figs">
            {figures.map((f) => (
              <label key={f.url} title={f.name}>
                <input
                  type="checkbox"
                  checked={chosen.has(f)}
                  disabled={!chosen.has(f) && chosen.size >= TRANSFER_FILES_MAX}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) {
                      next.add(f);
                    } else {
                      next.delete(f);
                    }
                    setChosen(next);
                  }}
                />
                <img src={f.url} alt="" loading="lazy" />
                <span>{f.name}</span>
              </label>
            ))}
          </div>
          <p className="hint" id={`${id}-n`}>
            {TRANSFER_FILES_MAX}개까지 보낼 수 있습니다.
          </p>
        </fieldset>
      )}
      {answer === null ? null : (
        <div className="callout err" role="alert">
          {answer.result}
        </div>
      )}
      <footer>
        <button type="button" className="btn" onClick={onCancel}>
          취소
        </button>
        <button type="submit" className="btn primary" disabled={busy || !ready}>
          {busy ? '보내는 중…' : '보내기'}
        </button>
      </footer>
    </form>
  );
}
