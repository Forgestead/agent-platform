import type { ComparisonsView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../../lib/api.ts';
import { ago } from '../../../lib/format.ts';
import { useResource } from '../../../lib/resource.ts';
import { app, useActiveOf } from '../../../lib/store.ts';
import { AppLink } from '../../../ui/bits.tsx';
import { Check, Doc, Layers, Search, Stop } from '../../../ui/icons.tsx';
import { confirmAsk } from '../../../ui/Modal.tsx';
import { toast } from '../../../ui/toast.tsx';
import { RUN_STEPS, runStep, runText } from './summary.ts';

/** 맨 위 줄: 「선행연구 찾기」와 그 진행(찾기, 추가, 분석, 비교, 원문 검증), 이미 있는 문헌의 비교. */
export function RunBar({ projectId, comps }: { readonly projectId: number; readonly comps: ComparisonsView }) {
  const [busy, setBusy] = useState(false);
  const res = useResource(`literature-run:${projectId}`, (signal) => api.literatureRun.get(projectId, signal), {
    projectId,
    kinds: ['literature-run', 'candidate', 'reference'],
  });
  const compare = useActiveOf(projectId, ['COMPARE'])[0];
  const verifying = useActiveOf(projectId, ['VERIFY']).length;
  const run = res.data?.run ?? null;
  const step = runStep(run);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      res.reload();
      void app.loadActive();
      toast(done, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const start = () => act(() => api.literatureRun.start(projectId), '선행연구 찾기를 요청했습니다. 다른 화면으로 가도 계속됩니다.');
  const stop = () => act(() => api.literatureRun.stop(projectId), '선행연구 찾기를 중단했습니다.');
  const compareNew = () => act(() => api.submit.compare(projectId, true), '비교를 요청했습니다.');
  const verify = () => act(() => api.submit.verify(projectId), '원문 검증을 요청했습니다.');
  const compareAll = async () => {
    const ok = await confirmAsk({
      title: '모두 다시 비교할까요?',
      body: `문헌 ${comps.comparable}편을 모두 다시 비교하고 비교 기준도 새로 정합니다. 지금 비교 기록은 새 내용으로 바뀝니다.`,
      ok: '모두 다시 비교',
    });
    if (ok) {
      await act(() => api.submit.compare(projectId, false), '비교를 요청했습니다.');
    }
  };

  const idle = step === null && compare === undefined;
  const first = comps.items.length === 0;
  return (
    <section className="card lm-run" aria-label="선행연구 찾기">
      <div className="lm-run-t">
        <b>선행연구 찾기</b>
        <span className="hint" role="status">
          {run === null ? '연구 폴더를 읽고 관련 논문을 찾아 서재에 추가한 뒤, 내 연구와 무엇이 같고 다른지 비교합니다.' : runText(run)}
          {run !== null && step === null && run.finishedAt !== null ? <span className="muted"> {ago(run.finishedAt)}</span> : null}
        </span>
        {run?.state === 'FAILED' && run.error !== null ? <span className="hint lm-err">{run.error}</span> : null}
        {run !== null && step === null && run.held > 0 ? (
          <span className="hint">
            실제 논문인지 확인하지 못한 {run.held}편은 추가하지 않고 <AppLink href="/literature?tab=search">검색 탭</AppLink>에 남겨
            두었습니다.
          </span>
        ) : null}
      </div>
      {step === null ? null : (
        <ol className="lm-steps" aria-label="진행 단계">
          {RUN_STEPS.map((name, i) => (
            <li key={name} className={i < step ? 'done' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}>
              <span className="lm-step-n" aria-hidden="true">
                {i < step ? <Check size={11} /> : i === step ? <span className="spin" /> : i + 1}
              </span>
              {name}
            </li>
          ))}
        </ol>
      )}
      <div className="lm-run-a">
        {step === null && compare !== undefined ? (
          <span className="chip run">
            <span className="spin" aria-hidden="true" /> {compare.status === 'RUNNING' ? '비교하는 중' : '비교 대기 중'}
          </span>
        ) : null}
        {step === null && verifying > 0 ? (
          <span className="chip run">
            <span className="spin" aria-hidden="true" /> 원문 검증 중 {verifying}편
          </span>
        ) : null}
        {idle && verifying === 0 && comps.toVerify > 0 ? (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void verify()}
            title="비교한 내용이 원문과 맞는지 다른 Claude가 PDF를 읽고 확인합니다"
          >
            <Doc size={14} /> 원문 검증 {comps.toVerify}편
          </button>
        ) : null}
        {idle && comps.pending > 0 ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void compareNew()}>
            <Layers size={14} /> 새 문헌 {comps.pending}편 비교
          </button>
        ) : null}
        {idle && !first && comps.pending === 0 ? (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void compareAll()}>
            모두 다시 비교
          </button>
        ) : null}
        {step === null ? (
          <button type="button" className="btn primary" disabled={busy || res.data === null} onClick={() => void start()}>
            {busy ? <span className="spin" aria-hidden="true" /> : <Search size={14} />} {run === null ? '선행연구 찾기' : '더 찾기'}
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void stop()}>
            <Stop size={12} /> 중단
          </button>
        )}
      </div>
    </section>
  );
}
