import { CLAIM_STANDING_LABELS } from '@api/harness.ts';
import type { MapClaim, MapEvidence } from '@api/study.ts';
import type { ReactNode } from 'react';

import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { claimTone } from '../overview/claim-status.ts';
import { paperText } from './study.ts';

/** 연구 지도: 핵심 주장 아래 하위 주장마다 판정 기준, 근거, 작업, 문헌, 결정과 빈 곳. */
export function MapView({ projectId }: { readonly projectId: number }) {
  const res = useResource(`h-map:${projectId}`, (signal) => api.harness.map(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'h-run', 'h-decision', 'comparison', 'experiment', 'setup'],
    delay: 400,
  });
  const d = res.data;
  if (d === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  if (d.claims.length === 0) {
    return (
      <Empty title="아직 하위 주장이 없습니다">
        <p>핵심 주장과 하위 주장을 정하면 주장마다 근거와 작업이 여기에 연결됩니다.</p>
      </Empty>
    );
  }
  return (
    <>
      {d.core === null ? null : (
        <section className="card sd-core" aria-label="핵심 주장">
          <span className="hint">핵심 주장</span>
          <h1>{d.core}</h1>
        </section>
      )}
      <ul className="sd-map">
        {d.claims.map((c) => (
          <Claim key={c.id} c={c} />
        ))}
      </ul>
      {d.loose.length === 0 ? null : (
        <section className="card">
          <h2 className="card-h">주장에 연결되지 않은 근거</h2>
          <EvidenceList items={d.loose} />
        </section>
      )}
    </>
  );
}

function Claim({ c }: { readonly c: MapClaim }) {
  return (
    <li className="card">
      <h2 className="sd-claim">
        <b>{c.id}</b>
        <span>{c.title}</span>
        <CheckBadge label={CLAIM_STANDING_LABELS[c.standing]} tone={claimTone(c)} />
      </h2>
      {c.gaps.length === 0 ? null : (
        <ul className="sd-gaps" aria-label="비어 있는 곳">
          {c.gaps.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      )}
      <dl className="sd-parts">
        <Part title="판정 기준" empty={c.criteriaTitles.length === 0}>
          <ul>
            {c.criteriaTitles.map((x) => (
              <li key={x.id}>
                {x.id} {x.title} {x.confirmed ? null : <span className="hint">확정 전</span>}
              </li>
            ))}
          </ul>
        </Part>
        <Part title="근거" empty={c.evidence.length === 0}>
          <EvidenceList items={c.evidence} />
        </Part>
        <Part title="최근 작업" empty={c.tasks.length === 0}>
          <ul>
            {c.tasks.map((t) => (
              <li key={t.id}>
                <AppLink href={`/?task=${t.id}`}>{t.title}</AppLink> <CheckBadge label={t.label} tone={t.tone} />
              </li>
            ))}
          </ul>
        </Part>
        <Part title="선행연구" empty={false}>
          {paperText(c.papers) === '없음' ? (
            <span className="muted">없음</span>
          ) : (
            <AppLink href="/literature">{paperText(c.papers)}</AppLink>
          )}
        </Part>
        <Part title="유효한 결정" empty={c.decisions.length === 0}>
          <ul>
            {c.decisions.map((x) => (
              <li key={x.id}>{x.title}</li>
            ))}
          </ul>
        </Part>
      </dl>
    </li>
  );
}

function Part({ title, empty, children }: { readonly title: string; readonly empty: boolean; readonly children: ReactNode }) {
  return (
    <>
      <dt>{title}</dt>
      <dd>{empty ? <span className="muted">없음</span> : children}</dd>
    </>
  );
}

function EvidenceList({ items }: { readonly items: readonly MapEvidence[] }) {
  return (
    <ul>
      {items.map((e) => (
        <li key={e.id}>
          <b className={e.direction === '반박' ? 'sd-no' : undefined}>{e.direction || '방향 미정'}</b> {e.id} {e.title}{' '}
          <span className="hint">{e.verified ? '독립 검증 통과' : '검증 전'}</span>
        </li>
      ))}
    </ul>
  );
}
