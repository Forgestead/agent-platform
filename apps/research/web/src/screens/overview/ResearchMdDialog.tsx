import type { ProjectView, ResearchMdView } from '@api/views.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useLiveMessage } from '../../lib/events.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { closeDialog, useDialog } from '../../shell/dialogs.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Doc, Edit, Sparkle } from '../../ui/icons.tsx';
import { confirmAsk, Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';

const TEMPLATE = `# 연구 개요

## 연구 질문

(이 연구가 답하려는 질문 한 줄)

## 방법

-

## 기여

-
`;

/**
 * 연구 개요(RESEARCH.md) 보기·고치기(현황의 「개요」 단추). 없으면 「Claude 에게 초안 쓰게 하기」나 직접 쓰기.
 * 고치는 중에 닫으려 하면 묻는다. 보는 중에 파일이 바뀌면(Claude 가 고쳤다) 다시 읽는다.
 */
export function ResearchMdDialog({ project }: { readonly project: ProjectView }) {
  const which = useDialog();
  const open = which === 'research-md';
  const [doc, setDoc] = useState<ResearchMdView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const overviewJobs = useActiveOf(project.id, ['OVERVIEW']);

  const load = async () => {
    setErr(null);
    try {
      setDoc(await api.projects.researchMd(project.id));
    } catch (e) {
      setErr(errorText(e));
    }
  };

  useEffect(() => {
    if (open) {
      setDoc(null);
      setEditing(false);
      void load();
    }
  }, [open, project.id]);

  useLiveMessage((m) => {
    if (open && !editing && m.type === 'record' && m.projectId === project.id && m.kind === 'research-md') {
      void load();
    }
  });

  const dirty = editing && doc !== null && draft !== (doc.exists ? doc.text : TEMPLATE);

  const close = async () => {
    if (
      dirty &&
      !(await confirmAsk({
        title: '고친 내용 버리기',
        body: <p>저장하지 않은 고친 내용이 있습니다. 버리고 닫을까요?</p>,
        ok: '버리고 닫기',
        danger: true,
      }))
    ) {
      return;
    }
    closeDialog();
  };

  const save = async () => {
    setBusy(true);
    try {
      setDoc(await api.projects.saveResearchMd(project.id, draft));
      setEditing(false);
      void app.loadProjects();
      toast('RESEARCH.md 를 저장했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const draftByClaude = async () => {
    setBusy(true);
    try {
      await api.submit.overview(project.id);
      void app.loadActive();
      toast('개요 초안 작업을 접수했습니다. Claude 가 폴더를 읽고 RESEARCH.md 를 씁니다. 다 쓰면 여기서 보입니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = () => {
    setDraft(doc?.exists ? doc.text : TEMPLATE);
    setEditing(true);
  };

  const drafting = overviewJobs.length > 0;
  const footer = editing ? (
    <>
      <span className="hint left">「## 연구 질문」 절 아래 첫 줄이 현황의 연구 질문이 됩니다.</span>
      <button type="button" className="btn" onClick={() => setEditing(false)} disabled={busy}>
        취소
      </button>
      <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || !dirty}>
        {busy ? <span className="spin" aria-hidden="true" /> : null}
        저장
      </button>
    </>
  ) : doc?.exists ? (
    <>
      <span className="hint left mono">{project.root}/RESEARCH.md</span>
      <button type="button" className="btn" onClick={startEdit}>
        <Edit /> 고치기
      </button>
    </>
  ) : undefined;

  return (
    <Modal open={open} onClose={() => void close()} title="연구 개요 · RESEARCH.md" wide footer={footer}>
      {err !== null ? (
        <div className="callout err" role="alert">
          <span>RESEARCH.md 를 읽지 못했습니다: {err}</span>
        </div>
      ) : doc === null ? (
        <Skeleton lines={6} />
      ) : editing ? (
        <div className="md-edit">
          <label className="sr-only" htmlFor="rmd-text">
            RESEARCH.md 내용
          </label>
          <textarea
            id="rmd-text"
            className="in mono"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            data-autofocus
          />
        </div>
      ) : doc.exists ? (
        doc.text.trim() === '' ? (
          <div className="hint">RESEARCH.md 가 비어 있습니다. 「고치기」로 채우세요.</div>
        ) : (
          <div className="md md-doc" dangerouslySetInnerHTML={{ __html: mdLite(doc.text) }} />
        )
      ) : (
        <div className="empty">
          <div className="eic">
            <Doc size={20} />
          </div>
          <b>아직 RESEARCH.md 가 없습니다</b>
          <p>
            연구 개요(질문, 방법, 기여)는 문헌 비교와 검색의 기준입니다. Claude 가 폴더의 글과 코드를 읽고 초안을 쓰게 하거나, 직접 쓸 수
            있습니다.
          </p>
          <div className="row wraps" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn primary" onClick={() => void draftByClaude()} disabled={busy || drafting} data-autofocus>
              {drafting ? <span className="spin" aria-hidden="true" /> : <Sparkle />}
              {drafting ? 'Claude 가 초안을 쓰는 중…' : 'Claude 에게 초안 쓰게 하기'}
            </button>
            <button type="button" className="btn" onClick={startEdit}>
              <Edit /> 직접 쓰기
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
