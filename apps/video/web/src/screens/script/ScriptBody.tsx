import type { PlanData, ScriptData } from '@api/stage-data.ts';

import { seconds } from '../../lib/format.ts';
import { Item } from '../../review/Item.tsx';
import { Alert } from '../../ui/icons.tsx';
import { seriesColor } from '../../ui/SegBar.tsx';
import { tipHandlers } from '../../ui/tip.tsx';

/**
 * ④ 대본 본문: 읽는 시간 미터 목록(구성마다 배정한 초를 눈금으로, 넘치면 상태색 + 아이콘 + 「넘침」 글)과
 * 구성 카드(내레이션, 화면 글). 읽는 시간은 서버가 공백을 뺀 글자 수 / 7 로 계산한 값이다.
 */
export function ScriptBody({ data, plan }: { readonly data: ScriptData; readonly plan: PlanData | null }) {
  const over = data.sections.filter((s) => s.overflow);
  const target = plan?.durationSec ?? null;
  // 모든 줄이 같은 눈금을 쓴다 — 구성끼리 길이를 견줄 수 있게.
  const scale = Math.max(0.1, ...data.sections.flatMap((s) => [s.seconds, s.readingSec]));
  return (
    <>
      <section className="card">
        <h2>
          읽는 시간
          <span className="sp" />
          <span className="hint" style={{ fontWeight: 400 }}>
            한국어 초당 7자(공백 제외) · 눈금은 배정한 초
          </span>
        </h2>
        <div className="stats" style={{ marginBottom: 14 }}>
          <div className="stat">
            <div className="l">배정 합계</div>
            <div className="v">{seconds(data.totalSec)}</div>
          </div>
          <div className="stat">
            <div className="l">읽는 시간 합계</div>
            <div className="v">{seconds(data.readingTotalSec)}</div>
          </div>
          {target !== null && (
            <div className="stat">
              <div className="l">기획 목표</div>
              <div className="v">{seconds(target)}</div>
            </div>
          )}
          <div className="stat">
            <div className="l">넘친 구성</div>
            <div className="v" style={over.length > 0 ? { color: 'var(--err)' } : undefined}>
              {over.length}개
            </div>
          </div>
        </div>
        <div className="meters" role="list" aria-label="구성별 읽는 시간">
          {data.sections.map((s, i) => {
            return (
              <div key={s.id} className="meter" role="listitem">
                <span className="mn" title={s.name}>
                  {i + 1}. {s.name}
                </span>
                <span
                  className="mt"
                  tabIndex={0}
                  aria-label={`${s.name}: 읽는 시간 ${seconds(s.readingSec)}, 배정 ${seconds(s.seconds)}${s.overflow ? ', 넘침' : ''}`}
                  {...tipHandlers(
                    <>
                      <b>
                        {i + 1}. {s.name}
                      </b>
                      읽는 시간 {seconds(s.readingSec)} / 배정 {seconds(s.seconds)}
                      {s.overflow && ` · ${seconds(Math.round((s.readingSec - s.seconds) * 10) / 10)} 넘침`}
                    </>,
                  )}
                >
                  <i className={s.overflow ? 'over' : ''} style={{ width: `${(s.readingSec / scale) * 100}%` }} />
                  <span className="lim" style={{ left: `calc(${(s.seconds / scale) * 100}% - 1px)` }} />
                </span>
                <span className="mv">
                  {s.overflow ? (
                    <span className="ov">
                      <Alert /> 넘침
                    </span>
                  ) : null}{' '}
                  {seconds(s.readingSec)} / {seconds(s.seconds)}
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <section className="sections">
        {data.sections.map((s, i) => {
          const planned = plan?.sections.find((p) => p.id === s.id);
          return (
            <Item
              key={s.id}
              itemKey={`section:${s.id}`}
              title={
                <>
                  <span className="swatch" style={{ background: seriesColor(i, data.sections.length) }} />
                  <b>
                    {i + 1}. {s.name}
                  </b>
                  <span className="badge gray">{s.id}</span>
                </>
              }
              aside={
                <>
                  {s.overflow && (
                    <span className="over-note">
                      <Alert /> {seconds(Math.round((s.readingSec - s.seconds) * 10) / 10)} 넘침
                    </span>
                  )}
                  <span className="badge num" title="읽는 시간 / 배정">
                    {seconds(s.readingSec)} / {seconds(s.seconds)}
                  </span>
                </>
              }
            >
              {planned !== undefined && <div className="hint">기획: {planned.summary}</div>}
              <div className="lab">내레이션</div>
              <div className="narr">{s.narration}</div>
              <div className="ost">
                <span className="lab">화면 글</span> {s.onScreenText === '' ? <span className="muted">(없음)</span> : s.onScreenText}
              </div>
            </Item>
          );
        })}
      </section>
    </>
  );
}
