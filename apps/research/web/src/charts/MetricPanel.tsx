import { EXPERIMENT_STATUS_LABELS } from '@api/research.ts';
import { useState } from 'react';

import { metricValue, pad3 } from '../lib/format.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { Empty } from '../ui/bits.tsx';
import { Chart, Table } from '../ui/icons.tsx';
import type { CompareExperiment } from './compare.ts';
import { CompareTable } from './CompareTable.tsx';
import { type ChartMode, MetricChart, type MetricPoint } from './MetricChart.tsx';
import { commonUnit, metricNames, pointTone } from './scale.ts';

export type MetricExperiment = CompareExperiment;

/** 보기: 차트(막대, 선), 고른 지표 하나의 표, 실험 x 지표 전체 표. */
type View = 'chart' | 'table' | 'all';

/**
 * 실험 지표 비교: 지표 하나 고르기, 막대/선 전환, 표 보기(차트와 같은 값을 표로), 「전체 표」(실험 x 지표 전부와 기준 대비 차이).
 * 현황과 실험 목록이 함께 쓴다. 고른 지표와 기준 실험은 프로젝트마다, 막대/선은 앱 전체로 기억한다.
 */
export function MetricPanel({
  projectId,
  experiments,
  names,
  onPick,
  emptyHint,
}: {
  readonly projectId: number;
  readonly experiments: readonly MetricExperiment[];
  /** 지표 이름(많이 나온 것부터). 주지 않으면 실험에서 센다. */
  readonly names?: readonly string[];
  readonly onPick?: (id: number) => void;
  readonly emptyHint?: string;
}) {
  const all = names ?? metricNames(experiments);
  const metricKey = `${KEYS.metricPrefix}${projectId}`;
  const [picked, setPicked] = useState<string | null>(() => readText(metricKey));
  const [mode, setMode] = useState<ChartMode>(() => (readText(KEYS.chartMode) === 'line' ? 'line' : 'bar'));
  const [view, setView] = useState<View>('chart');
  const metric = picked !== null && all.includes(picked) ? picked : (all[0] ?? null);

  if (metric === null) {
    return (
      <Empty small title="아직 지표가 기록된 실험이 없습니다">
        <p>{emptyHint ?? '실험을 실행해 결과(지표)가 기록되면 여기서 실험끼리 비교합니다.'}</p>
      </Empty>
    );
  }

  const points: MetricPoint[] = [...experiments]
    .sort((a, b) => a.no - b.no)
    .flatMap((e) => {
      const m = e.metrics.find((x) => x.name === metric);
      return m === undefined ? [] : [{ id: e.id, no: e.no, title: e.title, status: e.status, value: m.value, unit: m.unit }];
    });
  const unit = commonUnit(points.map((p) => p.unit));
  const missing = experiments.length - points.length;
  const measured = experiments.filter((e) => e.metrics.length > 0).length;

  return (
    <div className="mpanel">
      <div className="mp-bar">
        {view === 'all' ? null : (
          <>
            <label className="sr-only" htmlFor={`metric-${projectId}`}>
              지표 고르기
            </label>
            <select
              id={`metric-${projectId}`}
              className="in sm mp-sel"
              value={metric}
              onChange={(e) => {
                setPicked(e.target.value);
                writeText(metricKey, e.target.value);
              }}
            >
              {all.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </>
        )}
        <div className="seg sm" role="group" aria-label="보기">
          {(['bar', 'line'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={view === 'chart' && mode === m}
              onClick={() => {
                setMode(m);
                setView('chart');
                writeText(KEYS.chartMode, m);
              }}
            >
              {m === 'bar' ? '막대' : '선'}
            </button>
          ))}
          <button type="button" aria-pressed={view === 'table'} onClick={() => setView(view === 'table' ? 'chart' : 'table')}>
            표
          </button>
          <button
            type="button"
            aria-pressed={view === 'all'}
            onClick={() => setView(view === 'all' ? 'chart' : 'all')}
            title="실험마다 지표 전부를 한 표로, 기준 실험 대비 차이와 함께 봅니다"
          >
            전체 표
          </button>
        </div>
      </div>
      {view === 'all' ? (
        <>
          <div className="mp-title">
            <Table size={13} /> 실험 <b>{measured}</b>개 × 지표 <b>{all.length}</b>개
          </div>
          <CompareTable projectId={projectId} experiments={experiments} names={all} {...(onPick === undefined ? {} : { onPick })} />
        </>
      ) : (
        <>
          <div className="mp-title">
            <Chart size={13} /> 실험별 <b>{metric}</b>
            {unit === null ? null : <span className="muted"> ({unit})</span>}
            {missing > 0 ? <span className="muted"> · 이 지표가 없는 실험 {missing}개는 뺐습니다</span> : null}
            {view === 'chart' && points.some((p) => pointTone(p.status) === 'failed') ? (
              <span className="muted mp-legend">
                {' · '}
                <i aria-hidden="true" />
                실패, 중단된 실험(참고값)
              </span>
            ) : null}
          </div>
          {view === 'table' ? (
            <div className="tscroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>번호</th>
                    <th>제목</th>
                    <th>상태</th>
                    <th className="num">{metric}</th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">#{pad3(p.no)}</td>
                      <td>
                        {onPick === undefined ? (
                          p.title
                        ) : (
                          <button type="button" className="linkish" onClick={() => onPick(p.id)}>
                            {p.title}
                          </button>
                        )}
                      </td>
                      <td>{EXPERIMENT_STATUS_LABELS[p.status]}</td>
                      <td className="num">
                        {metricValue(p.value)}
                        {p.unit === null ? '' : ` ${p.unit}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <MetricChart points={points} metric={metric} mode={mode} {...(onPick === undefined ? {} : { onPick })} />
          )}
        </>
      )}
    </div>
  );
}
