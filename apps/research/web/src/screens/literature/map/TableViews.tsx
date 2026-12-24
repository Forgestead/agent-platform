import { type Coverage, COVERAGE_LABELS } from '@api/research.ts';
import type { ComparisonsView, ComparisonView } from '@api/views.ts';

import { type AxisSummary, byOverlap, coverageOf, isAlert, shortName, themeTable } from './summary.ts';

interface ViewProps {
  readonly selected: number | null;
  readonly onSelect: (referenceId: number) => void;
}

/** 겹침 1~5 를 칸 다섯 개로. 4 부터는 경고 색과 글을 함께 쓴다. */
export function Overlap({ c, words = false }: { readonly c: ComparisonView; readonly words?: boolean }) {
  if (c.overlap === null) {
    return <span className="muted">–</span>;
  }
  return (
    <span className={`lm-ov${isAlert(c) ? ' alert' : ''}`} role="img" aria-label={`겹침 ${c.overlap}/5`} title={`겹침 ${c.overlap}/5`}>
      {words ? <span className="lm-ov-l">겹침</span> : null}
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= c.overlap! ? 'f' : ''} />
      ))}
      <b>{c.overlap}</b>
    </span>
  );
}

/** 연도순: 줄은 주제, 칸은 발행 연도. 어느 주제가 언제 몰렸는지 본다. */
export function YearView({ items, selected, onSelect }: ViewProps & { readonly items: readonly ComparisonView[] }) {
  const t = themeTable(items);
  return (
    <div className="tscroll">
      <table className="lm-years">
        <thead>
          <tr>
            <th scope="col" className="lm-stick">
              주제
            </th>
            {t.columns.map((c) => (
              <th key={c.label} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r) => (
            <tr key={r.theme}>
              <th scope="row" className="lm-stick">
                {r.theme} <span className="muted">{r.count}</span>
              </th>
              {r.cells.map((cell, i) => (
                <td key={t.columns[i]!.label}>
                  {cell.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`lm-pill${isAlert(c) ? ' alert' : ''}`}
                      aria-pressed={selected === c.referenceId}
                      title={`${c.referenceTitle}\n겹침 ${c.overlap ?? '–'}/5${c.gist === null ? '' : `\n${c.gist}`}`}
                      onClick={() => onSelect(c.referenceId)}
                    >
                      {isAlert(c) ? <span aria-label="핵심 주장이 겹침">!</span> : null}
                      {shortName({ ...c, referenceYear: null })}
                    </button>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FILL: Readonly<Record<Coverage, string>> = {
  FULL: 'M8 1a7 7 0 1 0 0 14A7 7 0 1 0 8 1',
  PARTIAL: 'M8 1a7 7 0 1 0 0 14z',
  NONE: '',
};

function CoverageMark({ level }: { readonly level: Coverage | null }) {
  if (level === null) {
    return (
      <span className="muted" title="이 기준으로 비교한 기록이 없습니다">
        –
      </span>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={COVERAGE_LABELS[level]} className="lm-cov">
      <circle cx="8" cy="8" r="6.25" />
      <path d={FILL[level]} />
    </svg>
  );
}

/** 비교표: 줄은 논문, 칸은 내 연구를 이루는 요소. 세로로 비어 있는 칸이 내 연구만의 자리다. */
export function MatrixView({
  d,
  axes,
  selected,
  onSelect,
}: ViewProps & { readonly d: ComparisonsView; readonly axes: readonly AxisSummary[] }) {
  return (
    <>
      <div className="tscroll">
        <table className="tbl lm-matrix">
          <thead>
            <tr>
              <th scope="col" className="lm-stick">
                문헌
              </th>
              <th scope="col">연도</th>
              <th scope="col">겹침</th>
              {axes.map((a) => (
                <th key={a.name} scope="col" className={`ax${a.onlyMine ? ' mine' : ''}`} title={a.description}>
                  {a.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="me">
              <th scope="row" className="lm-stick">
                내 연구
              </th>
              <td />
              <td />
              {axes.map((a) => (
                <td key={a.name} className={`ax${a.onlyMine ? ' mine' : ''}`}>
                  <CoverageMark level="FULL" />
                </td>
              ))}
            </tr>
            {byOverlap(d.items).map((c) => (
              <tr key={c.id} className={selected === c.referenceId ? 'on' : ''}>
                <th scope="row" className="lm-stick">
                  <button
                    type="button"
                    className="lm-row"
                    aria-pressed={selected === c.referenceId}
                    onClick={() => onSelect(c.referenceId)}
                  >
                    {c.referenceTitle}
                  </button>
                </th>
                <td>{c.referenceYear ?? '–'}</td>
                <td>
                  <Overlap c={c} />
                </td>
                {axes.map((a) => (
                  <td key={a.name} className={`ax${a.onlyMine ? ' mine' : ''}`}>
                    <CoverageMark level={coverageOf(c, a.name)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="lm-legend" aria-label="비교표 읽는 법">
        {(['FULL', 'PARTIAL', 'NONE'] as const).map((l) => (
          <li key={l}>
            <CoverageMark level={l} /> {COVERAGE_LABELS[l]}
          </li>
        ))}
        {axes.some((a) => a.onlyMine) ? (
          <li>
            <span className="lm-mine-key" aria-hidden="true" /> 비교한 문헌에 없는 요소
          </li>
        ) : null}
      </ul>
    </>
  );
}
