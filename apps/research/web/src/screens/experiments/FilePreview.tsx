import type { CsvChartView, CsvView, FileView, TextView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { fileSize } from '../../lib/format.ts';
import { Download, External, Refresh } from '../../ui/icons.tsx';
import { groupsOf, metricsOf } from '../lab/series.ts';
import { SeriesChart } from '../lab/SeriesChart.tsx';
import { prettyText } from './file-text.ts';

/** 한 번에 그리는 그래프 수. 열이 더 많으면 「모두 보기」로 편다. */
const CHARTS = 4;

interface Loaded<T> {
  readonly data: T | null;
  readonly error: string | null;
  readonly reload: () => void;
}

/** 펼쳤을 때만 읽고, 파일이 바뀌면(`f.modifiedAt`) 다시 읽는다. 다시 읽는 동안은 앞 내용을 둔다. */
function useOpened<T>(open: boolean, f: FileView, read: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readRef = useRef(read);
  readRef.current = read;
  const seq = useRef(0);
  const reload = useCallback(() => {
    const my = ++seq.current;
    readRef
      .current()
      .then((d) => {
        if (my === seq.current) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (my === seq.current) {
          setError(errorText(e));
        }
      });
  }, []);
  useEffect(() => {
    if (open) {
      reload();
    }
  }, [open, reload, f.path, f.modifiedAt]);
  return { data, error, reload };
}

function Fold({
  projectId,
  f,
  artifact,
  onOpen,
  error,
  loading,
  hint,
  onReload,
  children,
}: {
  readonly projectId: number;
  readonly f: FileView;
  readonly artifact: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly error: string | null;
  readonly loading: boolean;
  readonly hint: string;
  readonly onReload: () => void;
  readonly children: ReactNode;
}) {
  return (
    <details className="fold csv" onToggle={(e) => onOpen(e.currentTarget.open)}>
      <summary>
        <span className="mono">{f.name}</span>
        <span className="muted"> · {fileSize(f.size)}</span>
        {artifact ? <span className="chip sm accent">결과</span> : null}
      </summary>
      <div className="fold-body">
        {error !== null ? <div className="callout err">파일을 불러오지 못했습니다: {error}</div> : null}
        {loading && error === null ? <div className="hint">불러오는 중…</div> : children}
        <div className="row csv-foot">
          <span className="hint">{hint}</span>
          <span className="sp" />
          <button type="button" className="btn xs" onClick={onReload}>
            <Refresh size={11} /> 새로고침
          </button>
          <a className="btn xs" href={appUrl(api.fileUrl(projectId, f.path))} target="_blank" rel="noopener noreferrer">
            <External size={11} /> 열기
          </a>
          <a className="btn xs" href={appUrl(api.fileUrl(projectId, f.path, true))} download={f.name}>
            <Download size={11} /> 다운로드
          </a>
        </div>
      </div>
    </details>
  );
}

interface PreviewProps {
  readonly projectId: number;
  readonly f: FileView;
  readonly artifact: boolean;
}

/** 로그, 설정, 코드, Markdown. 큰 로그는 끝부분이 오므로 맨 아래를 먼저 보인다. */
export function TextPreview({ projectId, f, artifact }: PreviewProps) {
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useOpened<TextView>(open, f, () => api.text(projectId, f.path));
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (data?.part === 'tail' && box.current !== null) {
      box.current.scrollTop = box.current.scrollHeight;
    }
  }, [data]);
  const md = f.name.toLowerCase().endsWith('.md');
  const hint =
    data === null || data.part === 'all' || data.text === null
      ? ''
      : data.part === 'tail'
        ? '파일이 커서 끝부분만 보입니다.'
        : '파일이 커서 앞부분만 보입니다.';
  return (
    <Fold {...{ projectId, f, artifact, error, hint }} loading={data === null} onOpen={setOpen} onReload={reload}>
      {data === null ? null : data.text === null ? (
        <div className="hint">텍스트 파일이 아니어서 여기에 표시할 수 없습니다.</div>
      ) : data.text === '' ? (
        <div className="hint">빈 파일입니다.</div>
      ) : (
        <div className="txt-view" ref={box} tabIndex={0} role="region" aria-label={f.name}>
          {md ? (
            <div className="md md-doc" dangerouslySetInnerHTML={{ __html: mdLite(data.text) }} />
          ) : (
            <pre className="lab-code">{prettyText(f.name, data)}</pre>
          )}
        </div>
      )}
    </Fold>
  );
}

/** csv: 이어지는 숫자 열이 있으면 그래프를 먼저, 없으면 표만. */
export function CsvPreview({ projectId, f, artifact }: PreviewProps) {
  const [open, setOpen] = useState(false);
  const [table, setTable] = useState(false);
  const { data, error, reload } = useOpened<readonly [CsvView, CsvChartView]>(open, f, () =>
    Promise.all([api.csv(projectId, f.path), api.csvChart(projectId, f.path)]),
  );
  const [csv, chart] = data ?? [null, null];
  const drawable = (chart?.lines.length ?? 0) > 0;
  const showChart = drawable && !table;
  const hint =
    csv === null || chart === null
      ? ''
      : showChart
        ? chart.truncated
          ? '파일이 커서 앞부분만 그렸습니다.'
          : ''
        : csv.truncated
          ? '앞 50행만 보입니다.'
          : `${Math.max(0, csv.rows.length - 1)}행`;
  return (
    <Fold {...{ projectId, f, artifact, error, hint }} loading={data === null} onOpen={setOpen} onReload={reload}>
      {drawable ? (
        <div className="seg sm" role="group" aria-label={`${f.name} 보기`}>
          <button type="button" aria-pressed={!table} onClick={() => setTable(false)}>
            그래프
          </button>
          <button type="button" aria-pressed={table} onClick={() => setTable(true)}>
            표
          </button>
        </div>
      ) : null}
      {showChart && chart !== null ? <Charts chart={chart} /> : csv === null ? null : <CsvTable csv={csv} />}
    </Fold>
  );
}

function Charts({ chart }: { readonly chart: CsvChartView }) {
  const [all, setAll] = useState(false);
  const metrics = metricsOf(chart.lines);
  const groups = groupsOf(chart.lines);
  return (
    <>
      <div className="csv-charts">
        {(all ? metrics : metrics.slice(0, CHARTS)).map((m) => (
          <SeriesChart key={m} lines={chart.lines} metric={m} groups={groups} xName={chart.x ?? '행'} />
        ))}
      </div>
      {metrics.length > CHARTS ? (
        <button type="button" className="btn xs csv-foot" onClick={() => setAll((v) => !v)}>
          {all ? '접기' : `모두 보기(${metrics.length}개)`}
        </button>
      ) : null}
    </>
  );
}

function CsvTable({ csv }: { readonly csv: CsvView }) {
  const [head, ...rows] = csv.rows;
  return (
    <div className="tscroll csv-scroll">
      <table className="tbl csv-tbl">
        {head === undefined ? null : (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
