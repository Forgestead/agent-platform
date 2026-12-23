import type { PlanData } from '@api/stage-data.ts';

import { seconds } from '../../lib/format.ts';
import { Item } from '../../review/Item.tsx';
import { Refs } from '../../review/Refs.tsx';
import { SegBar, seriesColor } from '../../ui/SegBar.tsx';

const META: readonly { readonly field: 'title' | 'audience' | 'goal' | 'durationSec' | 'tone'; readonly label: string }[] = [
  { field: 'title', label: '제목' },
  { field: 'audience', label: '대상 시청자' },
  { field: 'goal', label: '목표' },
  { field: 'durationSec', label: '길이' },
  { field: 'tone', label: '말투' },
];

/** ③ 기획 본문: 메타 카드, 핵심 메시지, 구성 비율 막대와 구성 카드(초, 요약, 쓸 자료). 카드마다 코멘트. */
export function PlanBody({ data }: { readonly data: PlanData }) {
  const total = data.sections.reduce((s, x) => s + x.seconds, 0);
  const diff = total - data.durationSec;
  return (
    <>
      <section className="meta">
        {META.map((m) => (
          <Item key={m.field} itemKey={`meta:${m.field}`} title={<span className="lab">{m.label}</span>}>
            <div className="val">{m.field === 'durationSec' ? seconds(data.durationSec) : data[m.field]}</div>
          </Item>
        ))}
      </section>
      <section className="card">
        <h2>핵심 메시지</h2>
        <div className="msgs">
          {data.keyMessages.map((msg, i) => (
            <Item
              key={i}
              itemKey={`message:${i + 1}`}
              title={
                <span className="val msg">
                  <b className="num">{i + 1}.</b> {msg}
                </span>
              }
            />
          ))}
        </div>
      </section>
      <section className="card">
        <h2>
          구성 <span className="badge gray">{data.sections.length}개</span>
          <span className="sp" />
          <span className={`badge ${Math.abs(diff) <= Math.max(5, data.durationSec * 0.1) ? 'ok' : 'wait'}`}>
            합계 {seconds(total)} / 길이 {seconds(data.durationSec)}
            {diff !== 0 && ` (${diff > 0 ? '+' : '-'}${seconds(Math.abs(diff))})`}
          </span>
        </h2>
        <SegBar
          label="구성별 길이"
          scale={data.durationSec}
          parts={data.sections.map((s, i) => ({
            key: s.id,
            value: s.seconds,
            color: seriesColor(i, data.sections.length),
            label: `${i + 1}. ${s.name}`,
            tip: (
              <>
                <b>
                  {i + 1}. {s.name}
                </b>
                {seconds(s.seconds)} · 전체의 {Math.round((s.seconds / Math.max(total, 1)) * 100)}%
              </>
            ),
          }))}
          axis={
            <>
              <span>0초</span>
              <span>{total < data.durationSec ? `길이 ${seconds(data.durationSec)}` : `합계 ${seconds(total)}`}</span>
            </>
          }
        />
        <div className="sections" style={{ marginTop: 14 }}>
          {data.sections.map((s, i) => (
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
              aside={<span className="badge num">{seconds(s.seconds)}</span>}
            >
              <div className="val">{s.summary}</div>
              <Refs refs={s.materials} />
            </Item>
          ))}
        </div>
      </section>
    </>
  );
}
