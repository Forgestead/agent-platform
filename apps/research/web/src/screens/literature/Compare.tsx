import { type Relation, RELATION_LABELS, RELATIONS } from '@api/research.ts';
import type { ComparisonsView, ComparisonView } from '@api/views.ts';
import { type ReactNode, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { ago, fullTime } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { AppLink, Empty, Relevance, Skeleton } from '../../ui/bits.tsx';
import { Flask, Layers, Stop, Target, Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { gapIdea, newExperimentHref } from '../experiments/next-idea.ts';

/**
 * 「내 연구와 비교」: 「비교하기」(분석한 문헌이 없으면 비활성 + 이유), 차별점·공백 카드, 문헌마다 관련도 막대와 관계 칩,
 * 같은 점·다른 점·공백/기회 표. 관계로 거를 수 있다.
 */
export function Compare({ projectId, comps }: { readonly projectId: number; readonly comps: Resource<ComparisonsView> }) {
  const [busy, setBusy] = useState(false);
  const [rel, setRel] = useState<Relation | null>(null);
  const jobs = useActiveOf(projectId, ['COMPARE']);
  const posFlash = useFlash(['positioning']);

  const run = async () => {
    setBusy(true);
    try {
      await api.submit.compare(projectId);
      void app.loadActive();
      toast('비교를 접수했습니다. Claude 가 분석한 문헌을 RESEARCH.md 와 하나씩 비교합니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const abort = async (id: number) => {
    try {
      await api.jobs.abort(id);
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  if (comps.data === null) {
    return (
      <div className="card">
        {comps.error === null ? <Skeleton lines={5} /> : <div className="callout err">비교 기록을 읽지 못했습니다: {comps.error}</div>}
      </div>
    );
  }
  const d = comps.data;
  const running = jobs.find((j) => j.status === 'RUNNING') ?? jobs[0];
  const canRun = d.comparable > 0 && running === undefined;
  const counts = new Map<Relation, number>();
  d.items.forEach((c) => counts.set(c.relation, (counts.get(c.relation) ?? 0) + 1));
  const shown = rel === null ? d.items : d.items.filter((c) => c.relation === rel);

  return (
    <div className="cmp">
      <div className="card cmp-run">
        <div className="cmp-run-t">
          <b>내 연구(RESEARCH.md)와 참고 문헌 비교</b>
          <span className="hint">
            {d.comparable === 0
              ? '분석을 마친 참고 문헌이 없어 비교할 수 없습니다. 「서재」에 PDF 를 넣고 분석이 끝나면 비교하세요.'
              : `분석을 마친 문헌 ${d.comparable}편을 연구 개요와 비교해 관계·관련도·같은 점·다른 점·공백을 기록하고, 차별점과 공백을 정리합니다.`}
          </span>
        </div>
        {running === undefined ? null : (
          <span className="chip run" role="status">
            <span className="spin" aria-hidden="true" /> {running.status === 'RUNNING' ? '비교하는 중' : '줄 서서 기다리는 중'}
            <button type="button" className="x" aria-label="비교 작업 중단" onClick={() => void abort(running.id)}>
              <Stop size={10} />
            </button>
          </span>
        )}
        <button
          type="button"
          className="btn primary"
          onClick={() => void run()}
          disabled={!canRun || busy}
          aria-disabled={!canRun}
          title={d.comparable === 0 ? '분석을 마친 참고 문헌이 없습니다' : running !== undefined ? '비교 작업이 이미 있습니다' : undefined}
        >
          {busy ? <span className="spin" aria-hidden="true" /> : <Layers size={14} />}
          {d.items.length > 0 ? '다시 비교하기' : '비교하기'}
        </button>
      </div>

      <div className={`pos-grid${posFlash ? ' flash' : ''}`}>
        <PosCard
          title="차별점"
          sub="내 연구만의 것"
          icon={<Target size={14} />}
          items={d.positioning?.differentiators ?? null}
          empty="비교가 끝나면 내 연구의 차별점이 여기에 정리됩니다."
        />
        <PosCard
          title="공백·기회"
          sub="문헌이 다루지 않은 것"
          icon={<Warn size={14} />}
          items={d.positioning?.gaps ?? null}
          empty="문헌들이 다루지 않은 공백과 기회가 여기에 정리됩니다."
          toExperiment
        />
      </div>

      <section className="card" aria-labelledby="cmp-list-h">
        <h2 className="card-h" id="cmp-list-h">
          <span className="ic">
            <Layers size={14} />
          </span>
          문헌별 비교
          <span className="n">{d.items.length}</span>
          <span className="sub">관련도 높은 순</span>
        </h2>
        {d.items.length > 0 ? (
          <div className="chips rel-filter" role="group" aria-label="관계로 거르기">
            <button
              type="button"
              className={`chip${rel === null ? ' accent' : ''}`}
              aria-pressed={rel === null}
              onClick={() => setRel(null)}
            >
              전체 {d.items.length}
            </button>
            {RELATIONS.filter((r) => counts.has(r)).map((r) => (
              <button
                key={r}
                type="button"
                className={`chip${rel === r ? ' accent' : ''}`}
                aria-pressed={rel === r}
                onClick={() => setRel(rel === r ? null : r)}
              >
                {RELATION_LABELS[r]} {counts.get(r)}
              </button>
            ))}
          </div>
        ) : null}
        {d.items.length === 0 ? (
          <Empty small title="아직 비교 기록이 없습니다">
            <p>
              {d.comparable === 0
                ? '먼저 「서재」에 논문 PDF 를 넣어 분석하세요.'
                : '위 「비교하기」를 누르면 문헌마다 내 연구와의 관계를 기록합니다.'}
            </p>
          </Empty>
        ) : (
          <div className="cmp-list">
            {shown.map((c) => (
              <CmpItem key={c.id} c={c} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function PosCard({
  title,
  sub,
  icon,
  items,
  empty,
  toExperiment = false,
}: {
  readonly title: string;
  readonly sub: string;
  readonly icon: ReactNode;
  readonly items: readonly string[] | null;
  readonly empty: string;
  /** 항목마다 「실험으로」 단추를 둔다(공백 카드). */
  readonly toExperiment?: boolean;
}) {
  return (
    <section className="card pos-card" aria-label={title}>
      <h2 className="card-h">
        <span className="ic">{icon}</span>
        {title}
        <span className="sub">{sub}</span>
      </h2>
      {items === null || items.length === 0 ? (
        <div className="hint">{empty}</div>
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

/** 공백 한 줄 끝의 「실험으로」: 그 공백을 새 실험 창의 아이디어 칸에 미리 채워 연다(접수는 사람이 한다). */
function ToExperiment({ idea }: { readonly idea: string }) {
  return (
    <AppLink href={newExperimentHref(idea)} className="to-exp" title="이 공백을 새 실험 창에 미리 채웁니다">
      <Flask size={11} /> 실험으로
    </AppLink>
  );
}

function CmpItem({ c }: { readonly c: ComparisonView }) {
  const flashOn = useFlash([`comparison:${c.id}`]);
  const cols: readonly { readonly label: string; readonly items: readonly string[]; readonly cls: string }[] = [
    { label: '같은 점', items: c.similarities, cls: 'sim' },
    { label: '다른 점', items: c.differences, cls: 'diff' },
    { label: '공백·기회', items: c.opportunities, cls: 'opp' },
  ];
  return (
    <article className={`cmp-item${flashOn ? ' flash' : ''}`} aria-labelledby={`cmp-${c.id}`}>
      <div className="cmp-top">
        <AppLink href={`/literature?tab=library&ref=${c.referenceId}`} className="cmp-title" title="서재에서 이 논문 보기">
          <span id={`cmp-${c.id}`}>{c.referenceTitle}</span>
          {c.referenceYear === null ? null : <span className="muted"> ({c.referenceYear})</span>}
        </AppLink>
        <span className={`chip sm rel-${c.relation.toLowerCase()}`}>{RELATION_LABELS[c.relation]}</span>
        <span className="sp" />
        <Relevance value={c.relevance} />
      </div>
      <table className="cmp-tbl">
        <thead>
          <tr>
            {cols.map((col) => (
              <th key={col.cls} className={col.cls} scope="col">
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {cols.map((col) => (
              <td key={col.cls} className={col.cls} data-label={col.label}>
                {col.items.length === 0 ? (
                  <span className="muted">–</span>
                ) : (
                  <ul>
                    {col.items.map((t, i) => (
                      <li key={i}>
                        {t}
                        {col.cls === 'opp' ? <ToExperiment idea={gapIdea(t, c.referenceTitle)} /> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <div className="cmp-foot hint" title={fullTime(c.createdAt)}>
        <span className="mono">{c.referenceKey}</span> · {ago(c.createdAt)} 비교
      </div>
    </article>
  );
}
