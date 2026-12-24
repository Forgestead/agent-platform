import type { ChatCommand, ChatTurn } from '@api/views.ts';
import { type ReactNode, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fullTime, span } from '../../lib/format.ts';
import { useNow } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { app } from '../../lib/store.ts';
import { ActivityLog } from '../../ui/ActivityLog.tsx';
import { JobBadge, LongText, RecordChips, recordHref } from '../../ui/bits.tsx';
import { Stop } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { Changes } from './Changes.tsx';
import { MODE_HINTS, MODE_LABELS } from './mode.ts';

/**
 * 대화 한 번: 내 글, 답(길면 접기), 모드·상태·시각·걸린 시간, 실패 이유, 「이번에 남긴 기록」 칩(기록, 고친 파일과 바뀐
 * 내용, 돌린 명령과 출력), 도는 동안 실시간 활동(접기).
 */
export function Turn({
  t,
  projectId,
  highlight,
  children,
}: {
  readonly t: ChatTurn;
  readonly projectId: number;
  readonly highlight: boolean;
  /** 답 아래에 붙는 것(연구팀에 맡기기 제안). */
  readonly children?: ReactNode;
}) {
  const active = t.status === 'RUNNING' || t.status === 'QUEUED';
  const now = useNow(1000, active);
  const [showLog, setShowLog] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [showCmds, setShowCmds] = useState(false);
  const [showOut, setShowOut] = useState(false);
  // 도는 사이 고친 파일이나 명령이 늘면 펼친 「바뀐 내용」을 다시 읽는다
  const version = `${t.status}:${t.files.length}:${t.commands.length}`;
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
            <span className="spin" aria-hidden="true" /> 대기 중입니다. 앞 대화가 끝나면 답합니다.
          </div>
        ) : null}
        {t.status === 'RUNNING' && (t.answer === null || t.answer === '') ? (
          <div className="a-wait">
            <span className="spin" aria-hidden="true" /> 답을 쓰는 중…
          </div>
        ) : null}
        {t.answer === null || t.answer.trim() === '' ? null : <LongText text={t.answer} md lines={10} className="a-text" />}
        {t.status === 'DONE' && (t.answer === null || t.answer.trim() === '') ? (
          <div className="hint">글로 된 답 없이 기록만 남겼습니다.</div>
        ) : null}
        {t.status === 'FAILED' ? (
          <div className="a-err" role="note">
            <b>답하지 못했습니다.</b> {t.error ?? '이유가 남지 않았습니다.'}
          </div>
        ) : null}
        {t.status === 'ABORTED' ? <div className="a-err muted">중단했습니다.{t.error === null ? '' : ` ${t.error}`}</div> : null}
        {children}

        <div className="a-foot">
          <JobBadge status={t.status} />
          <span className={`mode-tag ${t.mode === 'RUN' ? 'run' : 'web'}`} title={MODE_HINTS[t.mode]}>
            {MODE_LABELS[t.mode]}
          </span>
          <span title={fullTime(t.createdAt)}>{ago(t.createdAt, now)}</span>
          {t.finishedAt === null ? (
            active && t.status === 'RUNNING' ? (
              <span>{span(t.createdAt, null, now)}째</span>
            ) : null
          ) : (
            <span>{span(t.createdAt, t.finishedAt, now)}</span>
          )}
          <span className="sp" />
          {active ? (
            <button type="button" className="btn xs danger" onClick={() => void abort()} disabled={busy}>
              <Stop size={10} /> 중단
            </button>
          ) : null}
        </div>

        {Object.keys(t.records).length > 0 || t.files.length > 0 || t.commands.length > 0 ? (
          <div className="a-recs">
            <span className="a-recl">이번에 남긴 기록</span>
            <RecordChips records={t.records} onPick={(tool) => navigate(recordHref(tool))} />
            {t.files.length > 0 ? (
              <button
                type="button"
                className="chip sm info"
                aria-expanded={showFiles}
                aria-controls={`turn-files-${t.jobId}`}
                onClick={() => setShowFiles(!showFiles)}
                title={showFiles ? '바뀐 내용 접기' : '이 대화가 수정한 파일과 바뀐 내용 보기'}
              >
                파일 {t.files.length}
              </button>
            ) : null}
            {t.commands.length > 0 ? (
              <button
                type="button"
                className="chip sm"
                aria-expanded={showCmds}
                aria-controls={`turn-cmds-${t.jobId}`}
                onClick={() => setShowCmds(!showCmds)}
                title={showCmds ? '실행한 명령 목록 접기' : '이 대화가 실행한 명령과 종료 코드 보기'}
              >
                명령 {t.commands.length}
              </button>
            ) : null}
            {showFiles && t.files.length > 0 ? (
              <div className="a-files" id={`turn-files-${t.jobId}`}>
                <Changes jobId={t.jobId} projectId={projectId} view="files" version={version} />
              </div>
            ) : null}
            {showCmds && t.commands.length > 0 ? (
              <ol className="a-cmds" id={`turn-cmds-${t.jobId}`} aria-label="이 대화가 실행한 명령">
                {t.commands.map((c, i) => (
                  <li key={i}>
                    <code title={c.command}>{c.command}</code>
                    <ExitTag c={c} />
                  </li>
                ))}
                <li>
                  <button type="button" className="more-btn" aria-expanded={showOut} onClick={() => setShowOut(!showOut)}>
                    {showOut ? '출력 접기' : '명령 출력 보기'}
                  </button>
                </li>
                {showOut ? (
                  <li className="a-out">
                    <Changes jobId={t.jobId} projectId={projectId} view="cmds" version={version} />
                  </li>
                ) : null}
              </ol>
            ) : null}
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

/** 명령 하나의 끝: 종료 코드(0 이면 성공 색), 아직 도는 중, 돌지 않고 거부됨, 코드 없는 오류(시간 초과, 중단). */
function ExitTag({ c }: { readonly c: ChatCommand }) {
  if (c.ok === null) {
    return <span className="exit run">실행 중</span>;
  }
  if (c.exitCode === null) {
    return <span className="exit err">{c.ok ? '끝' : c.denied ? '거부' : '오류'}</span>;
  }
  return <span className={`exit ${c.exitCode === 0 ? 'ok' : 'err'}`}>exit {c.exitCode}</span>;
}
