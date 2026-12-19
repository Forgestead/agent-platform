import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { app } from '../../lib/store.ts';
import { Flask } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 「새 실험」 창: 아이디어를 적으면 계획 작업을 접수한다. 주소(`/experiments?new=1`)로 열리고, `idea` 가 있으면 미리 채운다
 * (「이어서 새 실험」, 비교의 「실험으로」). 미리 채운 글도 사람이 「계획 세우기」를 눌러야 접수된다.
 */
export function NewExperiment({
  projectId,
  open,
  idea,
  onClose,
}: {
  readonly projectId: number;
  readonly open: boolean;
  /** 미리 채울 글(없으면 빈 글). */
  readonly idea: string;
  readonly onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="새 실험">
      {/* 미리 채울 글이 바뀌면 칸을 새로 채운다 */}
      <NewExperimentForm key={idea} projectId={projectId} initial={idea} onClose={onClose} />
    </Modal>
  );
}

function NewExperimentForm({
  projectId,
  initial,
  onClose,
}: {
  readonly projectId: number;
  readonly initial: string;
  readonly onClose: () => void;
}) {
  const [idea, setIdea] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (idea.trim() === '') {
      setErr('실험 아이디어를 적어 주세요.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await api.experiments.create(projectId, idea.trim());
      void app.loadActive();
      onClose();
      toast('실험 계획을 접수했습니다. Claude 가 계획을 세우면 목록에 카드가 생깁니다. 계획을 보고 승인하세요.', 'ok');
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label className="lb" htmlFor="exp-idea">
        확인하고 싶은 아이디어
      </label>
      <textarea
        id="exp-idea"
        className="in"
        rows={initial === '' ? 5 : 7}
        value={idea}
        onChange={(e) => setIdea(e.target.value)}
        placeholder="예: 학습률을 1e-3 에서 3e-4 로 낮추면 검증 정확도가 오르는지, 작은 데이터 일부로 빠르게 확인"
        data-autofocus
      />
      {initial === '' ? null : (
        <div className="hint idea-from">
          주소로 받아 미리 채운 글입니다. 내용을 확인하고, 다음에 무엇을 확인할지 덧붙이거나 고친 뒤 계획을 세우세요.
        </div>
      )}
      <div className="hint">
        Claude 가 작고 빨리 끝나는 실험 하나로 계획을 세웁니다(아직 실행하지 않습니다). 계획을 보고 승인하거나 피드백으로 고치게 할 수
        있습니다.
      </div>
      {err === '' ? null : (
        <div className="form-err" role="alert">
          {err}
        </div>
      )}
      <div className="dlg-actions">
        <button type="button" className="btn" onClick={onClose}>
          취소
        </button>
        <button type="submit" className="btn primary" disabled={busy || idea.trim() === ''}>
          {busy ? <span className="spin" aria-hidden="true" /> : <Flask size={14} />} 계획 세우기
        </button>
      </div>
    </form>
  );
}
