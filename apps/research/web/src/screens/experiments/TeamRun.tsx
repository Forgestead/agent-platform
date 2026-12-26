import type { RunView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { duration, fullTime } from '../../lib/format.ts';
import { useNow, useResource } from '../../lib/resource.ts';
import { AppLink, LongText, Skeleton } from '../../ui/bits.tsx';
import { Back, Stop, Terminal } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { ByChip, CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { attemptText, checkNote, machineText, placeOf, runBadge } from './rows.ts';
import { groupsOf, metricsOf, progressRatio, progressText } from './series.ts';
import { SeriesChart } from './SeriesChart.tsx';

function ProgressBar({ run }: { readonly run: RunView }) {
  const ratio = progressRatio(run);
  if (ratio === null) {
    return null;
  }
  return (
    <span className="tm-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
      <span className="tm-prog-fill" style={{ width: `${ratio * 100}%` }} />
    </span>
  );
}

/**
 * 에이전트의 실험 하나(`/experiments?run=2`): 검증 표시, 진행, 지표 그래프(노드마다 선), 맡은 작업이 낸 결론, 로그 끝부분, 중지.
 * 결과를 어디까지 믿어도 되는지를 그래프보다 먼저 적는다.
 */
export function TeamRun({ projectId, run }: { readonly projectId: number; readonly run: RunView }) {
  const live = run.state === 'RUNNING' || run.state === 'STARTING';
  const now = useNow(1000, live);
  const task = useResource(
    run.taskId === null ? null : `h-task:${run.taskId}`,
    (signal) => api.harness.task(projectId, run.taskId ?? 0, signal),
    { projectId, kinds: ['h-task', 'h-report'] },
  );
  const series = useResource(`h-series:${run.id}`, (signal) => api.harness.series(projectId, run.id, signal), {
    projectId,
    match: (m) => m.type === 'record' && m.kind === 'h-run' && m.projectId === projectId,
    delay: 1500,
  });
  const [showLog, setShowLog] = useState(false);
  const log = useResource(showLog ? `h-log:${run.id}` : null, (signal) => api.harness.log(projectId, run.id, signal), {
    projectId,
    kinds: ['h-run'],
    delay: 1500,
  });
  const title = run.taskTitle ?? run.profile;
  const note = checkNote(run.check);
  const submission = task.data?.task.submission ?? null;
  const reports = task.data?.reports.length ?? 0;
  const file = run.check?.tone === 'ok' ? submission?.files[0] : undefined;
  const lines = series.data ?? [];
  const metrics = metricsOf(lines);
  const groups = groupsOf(lines);

  const stop = async () => {
    if (
      !(await confirmAsk({
        title: '실험 중지',
        body: `「${title}」을 중지합니다. 그때까지의 결과 파일은 남습니다.`,
        ok: '중지',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.harness.stopRun(projectId, run.id);
      toast('중지를 요청했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const startNow = async () => {
    try {
      await api.harness.startNow(projectId, run.id);
      toast('지금 상태로 시작합니다. PC 상태는 기록에 남습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const place = placeOf(run.executor);
  const tries = attemptText(run.attempt);

  const params = Object.entries(run.params);
  return (
    <section className="card tm-rundetail" aria-label={title}>
      <AppLink href="/experiments" className="btn sm ghost exp-back">
        <Back size={14} /> 실험 목록
      </AppLink>
      <div className="tm-rundetail-h">
        <h2>{title}</h2>
        <ByChip team />
        <CheckBadge {...runBadge(run)} spin={live} />
        <span className="sp" />
        {run.taskId === null ? null : <AppLink href={`/?task=${run.taskId}`}>작업 보기</AppLink>}
      </div>
      {note === null ? null : <div className={`callout ${run.check?.tone === 'ok' ? 'ok' : 'info'}`}>{note}</div>}
      {run.wait === null ? null : (
        <div className="callout info row wraps">
          <span>{run.wait.text}</span>
          {run.wait.kind === 'machine' ? (
            <>
              <span className="sp" />
              <button type="button" className="btn sm" onClick={() => void startNow()}>
                지금 시작
              </button>
            </>
          ) : null}
        </div>
      )}
      {run.purpose === 'explore' ? <div className="callout info">살펴보려고 돌린 실험입니다. 주장의 근거로는 쓰지 않습니다.</div> : null}
      {live ? <ProgressBar run={run} /> : null}
      <div className="ed-meta">
        <span>{run.profile}</span>
        {run.purposeLabel === null ? null : <span>{run.purposeLabel}용</span>}
        {run.purpose === 'judge' ? <span>판정 기준 {run.criteria.join(', ')}</span> : null}
        <span>{progressText(run)}</span>
        <span>{live ? `${duration(now - run.startedAt)}째` : `걸린 시간 ${duration((run.endedAt ?? now) - run.startedAt)}`}</span>
        {tries === null ? null : <span>{tries}</span>}
      </div>
      <details className="fold">
        <summary>실행 환경과 설정</summary>
        <div className="fold-body">
          <div className="ed-meta">
            <span>{place === null ? '이 PC에서 실행' : `${place.host}에서 실행`}</span>
            {run.kindLabel === null ? null : <span>{run.kindLabel}</span>}
            {run.machine === null ? null : <span>{machineText(run.machine)}</span>}
            <span className="mono">{run.runDir}</span>
          </div>
          {params.length === 0 ? null : (
            <div className="chips">
              {params.map(([k, v]) => (
                <span key={k} className="chip">
                  {k}={v}
                </span>
              ))}
            </div>
          )}
        </div>
      </details>
      {run.disturbances.length === 0 ? null : (
        <details className="callout info">
          <summary>측정 중 방해 {run.disturbances.length}번. 결과를 볼 때 함께 확인하세요.</summary>
          <ul>
            {run.disturbances.map((d, i) => (
              <li key={i}>
                {fullTime(d.at)} {d.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      {run.error === null ? null : <div className="form-err">{run.error}</div>}
      {series.data === null ? (
        <Skeleton lines={4} />
      ) : metrics.length === 0 ? (
        <p className="muted">아직 그래프로 그릴 기록이 없습니다.</p>
      ) : (
        <div className="tm-charts">
          {metrics.map((m) => (
            <SeriesChart key={m} lines={lines} metric={m} groups={groups} />
          ))}
        </div>
      )}
      {submission === null ? null : (
        <div>
          <h3 className="tm-sub">결론</h3>
          <LongText text={submission.summary} md lines={8} />
        </div>
      )}
      <div className="row wraps">
        {reports > 0 ? (
          <AppLink href={`/?task=${run.taskId}`} className="btn sm">
            검증 보고서
          </AppLink>
        ) : null}
        <button type="button" className="btn sm" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
          <Terminal size={13} /> 실행 기록
        </button>
        {file === undefined ? null : (
          <AppLink href={`/chat?file=${encodeURIComponent(file)}`} className="btn sm">
            결과 파일
          </AppLink>
        )}
        <span className="sp" />
        {live ? (
          <button type="button" className="btn sm danger" onClick={() => void stop()}>
            <Stop size={12} /> 중지
          </button>
        ) : null}
      </div>
      {showLog ? <pre className="tm-log">{log.data?.text || (log.error ?? '로그가 아직 없습니다.')}</pre> : null}
    </section>
  );
}
