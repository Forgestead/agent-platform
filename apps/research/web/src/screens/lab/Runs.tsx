import type { RunView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, duration } from '../../lib/format.ts';
import { useNow, useResource } from '../../lib/resource.ts';
import { Empty, Skeleton } from '../../ui/bits.tsx';
import { Stop, Terminal } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { groupsOf, metricsOf, progressRatio, progressText } from './series.ts';
import { SeriesChart } from './SeriesChart.tsx';

const RUN_TONE: Readonly<Record<RunView['state'], string>> = {
  STARTING: 'run',
  RUNNING: 'run',
  DONE: 'ok',
  FAILED: 'err',
  STOPPED: 'gray',
};

/**
 * 실험 실행: 목록(진행 막대), 고른 실행의 지표 그래프(노드마다 선), 로그 끝부분, 멈추기.
 * 실행 기록이 바뀌면(서버가 진행을 5초마다 재서 알린다) 목록과 그래프를 다시 읽는다. 화면에서 따로 묻지 않는다.
 */
export function Runs({ projectId, taskId }: { readonly projectId: number; readonly taskId?: number }) {
  const runs = useResource(`h-runs:${projectId}`, (signal) => api.harness.runs(projectId, signal), { projectId, kinds: ['h-run'] });
  const list = (runs.data ?? []).filter((r) => taskId === undefined || r.taskId === taskId);
  const [picked, setPicked] = useState<number | null>(null);
  const run = list.find((r) => r.id === picked) ?? list[0] ?? null;

  if (runs.data === null) {
    return runs.error === null ? <Skeleton lines={3} /> : <div className="form-err">{runs.error}</div>;
  }
  if (list.length === 0) {
    return (
      <Empty title="아직 실험 실행이 없습니다">
        Experiment 에이전트가 실험 프로필(governance/experiments.json)로 실행하면 여기에 진행과 그래프가 보입니다.
      </Empty>
    );
  }
  return (
    <div className="lab-runs">
      <ul className="lab-runlist" aria-label="실험 실행">
        {list.map((r) => (
          <li key={r.id}>
            <button type="button" className={`lab-runrow${r.id === run?.id ? ' on' : ''}`} onClick={() => setPicked(r.id)}>
              <span className="lab-runrow-t">
                <b>#{r.id}</b> {r.profile}
                <span className={`badge ${RUN_TONE[r.state]}`}>{r.stateLabel}</span>
              </span>
              <ProgressBar run={r} />
              <span className="muted lab-runrow-m">
                {progressText(r)} · {r.executor} · {ago(r.startedAt)}
                {r.taskId === null ? '' : ` · 작업 #${r.taskId}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {run === null ? null : <RunDetail key={run.id} projectId={projectId} run={run} />}
    </div>
  );
}

function ProgressBar({ run }: { readonly run: RunView }) {
  const ratio = progressRatio(run);
  if (ratio === null) {
    return null;
  }
  return (
    <span className="lab-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
      <span className="lab-prog-fill" style={{ width: `${ratio * 100}%` }} />
    </span>
  );
}

function RunDetail({ projectId, run }: { readonly projectId: number; readonly run: RunView }) {
  const live = run.state === 'RUNNING' || run.state === 'STARTING';
  const now = useNow(1000, live);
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
  const lines = series.data ?? [];
  const metrics = metricsOf(lines);
  const groups = groupsOf(lines);

  const stop = async () => {
    if (
      !(await confirmAsk({
        title: '실험 멈추기',
        body: `실행 #${run.id}(${run.profile})을 멈춥니다. 그때까지의 결과 파일은 남습니다.`,
        ok: '멈추기',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.harness.stopRun(projectId, run.id);
      toast('멈추기를 보냈습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const params = Object.entries(run.params);
  return (
    <section className="lab-rundetail" aria-label={`실행 #${run.id}`}>
      <div className="lab-rundetail-h">
        <span>
          <b>{run.profile}</b> <span className="muted">{run.runDir}</span>
        </span>
        <span className="sp" />
        <span className="muted">{duration((run.endedAt ?? now) - run.startedAt)}</span>
        <button type="button" className="btn sm" onClick={() => setShowLog((v) => !v)} aria-pressed={showLog}>
          <Terminal size={13} /> 로그
        </button>
        {live ? (
          <button type="button" className="btn sm" onClick={() => void stop()}>
            <Stop size={12} /> 멈추기
          </button>
        ) : null}
      </div>
      {params.length > 0 ? (
        <div className="chips">
          {params.map(([k, v]) => (
            <span key={k} className="chip">
              {k}={v}
            </span>
          ))}
        </div>
      ) : null}
      {run.error === null ? null : <div className="form-err">{run.error}</div>}
      {showLog ? <pre className="lab-log">{log.data?.text || (log.error ?? '로그가 아직 없습니다.')}</pre> : null}
      {series.data === null ? (
        <Skeleton lines={4} />
      ) : metrics.length === 0 ? (
        <p className="muted">이 프로필에는 그래프로 그릴 시계열이 없거나, 아직 기록이 없습니다.</p>
      ) : (
        <div className="lab-charts">
          {metrics.map((m) => (
            <SeriesChart key={m} lines={lines} metric={m} groups={groups} />
          ))}
        </div>
      )}
    </section>
  );
}
