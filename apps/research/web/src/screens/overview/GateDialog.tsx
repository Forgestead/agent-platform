import { type ApprovalView, GATE_KINDS } from '@api/harness.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf, navigate } from '../../lib/router.ts';
import { AppLink } from '../../ui/bits.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';

/** 관문(핵심 주장, 판정 기준, 범위, 결과 확정)의 확인 자료 단추와 창. 제안한 에이전트가 아니라 점검 에이전트가 쓴 것이다. */
export function GateBrief({ projectId, a }: { readonly projectId: number; readonly a: ApprovalView }) {
  const [open, setOpen] = useState(false);
  if (!GATE_KINDS.includes(a.kind)) {
    return null;
  }
  const make = async () => {
    try {
      await api.harness.brief(projectId, a.id);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  if (a.briefState === 'WRITING') {
    return (
      <span className="gate-wait" role="status">
        <span className="spin" aria-hidden="true" /> 확인 자료를 준비하고 있습니다
      </span>
    );
  }
  if (a.briefState !== 'READY' || a.brief === null) {
    return (
      <button type="button" className="btn xs" onClick={() => void make()}>
        {a.briefState === 'FAILED' ? '확인 자료 다시 만들기' : '확인 자료 만들기'}
      </button>
    );
  }
  return (
    <>
      <button type="button" className="btn xs" onClick={() => setOpen(true)}>
        확인 자료 보기
      </button>
      {open ? <GateDialog projectId={projectId} a={a} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function GateDialog({ projectId, a, onClose }: { readonly projectId: number; readonly a: ApprovalView; readonly onClose: () => void }) {
  const checks = useResource(`h-checks:${projectId}:${a.id}`, (signal) => api.harness.checks(projectId, a.id, signal), { projectId });
  const b = a.brief;
  if (b === null) {
    return null;
  }
  const ask = () => {
    onClose();
    navigate(hrefOf('chat', { ask: `「${a.title}」 결정에 대해 묻습니다. ` }));
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={a.title}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={ask}>
            대화에서 묻기
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={onClose}>
            닫기
          </button>
        </>
      }
    >
      <div className="gate">
        <h3>무엇을 정하나요</h3>
        <p>{b.plain}</p>
        <h3>왜 지금 정하나요</h3>
        <p>{b.why}</p>
        {b.figure === null ? null : (
          <figure>
            <img src={appUrl(`/api/projects/${projectId}/file?path=${encodeURIComponent(b.figure)}`)} alt={`핵심 그림 ${b.figure}`} />
            <figcaption className="mono">{b.figure}</figcaption>
          </figure>
        )}
        <h3>가장 약한 점</h3>
        <p>{b.weakest}</p>
        <h3>심사자가 물을 만한 것</h3>
        <ul>
          {b.questions.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        {(checks.data ?? []).length === 0 ? null : (
          <>
            <h3>독립 검증 의견</h3>
            <ul className="gate-checks">
              {checks.data?.map((c) => (
                <li key={c.taskId}>
                  <AppLink href={`/?task=${c.taskId}`}>{c.title}</AppLink>{' '}
                  <CheckBadge label={c.verdict === 'pass' ? '검증 통과' : '문제 있음'} tone={c.verdict === 'pass' ? 'ok' : 'bad'} />
                  <div className="muted">{c.summary}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {b.sources.length === 0 ? null : (
          <>
            <h3>원본 자료</h3>
            <ul>
              {b.sources.map((s) => (
                <li key={s.path}>
                  <AppLink href={hrefOf('chat', { file: s.path })}>{s.label}</AppLink> <span className="mono muted">{s.path}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
