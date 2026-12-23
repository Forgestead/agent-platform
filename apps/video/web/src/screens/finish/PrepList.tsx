import { type Scene, SHOT_TYPES } from '@api/stage-data.ts';
import { useMemo, useState } from 'react';

import { copyText } from '../../lib/clipboard.ts';
import { seconds } from '../../lib/format.ts';
import { parseChecked, prepGroups, prepText } from '../../lib/prep.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { Refs } from '../../review/Refs.tsx';
import { useReview } from '../../review/review-context.tsx';
import { toast } from '../../ui/toast.tsx';

/** 준비 목록: 장면을 촬영/화면 종류별로 묶어 체크한다. 체크는 장면 판마다 이 브라우저에 남는다. */
export function PrepList({ versionId, scenes }: { readonly versionId: number; readonly scenes: readonly Scene[] }) {
  const review = useReview();
  const key = KEYS.prepPrefix + versionId;
  const [checked, setChecked] = useState<ReadonlySet<number>>(() => parseChecked(readText(key)));
  const groups = useMemo(() => prepGroups(scenes), [scenes]);
  const save = (next: ReadonlySet<number>) => {
    setChecked(next);
    writeText(key, next.size === 0 ? null : JSON.stringify([...next].sort((a, b) => a - b)));
  };
  const toggle = (no: number) => {
    const next = new Set(checked);
    if (next.has(no)) {
      next.delete(no);
    } else {
      next.add(no);
    }
    save(next);
  };
  const copy = async () => {
    if (await copyText(prepText(groups, checked, review.assetNames))) {
      toast('준비 목록을 복사했습니다(마크다운 체크 상자).', 'ok');
    } else {
      toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하세요.', 'err');
    }
  };
  const done = scenes.filter((s) => checked.has(s.no)).length;
  return (
    <section className="card">
      <h2>
        준비 목록{' '}
        <span className={`badge num ${done === scenes.length && scenes.length > 0 ? 'ok' : 'gray'}`}>
          {done} / {scenes.length}
        </span>
        <span className="sp" />
        {done > 0 && (
          <button type="button" className="btn sm" onClick={() => save(new Set())}>
            체크 초기화
          </button>
        )}
        <button type="button" className="btn sm" onClick={() => void copy()} title="종류별 체크 목록을 마크다운 글로 복사합니다">
          목록 복사
        </button>
      </h2>
      <div className="prep">
        {groups.map((g) => {
          const n = g.items.filter((i) => checked.has(i.no)).length;
          return (
            <div key={g.shot} className="pg" role="group" aria-label={`${g.label} ${n}/${g.items.length}`}>
              <div className="pgh">
                <span className="swatch" style={{ background: `var(--series-${SHOT_TYPES.indexOf(g.shot) + 1})` }} />
                <b>{g.label}</b>
                <span className="hint num">
                  {n} / {g.items.length} · {seconds(g.items.reduce((a, i) => a + i.seconds, 0))}
                </span>
              </div>
              {g.items.map((it) => (
                <label key={it.no} className={`pi ${checked.has(it.no) ? 'on' : ''}`}>
                  <input type="checkbox" checked={checked.has(it.no)} onChange={() => toggle(it.no)} />
                  <span className="pt">
                    <span className="row" style={{ gap: 6 }}>
                      <b>장면 {it.no}</b>
                      <span className="tc">{it.time}</span>
                    </span>
                    <span className="pvis">{it.visual}</span>
                    {it.note !== '' && <span className="hint">메모: {it.note}</span>}
                    <Refs refs={it.sources} />
                  </span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
