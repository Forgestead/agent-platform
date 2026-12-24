import type { ComparisonsView } from '@api/views.ts';
import { type ReactNode, useMemo, useState } from 'react';

import { useFlash } from '../../../lib/flash.ts';
import type { Resource } from '../../../lib/resource.ts';
import { setQuery } from '../../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../../ui/bits.tsx';
import { Check, Layers, Target, Warn } from '../../../ui/icons.tsx';
import { gapIdea } from '../../experiments/next-idea.ts';
import { RadialLegend, RadialView } from './RadialView.tsx';
import { RunBar } from './RunBar.tsx';
import { Detail, RankList, ToExperiment } from './SidePanel.tsx';
import { type AxisSummary, axisSummary, byOverlap, isAlert, yearRange } from './summary.ts';
import { MatrixView, YearView } from './TableViews.tsx';

type View = 'map' | 'years' | 'matrix';
const VIEWS: readonly { readonly id: View; readonly label: string }[] = [
  { id: 'map', label: '관계도' },
  { id: 'years', label: '연도순' },
  { id: 'matrix', label: '비교표' },
];
const NARROW = '(max-width: 1060px)';

/**
 * 문헌의 「한눈에」: 내 연구와 선행연구의 관계. 위에서부터 찾기, 결론(겹치는가, 뒷받침하는가), 그림 셋과 상세, 차별점과 공백.
 * 고른 문헌은 주소의 `ref` 에 둔다.
 */
export function LiteratureMap({
  projectId,
  comps,
  focusId,
}: {
  readonly projectId: number;
  readonly comps: Resource<ComparisonsView>;
  readonly focusId: number | null;
}) {
  const [view, setView] = useState<View>('map');
  const posFlash = useFlash(['positioning']);
  const d = comps.data;
  const ranked = useMemo(() => byOverlap(d?.items ?? []), [d]);
  const axes = useMemo(() => (d === null ? [] : axisSummary(d)), [d]);
  if (d === null) {
    return (
      <div className="card">
        {comps.error === null ? <Skeleton lines={5} /> : <div className="callout err">비교 기록을 불러오지 못했습니다: {comps.error}</div>}
      </div>
    );
  }
  const picked = ranked.find((c) => c.referenceId === focusId) ?? null;
  const select = (id: number) => {
    const same = picked?.referenceId === id;
    setQuery({ tab: 'compare', ref: same ? null : id });
    // 좁은 화면은 상세가 그림 아래에 있어 거기로 옮긴다
    if (!same && window.matchMedia(NARROW).matches) {
      setTimeout(() => document.getElementById('lm-side')?.scrollIntoView({ block: 'start' }), 0);
    }
  };

  if (ranked.length === 0) {
    return (
      <div className="lm">
        <RunBar projectId={projectId} comps={d} />
        <section className="card">
          <Empty icon={<Layers size={22} />} title="아직 비교한 선행연구가 없습니다">
            <p>
              「선행연구 찾기」를 누르면 논문을 찾아 추가하고, 내 연구와 겹치는지, 내 주장을 뒷받침하는지 이 화면에 정리합니다. 가지고 있는
              PDF는 <AppLink href="/literature?tab=library">서재</AppLink>에 추가하세요.
            </p>
          </Empty>
        </section>
      </div>
    );
  }

  const legacy = ranked.filter((c) => c.overlap === null).length;
  return (
    <div className="lm">
      <RunBar projectId={projectId} comps={d} />
      <Verdict d={d} axes={axes} onSelect={select} />

      <div className="lm-grid">
        <section className="card lm-main" aria-label="관계 보기">
          <div className="lm-bar">
            <div className="seg sm" role="group" aria-label="보는 방법">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={view === v.id ? 'on' : ''}
                  aria-pressed={view === v.id}
                  onClick={() => setView(v.id)}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          {view === 'map' ? (
            <>
              <RadialView items={ranked} selected={picked?.referenceId ?? null} onSelect={select} />
              <RadialLegend hasAbstract={ranked.some((c) => c.basis === 'ABSTRACT')} />
            </>
          ) : view === 'years' ? (
            <YearView items={ranked} selected={picked?.referenceId ?? null} onSelect={select} />
          ) : (
            <MatrixView d={d} axes={axes} selected={picked?.referenceId ?? null} onSelect={select} />
          )}
          {legacy > 0 ? (
            <p className="hint">이전 버전에서 비교한 {legacy}편은 겹침 정도가 없어 관계도에 없습니다. 다시 비교하면 나타납니다.</p>
          ) : null}
          {d.uncompared.length > 0 ? (
            <details className="fold">
              <summary>아직 비교하지 않은 문헌 {d.uncompared.length}편</summary>
              <ul className="fold-body lm-rest">
                {d.uncompared.map((r) => (
                  <li key={r.id}>
                    <AppLink href={`/literature?tab=library&ref=${r.id}`}>{r.title}</AppLink>
                    {r.year === null ? null : <span className="muted"> {r.year}</span>}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
        <aside className="card lm-side" id="lm-side" aria-label={picked === null ? '문헌 목록' : '문헌 상세'}>
          {picked === null ? (
            <RankList items={ranked} onSelect={select} />
          ) : (
            <Detail key={picked.id} c={picked} projectId={projectId} onClose={() => setQuery({ ref: null })} />
          )}
        </aside>
      </div>

      <div className={`pos-grid${posFlash ? ' flash' : ''}`}>
        <PosCard
          title="차별점"
          sub={`비교한 ${d.items.length}편에 없는 것`}
          icon={<Target size={14} />}
          items={d.positioning?.differentiators ?? []}
        />
        <PosCard
          title="공백과 기회"
          sub={`비교한 ${d.items.length}편이 다루지 않은 것`}
          icon={<Warn size={14} />}
          items={d.positioning?.gaps ?? []}
          toExperiment
        />
      </div>
    </div>
  );
}

/** 결론 먼저: 겹치는 연구가 있는가, 무엇이 뒷받침하는가, 내 연구만의 요소는 무엇인가. */
function Verdict({
  d,
  axes,
  onSelect,
}: {
  readonly d: ComparisonsView;
  readonly axes: readonly AxisSummary[];
  readonly onSelect: (id: number) => void;
}) {
  const alerts = byOverlap(d.items).filter(isAlert);
  const backs = d.items.filter((c) => c.backs).length;
  const mine = axes.filter((a) => a.onlyMine);
  return (
    <section className="card lm-verdict" aria-label="요약">
      <div className={`lm-answer${alerts.length > 0 ? ' alert' : ''}`}>
        <span className="lm-answer-i">{alerts.length > 0 ? <Warn size={18} /> : <Check size={18} />}</span>
        <div>
          <h2>
            {alerts.length > 0
              ? `핵심 주장이 겹칠 수 있는 연구가 ${alerts.length}편 있습니다`
              : '핵심 주장이 크게 겹치는 연구는 보이지 않습니다'}
          </h2>
          {alerts.length > 0 ? (
            <div className="chips">
              {alerts.slice(0, 4).map((c) => (
                <button key={c.id} type="button" className="chip warn" onClick={() => onSelect(c.referenceId)} title={c.referenceTitle}>
                  <span>{c.referenceTitle}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="hint">비교한 {d.items.length}편 기준입니다. 아직 찾지 못한 연구가 있을 수 있습니다.</p>
          )}
          {axes.length > 0 ? (
            <p>
              {mine.length > 0 ? (
                <>
                  비교한 문헌에 없는 내 연구의 요소: <b>{mine.map((a) => a.name).join(', ')}</b>
                </>
              ) : (
                '내 연구의 요소를 하나씩 보면 모두 다룬 문헌이 있습니다. 요소를 함께 다루는 점이 차별점인지 비교표에서 확인하세요.'
              )}
            </p>
          ) : null}
        </div>
      </div>
      <dl className="lm-stats">
        <Stat label="비교한 선행연구" value={d.items.length} unit="편" />
        <Stat label="겹침 주의" value={alerts.length} unit="편" />
        <Stat label="뒷받침" value={backs} unit="편" />
        <Stat label="발행 연도" value={yearRange(d.items)} />
      </dl>
    </section>
  );
}

function Stat({ label, value, unit }: { readonly label: string; readonly value: number | string; readonly unit?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {value}
        {unit === undefined ? null : <small>{unit}</small>}
      </dd>
    </div>
  );
}

function PosCard({
  title,
  sub,
  icon,
  items,
  toExperiment = false,
}: {
  readonly title: string;
  readonly sub: string;
  readonly icon: ReactNode;
  readonly items: readonly string[];
  /** 항목마다 「실험으로」 단추를 둔다(공백 카드). */
  readonly toExperiment?: boolean;
}) {
  return (
    <section className="card" aria-label={title}>
      <h2 className="card-h">
        <span className="ic">{icon}</span>
        {title}
        <span className="sub">{sub}</span>
      </h2>
      {items.length === 0 ? (
        <div className="hint">비교가 끝나면 여기에 정리됩니다.</div>
      ) : (
        <ul className="pos-list">
          {items.map((t, i) => (
            <li key={i}>
              {t}
              {toExperiment ? <ToExperiment idea={gapIdea(t)} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
