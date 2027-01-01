import type { PerformanceView, RetentionPoint } from '@api/performance.ts';
import { type KeyboardEvent, type PointerEvent, useState } from 'react';

import { api, type VideoRef } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { linePoints, nearest, percent, placeText, scaleMax } from '../../lib/retention.ts';
import { useLoad } from '../../lib/use-load.ts';

/** 공개한 영상의 성과: 평균 시청 비율, 시청 지속, 많이 나간 구간. 「업로드」와 「채널」 화면이 함께 쓴다. */
export function Performance({ video }: { readonly video: VideoRef }) {
  const own = typeof video === 'number';
  const { data, error } = useLoad(
    `performance:${video}`,
    () => api.performance(video),
    () => false,
  );
  if (error !== null) {
    return <div className="callout warn">성과를 불러오지 못했습니다: {error}</div>;
  }
  if (data === null) {
    return <div className="skel" style={{ width: '45%' }} />;
  }
  return (
    <div className="perf">
      <p className="hint">
        {data.avgViewPct === null
          ? '시청 비율은 공개하고 1~2일 뒤에 집계됩니다.'
          : `한 번 볼 때 평균 ${Math.round(data.avgViewPct)}%를 시청했습니다.`}{' '}
        {own && '새 기획과 주제 후보 추천에 근거로 쓰입니다. '}
        {ago(data.readAt)} 불러옴
      </p>
      {data.retention !== null && <Retention data={data} points={data.retention} />}
      {data.retention === null && data.avgViewPct !== null && <p className="hint">조회수가 적어 시청 지속 그래프가 아직 없습니다.</p>}
    </div>
  );
}

function Retention({ data, points }: { readonly data: PerformanceView; readonly points: readonly RetentionPoint[] }) {
  const [at, setAt] = useState<number | null>(null);
  const max = scaleMax(points);
  const y = (watch: number) => 100 - (watch / max) * 100;
  const on = at === null ? null : points[at]!;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(nearest(points, (e.clientX - box.left) / box.width));
  };
  const step = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (by !== 0) {
      e.preventDefault();
      setAt((i) => Math.min(points.length - 1, Math.max(0, i === null ? 0 : i + by)));
    }
  };
  return (
    <figure className="ret">
      <figcaption>시청 지속(그 자리를 보고 있던 비율)</figcaption>
      <div className="ret-body">
        <div className="ret-y" aria-hidden>
          <span>{percent(max)}</span>
          <span>{percent(max / 2)}</span>
          <span>0%</span>
        </div>
        <div
          className="ret-plot"
          role="img"
          aria-label={`시청 지속 그래프. 처음 ${percent(points[0]!.watch)}, 끝 ${percent(points.at(-1)!.watch)}. 좌우 화살표로 값을 봅니다.`}
          tabIndex={0}
          onPointerMove={move}
          onPointerLeave={() => setAt(null)}
          onKeyDown={step}
          onBlur={() => setAt(null)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {data.drops.map((d) => (
              <rect key={d.from.at} className="ret-drop" x={d.from.at * 100} y={0} width={(d.to.at - d.from.at) * 100} height={100} />
            ))}
            {[0, 50, 100].map((v) => (
              <line key={v} className="ret-grid" x1={0} x2={100} y1={v} y2={v} />
            ))}
            <polyline className="ret-line" points={linePoints(points, max)} />
          </svg>
          {on !== null && (
            <>
              <span className="ret-cross" style={{ left: `${on.at * 100}%` }} />
              <span className="ret-dot" style={{ left: `${on.at * 100}%`, top: `${y(on.watch)}%` }} />
              <span className={`ret-tip${on.at > 0.6 ? ' left' : ''}`} style={{ left: `${on.at * 100}%` }}>
                <b>{percent(on.watch)}</b> {placeText(on.at, data.videoSec)}
              </span>
            </>
          )}
        </div>
        <div className="ret-x" aria-hidden>
          <span>{placeText(0, data.videoSec)}</span>
          <span>{placeText(0.5, data.videoSec)}</span>
          <span>{placeText(1, data.videoSec)}</span>
        </div>
      </div>
      {data.drops.length > 0 && (
        <ul className="ret-drops">
          {data.drops.map((d) => (
            <li key={d.from.at}>
              <span className="ret-key" aria-hidden />
              많이 나간 구간: {placeText(d.from.at, data.videoSec)}~{placeText(d.to.at, data.videoSec)}, {percent(d.from.watch)}에서{' '}
              {percent(d.to.watch)}로{d.chapter !== null && ` (${d.chapter})`}
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary>표로 보기</summary>
        <table className="ret-table">
          <thead>
            <tr>
              <th scope="col">위치</th>
              <th scope="col">시청 비율</th>
            </tr>
          </thead>
          <tbody>
            {[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((v) => {
              const p = points[nearest(points, v)]!;
              return (
                <tr key={v}>
                  <td>{placeText(p.at, data.videoSec)}</td>
                  <td>{percent(p.watch)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
