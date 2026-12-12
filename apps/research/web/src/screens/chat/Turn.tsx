import type { ChatTurn } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fullTime, span } from '../../lib/format.ts';
import { useNow } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { app } from '../../lib/store.ts';
import { ActivityLog } from '../../ui/ActivityLog.tsx';
import { JobBadge, LongText, RecordChips, recordHref } from '../../ui/bits.tsx';
import { Stop } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/** 대화 한 번: 내 글, 답(길면 접기), 상태·시각·걸린 시간, 실패 이유, 「이번에 남긴 기록」 칩, 도는 동안 실시간 활동(접기). */
export function Turn({ t, highlight }: { readonly t: ChatTurn; readonly highlight: boolean }) {
  const active = t.status === 'RUNNING' || t.status === 'QUEUED';
  const now = useNow(1000, active);
  const [showLog, setShowLog] = useState(false);
  const [busy, setBusy] = useState(false);

  const abort = async () => {
    setBusy(true);
    try {
      await api.jobs.abort(t.jobId);
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`turn${highlight ? ' flash' : ''}`} id={`turn-${t.jobId}`} aria-label={`대화: ${t.message.slice(0, 40)}`}>
      <div className="q">
        <div className="bub">{t.message}</div>
      </div>
      <div className={`a st-${t.status.toLowerCase()}`}>
        {t.status === 'QUEUED' ? (
          <div className="a-wait">
            <span className="spin" aria-hidden="true" /> 줄 서서 기다리는 중입니다. 앞 작업이 끝나면 답합니다.
          </div>
        ) : null}
        {t.status === 'RUNNING' && (t.answer === null || t.answer === '') ? (
          <div className="a-wait">
            <span className="spin" aria-hidden="true" /> 답을 쓰는 중…
          </div>
        ) : null}
        {t.answer === null || t.answer.trim() === '' ? null : <LongText text={t.answer} md lines={10} className="a-text" />}
        {t.status === 'DONE' && (t.answer === null || t.answer.trim() === '') ? <div className="hint">글로 된 답 없이 기록만 남겼습니다.</div> : null}
        {t.status === 'FAILED' ? (
          <div className="a-err" role="note">
            <b>답하지 못했습니다.</b> {t.error ?? '이유가 남지 않았습니다.'}
          </div>
        ) : null}
        {t.status === 'ABORTED' ? <div className="a-err muted">중단했습니다.{t.error === null ? '' : ` ${t.error}`}</div> : null}

        <div className="a-foot">
          <JobBadge status={t.status} />
          <span title={fullTime(t.createdAt)}>{ago(t.createdAt, now)}</span>
          {t.finishedAt === null ? active && t.status === 'RUNNING' ? <span>{span(t.createdAt, null, now)}째</span> : null : <span>{span(t.createdAt, t.finishedAt, now)}</span>}
          <span className="sp" />
          {active ? (
            <button type="button" className="btn xs danger" onClick={() => void abort()} disabled={busy}>
              <Stop size={10} /> 중단
            </button>
          ) : null}
        </div>

        {Object.keys(t.records).length > 0 ? (
          <div className="a-recs">
            <span className="a-recl">이번에 남긴 기록</span>
            <RecordChips records={t.records} onPick={(tool) => navigate(recordHref(tool))} />
          </div>
        ) : null}

        {t.status === 'RUNNING' ? (
          <div className="a-log">
            <button type="button" className="more-btn" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>
              {showLog ? '실시간 활동 접기' : '실시간 활동 펼치기'}
            </button>
            {showLog ? <ActivityLog jobId={t.jobId} maxHeight={240} /> : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}
