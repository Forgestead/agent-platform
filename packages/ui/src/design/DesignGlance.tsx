import { Fragment, type ReactNode } from 'react';

import {
  type ChangeKind,
  type DesignGlance,
  type DesignQuestion,
  type FileRow,
  type FlowStep,
  pickedOf,
  type Place,
  type ScreenArea,
} from './brief.ts';

/**
 * 설계안을 한눈에 보이는 부품(개발 화면과 모바일이 함께 쓴다). 꼴은 `styles/design.css` 다.
 * 글은 에이전트가 쓴 것이라 모두 React 의 글로만 그린다. `코드` 표시만 알아본다.
 */

const Text = ({ s }: { readonly s: string }) =>
  s
    .replace(/\*\*/g, '')
    .split(/`([^`]+)`/)
    .map((x, i) => (i % 2 === 1 ? <code key={i}>{x}</code> : <Fragment key={i}>{x}</Fragment>));

/** 코드 이름이나 주소. 이미 `코드` 로 적었으면 표시를 뺀다 */
const Code = ({ s }: { readonly s: string }) => <code>{s.replace(/`/g, '')}</code>;

const TONE: Readonly<Record<ChangeKind, string>> = { 새로: 'new', 수정: 'mod', 삭제: 'del', 그대로: 'same' };
const Kind = ({ k }: { readonly k: ChangeKind }) => <span className={`dz-kind ${TONE[k]}`}>{k}</span>;

function Section({ title, note, children }: { readonly title: string; readonly note?: string; readonly children: ReactNode }) {
  return (
    <section className="dz-sec">
      <h3>
        {title}
        {note !== undefined ? <small>{note}</small> : null}
      </h3>
      {children}
    </section>
  );
}

/** 맨 위: 한 줄 결론과 규모 */
export function GlanceTop({ g, type }: { readonly g: DesignGlance; readonly type: string | null }) {
  const count = (k: ChangeKind) => g.files.filter((f) => f.kind === k).length;
  const facts = [
    type,
    ...(
      [
        ['새로', '새 파일'],
        ['수정', '수정할 파일'],
        ['삭제', '삭제할 파일'],
      ] as const
    ).map(([k, label]) => (count(k) > 0 ? `${label} ${count(k)}개` : null)),
  ].filter((x) => x !== null);
  return (
    <div className="dz dz-top">
      <p>
        <Text s={g.conclusion} />
      </p>
      {facts.length > 0 ? (
        <ul>
          {facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** 정할 것. 추천이 먼저 골라져 있다 */
export function Questions({
  list,
  picks,
  onPick,
  name,
  disabled = false,
}: {
  readonly list: readonly DesignQuestion[];
  readonly picks: Readonly<Record<number, number>>;
  readonly onPick: (question: number, option: number) => void;
  /** 라디오 묶음의 이름(한 화면에 하나) */
  readonly name: string;
  readonly disabled?: boolean;
}) {
  const at = pickedOf(list, picks);
  return (
    <div className="dz dz-ask">
      <b className="dz-tag">정할 것 {list.length}개</b>
      {list.map((q, i) => (
        <fieldset key={i} disabled={disabled}>
          <legend>
            <Text s={q.title} />
          </legend>
          {q.why !== '' ? (
            <p>
              <Text s={q.why} />
            </p>
          ) : null}
          <div className="dz-opts">
            {q.options.map((o, j) => (
              <label key={j}>
                <input type="radio" name={`${name}-${i}`} checked={at[i] === j} onChange={() => onPick(i, j)} />
                <span>
                  <b>
                    <Text s={o.label} />
                  </b>
                  {o.recommended ? <em>추천</em> : null}
                  <small>
                    <Text s={o.effect} />
                  </small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/** 본문: 달라지는 점, 화면 스케치, 흐름, 주의할 점 */
export function GlanceBody({ g }: { readonly g: DesignGlance }) {
  return (
    <div className="dz">
      <Section title="무엇이 달라지나">
        <table className="dz-diff">
          <thead>
            <tr>
              <th scope="col">
                <span className="dz-sr">항목</span>
              </th>
              <th scope="col">지금</th>
              <th scope="col">바뀐 뒤</th>
            </tr>
          </thead>
          <tbody>
            {g.changes.map((c, i) => (
              <tr key={i}>
                <th scope="row">
                  <Text s={c.what} />
                </th>
                <td>
                  <Text s={c.now} />
                </td>
                <td>
                  <Text s={c.next} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      {g.screen.length > 0 ? (
        <Section title="화면 스케치" note="배치를 짐작하기 위한 그림입니다">
          <Sketch name={g.screenName} areas={g.screen} />
        </Section>
      ) : null}
      {g.flow.length > 0 ? (
        <Section title="어떻게 이어지나">
          <Flow steps={g.flow} />
        </Section>
      ) : null}
      {g.cautions.length > 0 ? (
        <Section title="주의할 점">
          <ul className="dz-list">
            {g.cautions.map((c, i) => (
              <li key={i}>
                <Text s={c} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

const Flow = ({ steps }: { readonly steps: readonly FlowStep[] }) => (
  <ol className="dz-flow">
    {steps.map((s, i) => (
      <li key={i} className={TONE[s.kind]}>
        <b>
          <Text s={s.what} />
        </b>
        <Code s={s.where} />
        {s.kind !== '그대로' ? <Kind k={s.kind} /> : null}
      </li>
    ))}
  </ol>
);

/** 바뀌는 파일. 묶음은 처음 나온 순서대로 */
export function FilesTable({ files }: { readonly files: readonly FileRow[] }) {
  const groups = [...new Set(files.map((f) => f.group))];
  return (
    <div className="dz dz-files">
      {groups.map((name) => (
        <section key={name}>
          <h4>{name}</h4>
          <ul>
            {files
              .filter((f) => f.group === name)
              .map((f, i) => (
                <li key={i}>
                  <Code s={f.path} />
                  <Kind k={f.kind} />
                  <span>
                    <Text s={f.what} />
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const SLOTS: readonly { readonly cls: string; readonly place: Place }[] = [
  { cls: 'top', place: '위' },
  { cls: 'left', place: '왼쪽' },
  { cls: 'mid', place: '가운데' },
  { cls: 'right', place: '오른쪽' },
  { cls: 'bottom', place: '아래' },
  { cls: 'pop', place: '창' },
];

function Sketch({ name, areas }: { readonly name: string; readonly areas: readonly ScreenArea[] }) {
  const slot = (cls: string, place: Place) => {
    const mine = areas.filter((a) => a.place === place);
    return mine.length === 0 ? null : (
      <div key={cls} className={`dz-slot ${cls}`}>
        {mine.map((a, i) => (
          <Area key={i} a={a} />
        ))}
      </div>
    );
  };
  const row = SLOTS.slice(1, 4).map((s) => slot(s.cls, s.place));
  return (
    <div className="dz-screen">
      {name !== '' ? (
        <div className="dz-bar">
          <Text s={name} />
        </div>
      ) : null}
      {slot('top', '위')}
      {row.some((x) => x !== null) ? <div className="dz-row">{row}</div> : null}
      {slot('bottom', '아래')}
      {slot('pop', '창')}
    </div>
  );
}

function Area({ a }: { readonly a: ScreenArea }) {
  return (
    <div className={`dz-area ${a.kind === null ? '' : TONE[a.kind]}`}>
      <div className="dz-name">
        <b>
          <Text s={a.name} />
        </b>
        {a.kind !== null && a.kind !== '그대로' ? <Kind k={a.kind} /> : null}
      </div>
      {a.shape === '지도' ? <MapArt /> : a.shape === '차트' ? <ChartArt /> : null}
      {a.shape === '표' ? (
        <div className="dz-grid" style={{ gridTemplateColumns: `repeat(${Math.min(a.items.length, 6)}, minmax(0, 1fr))` }}>
          {a.items.slice(0, 6).map((x, i) => (
            <span key={i}>
              <Text s={x} />
            </span>
          ))}
          {Array.from({ length: Math.min(a.items.length, 6) * 2 }, (_, i) => (
            <i key={i} aria-hidden="true" />
          ))}
        </div>
      ) : (
        <ul className={`dz-items ${a.shape === '입력' ? 'input' : a.shape === '버튼' ? 'button' : ''}`}>
          {a.items.map((x, i) => (
            <li key={i}>
              <Text s={x} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const MapArt = () => (
  <svg className="dz-art" viewBox="0 0 320 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g className="road">
      <path d="M0 48 L320 30" />
      <path d="M0 126 L320 138" />
      <path d="M78 0 L62 170" />
      <path d="M236 0 L258 170" />
    </g>
    <path className="zone" d="M72 38 L166 22 L246 42 L264 104 L212 150 L106 144 L58 98 Z" />
  </svg>
);
const ChartArt = () => (
  <svg className="dz-art" viewBox="0 0 320 110" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    {[52, 74, 40, 88, 64].map((h, i) => (
      <rect key={i} className="dz-col" x={38 + i * 52} y={100 - h} width="30" height={h} rx="3" />
    ))}
  </svg>
);
