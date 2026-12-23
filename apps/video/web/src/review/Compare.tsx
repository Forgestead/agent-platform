import { changedFields, type FieldValue, type ItemField } from '@api/item-fields.ts';
import type { ItemKey, PageRef } from '@api/stage-data.ts';
import { useSyncExternalStore } from 'react';

import { seconds } from '../lib/format.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { type DiffPart, wordDiff } from '../lib/word-diff.ts';
import { Refs } from './Refs.tsx';
import { useReview } from './review-context.tsx';

/**
 * 「앞 판 나란히」: 바뀐 항목 카드 안에 바뀐 칸만 앞 판 값과 이 판 값을 나란히 보인다(글은 낱말 단위로 빠짐/새로 표시).
 * 켜고 끈 것은 브라우저에 남긴다(`KEYS.compare`). 비교 대상은 검토 막대의 「N판 대비」와 같은 바로 앞 판이다.
 */
const listeners = new Set<() => void>();
let on = readText(KEYS.compare) === '1';

export const compareMode = {
  get: () => on,
  set(value: boolean): void {
    on = value;
    writeText(KEYS.compare, value ? '1' : null);
    listeners.forEach((fn) => fn());
  },
};

export function useCompareMode(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => on,
    () => on,
  );
}

/** 바뀐 항목 카드 안의 비교(앞 판 칸이 없거나 모드가 꺼져 있으면 그리지 않는다). */
export function PrevFields({ itemKey }: { readonly itemKey: ItemKey }) {
  const review = useReview();
  const mode = useCompareMode();
  const before = review.beforeFields?.get(itemKey);
  const after = review.fields.get(itemKey);
  if (!mode || before === undefined || after === undefined || review.diff.fromVersion === null) {
    return null;
  }
  const changed = changedFields(before, after);
  if (changed.length === 0) {
    return null;
  }
  return (
    <div className="prev" aria-label={`이전 버전(v${review.diff.fromVersion})과 비교`}>
      {changed.map((f) => (
        <div key={f.name} className="pf">
          <span className="pn">{f.name}</span>
          <Side label={`v${review.diff.fromVersion}`} value={f.before} other={f.after} side="before" />
          <Side label="이 버전" value={f.after} other={f.before} side="after" />
        </div>
      ))}
    </div>
  );
}

/** 앞 판에만 있는 항목(빠진 항목)을 앞 판 칸 그대로 보인다. */
export function RemovedItems() {
  const review = useReview();
  const mode = useCompareMode();
  const before = review.beforeFields;
  if (!mode || before === null) {
    return null;
  }
  const removed = Object.entries(review.diff.items).filter(([, s]) => s === 'removed');
  if (removed.length === 0) {
    return null;
  }
  return (
    <section className="card removed" aria-label="빠진 항목">
      <h2>
        빠진 항목 <span className="badge err">{removed.length}개</span>
        <span className="sp" />
        <span className="hint" style={{ fontWeight: 400 }}>
          v{review.diff.fromVersion}에 있던 값
        </span>
      </h2>
      {removed.map(([key]) => (
        <div key={key} className="itm removed">
          <div className="ih">
            <b>{removedName(key, before.get(key))}</b>
          </div>
          {(before.get(key) ?? []).map((f) => (
            <div key={f.name} className="pf one">
              <span className="pn">{f.name}</span>
              <Value value={f.value} />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function removedName(key: ItemKey, fields: readonly ItemField[] | undefined): string {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  const name = fields?.find((f) => f.name === '이름')?.value;
  if (kind === 'section') {
    return typeof name === 'string' ? `구성 「${name}」(${id})` : `구성 ${id}`;
  }
  return kind === 'scene' ? `장면 ${id}` : kind === 'message' ? `핵심 메시지 ${id}` : id;
}

function Side(props: {
  readonly label: string;
  readonly value: FieldValue | null;
  readonly other: FieldValue | null;
  readonly side: 'before' | 'after';
}) {
  const { value, other, side } = props;
  return (
    <div className={`ps ${side}`}>
      <span className="pl">{props.label}</span>
      {value === null ? (
        <span className="muted">(없음)</span>
      ) : typeof value === 'string' && (typeof other === 'string' || other === null) ? (
        <Words parts={side === 'before' ? wordDiff(value, other ?? '') : wordDiff(other ?? '', value)} side={side} />
      ) : (
        <Value value={value} />
      )}
    </div>
  );
}

function Words({ parts, side }: { readonly parts: readonly DiffPart[]; readonly side: 'before' | 'after' }) {
  const shown = parts.filter((p) => p.kind === 'same' || (side === 'before' ? p.kind === 'del' : p.kind === 'ins'));
  if (shown.length === 0) {
    return <span className="muted">(빈 글)</span>;
  }
  return (
    <span className="pv">
      {shown.map((p, i) =>
        p.kind === 'same' ? <span key={i}>{p.text}</span> : p.kind === 'del' ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>,
      )}
    </span>
  );
}

function Value({ value }: { readonly value: FieldValue }) {
  if (typeof value === 'number') {
    return <span className="pv num">{seconds(value)}</span>;
  }
  if (typeof value === 'string') {
    return value === '' ? <span className="muted">(빈 글)</span> : <span className="pv">{value}</span>;
  }
  const refs = value as readonly PageRef[];
  return refs.length === 0 ? <span className="muted">(없음)</span> : <Refs refs={refs} />;
}
