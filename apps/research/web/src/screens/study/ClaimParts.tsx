import { DIRECTION_LABELS } from '@api/setup.ts';
import type { MapClaim, MapEvidence } from '@api/study.ts';
import type { ReactNode } from 'react';

import { AppLink } from '../../ui/bits.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { paperText } from './study.ts';

/** 주장 하나에 이어진 것: 비어 있는 곳, 판정 기준, 근거, 작업, 문헌, 결정. */
export function ClaimParts({ c }: { readonly c: MapClaim }) {
  return (
    <>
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
    </>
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

export function EvidenceList({ items }: { readonly items: readonly MapEvidence[] }) {
  return (
    <ul>
      {items.map((e) => (
        <li key={e.id}>
          <b className={e.direction === '반박' ? 'sd-no' : undefined}>{DIRECTION_LABELS[e.direction] ?? (e.direction || '방향 미정')}</b>{' '}
          {e.id} {e.title} <span className="hint">{e.verified ? '독립 검증 통과' : '검증 전'}</span>
        </li>
      ))}
    </ul>
  );
}
