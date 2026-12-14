import { SHOT_LABELS, SHOT_TYPES, type ScenesData, type ScriptData, type ShotType } from '@api/stage-data.ts';
import { spans, timeRange, timecode } from '@api/timecode.ts';

import { seconds } from '../../lib/format.ts';
import { Item } from '../../review/Item.tsx';
import { Refs } from '../../review/Refs.tsx';
import { SegBar } from '../../ui/SegBar.tsx';

/** 촬영/화면 종류의 색은 종류에 붙는다(순위가 아니라). 여섯 종류라 범주 색 8개 안에서 고정 칸을 쓴다. */
function shotColor(shot: ShotType): string {
  return `var(--series-${SHOT_TYPES.indexOf(shot) + 1})`;
}

/** ⑤ 장면 본문: 장면 길이 띠(종류별 색 + 범례)와 스토리보드 격자(화면 설명, 내레이션, 출처, 종류, 메모). */
export function ScenesBody({ data, script }: { readonly data: ScenesData; readonly script: ScriptData | null }) {
  const used = SHOT_TYPES.filter((t) => data.scenes.some((s) => s.shot === t));
  const sectionName = (id: string | null) => (id === null ? null : (script?.sections.find((s) => s.id === id)?.name ?? id));
  // 장면마다 영상 안의 시작~끝 시각(장면 초를 차례로 더한 값)
  const times = spans(data.scenes);
  return (
    <>
      <section className="card">
        <h2>
          장면 <span className="badge gray">{data.scenes.length}개</span>
          <span className="sp" />
          <span className="badge num">
            모두 {seconds(data.totalSec)}
            {script !== null && ` · 대본 ${seconds(script.totalSec)}`}
          </span>
        </h2>
        <SegBar
          label="장면 길이(종류별 색)"
          parts={data.scenes.map((s, i) => ({
            key: String(s.no),
            value: s.seconds,
            color: shotColor(s.shot),
            label: `장면 ${s.no} ${SHOT_LABELS[s.shot]} ${timeRange(times[i]!)}`,
            tip: (
              <>
                <b>
                  장면 {s.no} · {SHOT_LABELS[s.shot]}
                </b>
                {timeRange(times[i]!)} · {seconds(s.seconds)} · {s.visual.length > 60 ? `${s.visual.slice(0, 60)}…` : s.visual}
              </>
            ),
          }))}
          axis={
            <>
              <span>0:00</span>
              <span>{timecode(data.totalSec)}</span>
            </>
          }
        />
        <div className="legend" style={{ marginTop: 10 }} aria-label="촬영/화면 종류">
          {used.map((t) => (
            <span key={t}>
              <span className="swatch" style={{ background: shotColor(t) }} />
              {SHOT_LABELS[t]} {data.scenes.filter((s) => s.shot === t).length}
            </span>
          ))}
        </div>
      </section>
      <section className="sb" aria-label="스토리보드">
        {data.scenes.map((s, i) => (
          <Item
            key={s.no}
            itemKey={`scene:${s.no}`}
            title={
              <>
                <b>장면 {s.no}</b>
                <span className="tc" title="영상 안의 시작~끝 시각(장면 초를 차례로 더한 값)">
                  {timeRange(times[i]!)}
                </span>
              </>
            }
          >
            <div className="frame">
              <span className="swatch" style={{ background: shotColor(s.shot) }} />
              <span>{s.visual}</span>
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span className="badge num">{seconds(s.seconds)}</span>
              <span className="badge">
                <span className="swatch" style={{ background: shotColor(s.shot), width: 8, height: 8 }} />
                {SHOT_LABELS[s.shot]}
              </span>
              {sectionName(s.sectionId) !== null && <span className="badge gray">구성: {sectionName(s.sectionId)}</span>}
            </div>
            {s.narration !== '' && <div className="narr" style={{ fontSize: 13 }}>{s.narration}</div>}
            <Refs refs={s.sources} />
            {s.note !== '' && <div className="hint">메모: {s.note}</div>}
          </Item>
        ))}
      </section>
    </>
  );
}
