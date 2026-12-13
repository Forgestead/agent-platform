import { EXPERIMENT_STATUS_LABELS } from '@api/research.ts';
import { useState } from 'react';

import { metricValue, pad3 } from '../lib/format.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { baselineId, type CompareExperiment, compareRows, deltaText, ownUnit } from './compare.ts';
import { commonUnit } from './scale.ts';

/**
 * 런 비교 표: 줄 = 지표가 있는 실험(번호순), 칸 = 지표 전부. 칸마다 값과 그 아래 기준 실험 대비 차이(값 - 기준)를 적는다.
 * 기준은 고를 수 있고 프로젝트마다 기억한다(기본: 가장 앞 완료 실험). 높을수록 좋은지는 기록에 없어 차이에 색을 칠하지 않는다.
 * 지표가 많으면 표 안에서만 가로로 민다(첫 칸은 붙어 있다).
 */
export function CompareTable({
  projectId,
  experiments,
  names,
  onPick,
}: {
  readonly projectId: number;
  readonly experiments: readonly CompareExperiment[];
  readonly names: readonly string[];
  readonly onPick?: (id: number) => void;
}) {
  const key = `${KEYS.baselinePrefix}${projectId}`;
  const [saved, setSaved] = useState<number | null>(() => savedId(readText(key)));
  const base = baselineId(experiments, saved);
  const rows = compareRows(experiments, names, base);
  const baseRow = rows.find((r) => r.baseline);
  const units = names.map((_, i) => commonUnit(rows.map((r) => r.cells[i]?.unit ?? null)));

  return (
    <div className="cmpt">
      <div className="cmpt-bar">
        <label className="cmpt-l" htmlFor={`baseline-${projectId}`}>
          기준 실험
        </label>
        <select
          id={`baseline-${projectId}`}
          className="in sm mp-sel"
          value={base ?? ''}
          onChange={(e) => {
            const id = savedId(e.target.value);
            setSaved(id);
            writeText(key, id === null ? null : String(id));
          }}
        >
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              #{pad3(r.no)} {r.title}
            </option>
          ))}
        </select>
        <span className="hint">칸 아랫줄은 기준 대비 차이(값 − 기준)입니다. 높을수록 좋은지는 지표마다 달라 색을 칠하지 않습니다.</span>
      </div>
      <div className="tscroll cmpt-scroll" role="region" aria-label="실험과 지표 전체 표" tabIndex={0}>
        <table className="tbl cmpt-tbl">
          <caption className="sr-only">
            실험별 지표 전체. 기준 실험: {baseRow === undefined ? '없음' : `#${pad3(baseRow.no)} ${baseRow.title}`}
          </caption>
          <thead>
            <tr>
              <th className="cmpt-exp" scope="col">
                실험
              </th>
              <th scope="col">상태</th>
              {names.map((n, i) => (
                <th key={n} className="num" scope="col">
                  {n}
                  {units[i] === null || units[i] === undefined ? null : <span className="cmpt-unit"> ({units[i]})</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.baseline ? 'base' : undefined}>
                <th className="cmpt-exp" scope="row">
                  <div className="cmpt-expin">
                    <span className="mono cmpt-no">#{pad3(r.no)}</span>
                    {onPick === undefined ? (
                      <span className="cmpt-title">{r.title}</span>
                    ) : (
                      <button type="button" className="linkish cmpt-title" onClick={() => onPick(r.id)} title={r.title}>
                        {r.title}
                      </button>
                    )}
                    {r.baseline ? <span className="chip sm accent cmpt-base">기준</span> : null}
                  </div>
                </th>
                <td className="cmpt-st">{EXPERIMENT_STATUS_LABELS[r.status]}</td>
                {r.cells.map((c, i) => {
                  if (c === null) {
                    return (
                      <td key={names[i]} className="num">
                        <span className="muted">–</span>
                      </td>
                    );
                  }
                  // 머리의 단위(다수)와 다른 칸은 값 옆에 그 칸의 단위를 적는다
                  const own = ownUnit(c.unit, units[i] ?? null);
                  return (
                    <td key={names[i]} className="num">
                      <b title={c.unit === null ? undefined : `${metricValue(c.value)} ${c.unit}`}>
                        {metricValue(c.value)}
                        {own === null ? null : <span className="cmpt-u"> {own}</span>}
                      </b>
                      {r.baseline ? (
                        <span className="cmpt-d">기준</span>
                      ) : c.unitDiffers ? (
                        <span className="cmpt-d" title="기준 실험과 단위가 달라 차이를 세지 않습니다">
                          단위 다름
                        </span>
                      ) : (
                        <span className="cmpt-d">{c.delta === null ? '–' : deltaText(c.delta)}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function savedId(text: string | null): number | null {
  const v = Number(text);
  return text !== null && Number.isSafeInteger(v) && v > 0 ? v : null;
}
