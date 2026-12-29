import { CLOSE_LABELS, CLOSE_REASONS, type CloseReason } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { useId, useState } from 'react';

import { api, errorText } from '../lib/api.ts';
import { shortDate } from '../lib/format.ts';
import { app } from '../lib/store.ts';
import { toast } from '../ui/toast.tsx';
import { openDialog } from './dialogs.ts';

const HINTS: Readonly<Record<CloseReason, string>> = {
  SUBMITTED: '논문을 제출해 더 진행할 일이 없습니다.',
  DROPPED: '이 주제를 더 진행하지 않습니다.',
};

/** 연구 설정의 「연구 닫기」. 이유를 고르고 닫는다. 기록은 그대로 남아 언제든 다시 연다. */
export function CloseStudy({ project }: { readonly project: ProjectView }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [as, setAs] = useState<CloseReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const close = async () => {
    if (as === null) {
      return;
    }
    setBusy(true);
    try {
      app.putProject(await api.projects.close(project.id, as, note));
      void app.loadActive();
      toast('연구를 닫았습니다. 기록은 그대로 볼 수 있습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="field cs">
      <div className="row">
        <div>
          <b>연구 닫기</b>
          <div className="hint">
            투고했거나 더 진행하지 않는 연구를 닫습니다. 진행 중인 작업과 실험을 멈추고, 기록은 읽을 수만 있게 남깁니다. 언제든 다시 열 수
            있습니다.
          </div>
        </div>
        <span className="sp" />
        {open ? null : (
          <button type="button" className="btn sm" onClick={() => setOpen(true)}>
            연구 닫기
          </button>
        )}
      </div>
      {open ? (
        <>
          <fieldset className="tm-opts">
            <legend className="sr-only">닫는 이유</legend>
            {CLOSE_REASONS.map((r) => (
              <label key={r}>
                <input type="radio" name={`${uid}-as`} checked={as === r} onChange={() => setAs(r)} />
                <span>
                  <b>{CLOSE_LABELS[r]}</b>
                  <span className="muted">{HINTS[r]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="lb" htmlFor={`${uid}-note`}>
            메모(선택)
          </label>
          <input
            id={`${uid}-note`}
            className="in sm"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder="투고한 곳이나 그만둔 이유"
          />
          <div className="row">
            <span className="sp" />
            <button type="button" className="btn sm" disabled={busy} onClick={() => setOpen(false)}>
              취소
            </button>
            <button type="button" className="btn sm primary" disabled={busy || as === null} onClick={() => void close()}>
              닫기
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

export async function reopenStudy(project: ProjectView): Promise<void> {
  try {
    app.putProject(await api.projects.reopen(project.id));
    toast('연구를 다시 열었습니다. 자동 진행은 현황에서 재개하세요.', 'ok');
  } catch (e) {
    toast(errorText(e), 'err');
  }
}

/** 닫은 연구 화면 위의 띠. */
export function ClosedBand({ project }: { readonly project: ProjectView }) {
  const { closed } = project;
  if (closed === null) {
    return null;
  }
  return (
    <div className="closed-band" role="status">
      <span>
        <b>닫은 연구입니다</b> ({CLOSE_LABELS[closed.as]}, {shortDate(closed.at)}). 기록을 읽을 수만 있습니다.
        {closed.note === '' ? null : <span className="muted"> {closed.note}</span>}
      </span>
      <button type="button" className="btn xs" onClick={() => void reopenStudy(project)}>
        다시 열기
      </button>
      <button type="button" className="btn xs primary" onClick={() => openDialog('next-study')}>
        다음 연구 시작
      </button>
    </div>
  );
}
