import {
  SUBMISSION_RESULT_LABELS,
  SUBMISSION_RESULTS,
  type SubmissionResult,
  type SubmissionView,
  type SubmitVersion,
  type VenueView,
} from '@api/submission.ts';
import { type ReactNode, useState } from 'react';

import { Modal } from '../../ui/Modal.tsx';

export interface VenueInput {
  readonly name: string;
  readonly url: string;
  readonly notice: string;
  readonly deadline?: string | null;
}

/** 저장이 끝나면 닫히는 창. 실패하면 적은 것을 두고 남는다. */
export function FormModal(p: {
  readonly title: string;
  readonly ok: string;
  readonly ready: boolean;
  readonly onClose: () => void;
  readonly onOk: () => Promise<boolean>;
  readonly remove?: { readonly label: string; readonly run: () => Promise<boolean> } | null;
  readonly children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<boolean>) => {
    setBusy(true);
    if (await work()) {
      p.onClose();
    } else {
      setBusy(false);
    }
  };
  const { remove } = p;
  return (
    <Modal
      open
      onClose={p.onClose}
      title={p.title}
      footer={
        <>
          {remove === undefined || remove === null ? null : (
            <>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run(remove.run)}>
                {remove.label}
              </button>
              <span className="sp" />
            </>
          )}
          <button type="button" className="btn" onClick={p.onClose}>
            취소
          </button>
          <button type="button" className="btn primary" disabled={busy || !p.ready} onClick={() => void run(p.onOk)}>
            {p.ok}
          </button>
        </>
      }
    >
      {p.children}
    </Modal>
  );
}

export function VenueModal({
  v,
  onClose,
  onSave,
  onRemove = null,
}: {
  readonly v: VenueView | null;
  readonly onClose: () => void;
  readonly onSave: (input: VenueInput) => Promise<boolean>;
  readonly onRemove?: (() => Promise<boolean>) | null;
}) {
  const [name, setName] = useState(v?.name ?? '');
  const [url, setUrl] = useState(v?.url ?? '');
  const [notice, setNotice] = useState(v?.notice ?? '');
  const [deadline, setDeadline] = useState(v?.deadline ?? '');
  // 고치지 않은 마감일을 보내면 직접 입력한 것이 된다
  const moved = v !== null && deadline !== (v.deadline ?? '');
  return (
    <FormModal
      title={v === null ? '투고처 추가' : '투고처 수정'}
      ok={v === null ? '추가' : '저장'}
      ready={name.trim() !== '' && (url.trim() !== '' || notice.trim() !== '')}
      onClose={onClose}
      onOk={() => onSave({ name, url, notice, ...(moved ? { deadline: deadline === '' ? null : deadline } : {}) })}
      remove={onRemove === null ? null : { label: '삭제', run: onRemove }}
    >
      <label className="field">
        <span>이름</span>
        <input className="in" data-autofocus value={name} placeholder="예: 2027 춘계 학술대회" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>공고 주소</span>
        <input className="in" type="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
      </label>
      {v === null ? null : (
        <label className="field">
          <span>마감일</span>
          <input className="in" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>공고 내용(선택)</span>
        <textarea className="in" rows={5} value={notice} onChange={(e) => setNotice(e.target.value)} />
      </label>
      <p className="tm-note">
        로그인이 필요하거나 파일로만 있는 공고는 내용을 붙여 넣어 주세요. 주소나 내용을 바꾸면 규정을 다시 확인합니다.
      </p>
    </FormModal>
  );
}

export function SentModal({
  v,
  versions,
  others,
  today,
  onClose,
  onSave,
}: {
  readonly v: VenueView;
  readonly versions: readonly SubmitVersion[];
  /** 같은 연구를 심사하고 있는 다른 투고처. */
  readonly others: readonly string[];
  readonly today: string;
  readonly onClose: () => void;
  readonly onSave: (input: { versionId: number; on: string; known: boolean }) => Promise<boolean>;
}) {
  const [versionId, setVersion] = useState(versions[0]?.id ?? 0);
  const [on, setOn] = useState(today);
  const [known, setKnown] = useState(false);
  return (
    <FormModal
      title={`${v.name} 제출 기록`}
      ok="저장"
      ready={on !== '' && (others.length === 0 || known)}
      onClose={onClose}
      onOk={() => onSave({ versionId, on, known })}
    >
      <label className="field">
        <span>제출한 투고본</span>
        <select className="in" value={versionId} onChange={(e) => setVersion(Number(e.target.value))}>
          {versions.map((x) => (
            <option key={x.id} value={x.id}>
              투고본 {x.no}: {x.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>제출한 날</span>
        <input className="in" type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} />
      </label>
      {others.length === 0 ? null : (
        <>
          <p className="sd-gaps sb-warn">
            {others.join(', ')}에서 심사 중입니다. 같은 원고를 여러 곳에 투고하는 것은 대부분 금지되어 있습니다.
          </p>
          <label className="sb-check">
            <input type="checkbox" checked={known} onChange={(e) => setKnown(e.target.checked)} /> 두 투고처의 규정을 확인했습니다
          </label>
        </>
      )}
    </FormModal>
  );
}

export function ResultModal({
  s,
  deadline,
  today,
  onClose,
  onSave,
  onRemove,
}: {
  readonly s: SubmissionView;
  /** 투고처의 지금 마감일. */
  readonly deadline: string | null;
  readonly today: string;
  readonly onClose: () => void;
  readonly onSave: (input: { result: SubmissionResult | null; on: string; note: string; dueOn: string }) => Promise<boolean>;
  readonly onRemove: () => Promise<boolean>;
}) {
  const [result, setResult] = useState<SubmissionResult | null>(s.result);
  const [on, setOn] = useState(s.decidedOn ?? today);
  const [note, setNote] = useState(s.note);
  // 결과를 받기 전의 마감일은 첫 투고의 것이라 채우지 않는다
  const [dueOn, setDue] = useState(s.result === 'REVISION' && deadline !== null && deadline >= (s.decidedOn ?? today) ? deadline : '');
  return (
    <FormModal
      title="투고 결과"
      ok="저장"
      ready={on !== ''}
      onClose={onClose}
      onOk={() => onSave({ result, on, note, dueOn })}
      remove={{ label: '기록 삭제', run: onRemove }}
    >
      <label className="field">
        <span>결과</span>
        <select className="in" value={result ?? ''} onChange={(e) => setResult((e.target.value || null) as SubmissionResult | null)}>
          <option value="">심사 중</option>
          {SUBMISSION_RESULTS.map((r) => (
            <option key={r} value={r}>
              {SUBMISSION_RESULT_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>결과를 받은 날</span>
        <input className="in" type="date" min={s.on} max={today} value={on} onChange={(e) => setOn(e.target.value)} />
      </label>
      {result === 'REVISION' ? (
        <label className="field">
          <span>수정 기한(선택)</span>
          <input className="in" type="date" min={on} value={dueOn} onChange={(e) => setDue(e.target.value)} />
        </label>
      ) : null}
      <label className="field">
        <span>메모(선택)</span>
        <textarea className="in" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {s.review === null ? null : <p className="tm-note">기록을 삭제하면 심사 의견과 답변도 함께 삭제됩니다.</p>}
    </FormModal>
  );
}
