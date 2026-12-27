import type { ReactNode } from 'react';

import { Icon } from './icons.tsx';

/** 확인받는 화면이 함께 쓰는 부품: 무엇을 정하는지, 핵심 한 줄, 추천, 근거, 선택지, 접은 자세한 내용, 아래 고정 단추 */

/** 맨 위: 무슨 확인인지, 어디의 일인지, 무엇을 정하는지 */
export function Lead({
  tag,
  place,
  title,
  children,
}: {
  readonly tag: string;
  readonly place?: string;
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="lead">
      <p className="lead-tag">
        <b>{tag}</b>
        {place !== undefined && place !== '' && <span>{place}</span>}
      </p>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** 눈에 띄어야 하는 상자. `wait` 는 답할 것, `rec` 는 추천이다 */
export function Callout({
  kind,
  title,
  children,
}: {
  readonly kind: 'wait' | 'rec';
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={`callout ${kind}`}>
      <b>{title}</b>
      {children}
    </div>
  );
}

/** 제목 하나와 내용. 접지 않는 핵심에만 쓴다 */
export function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** 접어 둔 내용의 묶음. 하나씩 눌러 편다 */
export function Folds({ children }: { readonly children: ReactNode }) {
  return <div className="folds">{children}</div>;
}
export function Fold({
  title,
  note,
  open = false,
  children,
}: {
  readonly title: string;
  readonly note?: string;
  readonly open?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <details className="fold" open={open}>
      <summary>
        {title}
        {note !== undefined && <span className="muted">{note}</span>}
        <Icon name="chevron" className="chevron" />
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

export interface FactView {
  readonly label: string;
  readonly value: string;
  readonly bar: number | null;
  readonly note: string | null;
}

/** 근거. 크기를 견줄 수 있는 값이면 0 을 가운데 둔 막대로 보인다. 색은 방향이 아니라 값이 있다는 것만 뜻한다 */
export function Facts({ facts }: { readonly facts: readonly FactView[] }) {
  const widest = Math.max(1, ...facts.map((f) => Math.abs(f.bar ?? 0)));
  return (
    <ul className="facts">
      {facts.map((f) => {
        const width = `${f.bar === null ? 0 : Math.max(1, (Math.abs(f.bar) / widest) * 50)}%`;
        return (
          <li key={f.label}>
            <span className="facts-top">
              {f.label} <b>{f.value}</b>
            </span>
            {f.bar !== null && (
              <span className="facts-bar" aria-hidden="true">
                <i style={f.bar < 0 ? { right: '50%', width } : { left: '50%', width }} />
              </span>
            )}
            {f.note !== null && <small>{f.note}</small>}
          </li>
        );
      })}
    </ul>
  );
}

/** 통과했는지 하나씩 */
export function Checks({
  items,
}: {
  readonly items: readonly { readonly name: string; readonly state: 'ok' | 'wait' | 'fail'; readonly detail: string | null }[];
}) {
  return (
    <ul className="check-list">
      {items.map((i) => (
        <li key={i.name} className={i.state}>
          <Icon name={i.state === 'ok' ? 'check' : i.state === 'fail' ? 'close' : 'alert'} />
          <span>
            {i.name}
            <span className="sr"> {i.state === 'ok' ? '통과' : i.state === 'fail' ? '실패' : '확인 필요'}</span>
            {i.detail !== null && <small>{i.detail}</small>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 선택지. 고르면 무엇이 달라지는지 함께 보인다 */
export function Options({
  options,
  recommend = null,
  picked,
  pick,
}: {
  readonly options: readonly { readonly label: string; readonly effect: string }[];
  readonly recommend?: number | null;
  readonly picked: number | null;
  readonly pick: (i: number) => void;
}) {
  return (
    <div className="options" role="radiogroup" aria-label="선택지">
      {options.map((o, i) => (
        <button key={o.label} role="radio" aria-checked={picked === i} onClick={() => pick(i)}>
          <span>
            <b>{o.label}</b>
            {recommend === i && <em>추천</em>}
            <small>{o.effect}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

/** 화면 아래에 고정한 단추. 있는 동안 아래 메뉴를 감춘다(`confirm.css`) */
export function Foot({ children }: { readonly children: ReactNode }) {
  return <div className="foot">{children}</div>;
}

/** 단계 막대: 지난 단계, 지금 단계, 남은 단계 */
export function Steps({
  steps,
  step,
  labels = false,
}: {
  readonly steps: readonly string[];
  readonly step: number;
  readonly labels?: boolean;
}) {
  return (
    <span className="steps-bar" role="img" aria-label={`${steps.length}단계 중 ${step + 1}단계, ${steps[step] ?? ''}`}>
      {steps.map((s, i) => (
        <i key={s} className={i < step ? 'done' : i === step ? 'now' : undefined}>
          {labels && s}
        </i>
      ))}
    </span>
  );
}
