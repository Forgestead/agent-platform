import type { GovernanceView } from '@api/harness.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { Target } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Governance } from './Governance.tsx';

export interface DirectionSummary {
  /** 핵심 질문. 화면 위의 연구 질문과 같으면 핵심 주장의 문장을 대신 쓴다. */
  readonly core: string;
  readonly claims: readonly { readonly id: string; readonly title: string; readonly evidence: number }[];
}

/** 핵심 주장과 하위 주장(H1, H2 …), 주장마다 근거 행렬의 항목 수. 폐지한 항목은 뺀다(시험: test/team.test.ts). */
export function directionOf(g: Pick<GovernanceView, 'charter' | 'evidence'>, question: string | null): DirectionSummary {
  const live = (e: { readonly fields: Readonly<Record<string, string>> }) => e.fields['상태'] !== '폐지';
  const charter = g.charter.filter(live);
  const cc = charter.find((e) => e.id === 'CC');
  const asked = cc?.fields['질문'] ?? '';
  const core = asked !== '' && asked !== question ? asked : (cc?.fields['문장'] ?? (asked || (cc?.title ?? '')));
  const cited = g.evidence.filter(live).map((e) => (e.fields['주장'] ?? '').split(/[\s,]+/));
  return {
    core,
    claims: charter
      .filter((e) => e !== cc)
      .map((e) => ({ id: e.id, title: e.title, evidence: cited.filter((ids) => ids.includes(e.id)).length })),
  };
}

/** 「연구 방향」: 핵심 질문과 하위 주장, 근거 수. 전체 기준 문서는 창으로 본다. 없으면 만드는 길을 보인다. */
export function DirectionCard({ projectId, question }: { readonly projectId: number; readonly question: string | null }) {
  const res = useResource(`h-gov:${projectId}`, (signal) => api.harness.governance(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'setup'],
  });
  const [open, setOpen] = useState(false);
  const g = res.data;
  const d = g?.present === true ? directionOf(g, question) : null;
  return (
    <section className="card" aria-labelledby="ov-dir-h">
      <h2 className="card-h" id="ov-dir-h">
        <span className="ic">
          <Target size={14} />
        </span>
        연구 방향
        <span className="sp" />
        {d === null ? null : (
          <button type="button" className="btn sm" onClick={() => setOpen(true)}>
            기준 문서
          </button>
        )}
      </h2>
      {g === null ? (
        res.error === null ? (
          <Skeleton lines={3} />
        ) : (
          <div className="form-err">{res.error}</div>
        )
      ) : d === null ? (
        <Empty small title="기준 문서가 없습니다">
          <p>핵심 주장, 범위, 판정 기준을 정하면 연구팀에 작업을 맡길 수 있습니다.</p>
          <AppLink href={hrefOf('start')} className="btn sm">
            연구 방향 정하기
          </AppLink>
        </Empty>
      ) : (
        <>
          <p className="tm-core">{d.core}</p>
          <ul className="tm-claims">
            {d.claims.map((c) => (
              <li key={c.id}>
                <b>{c.id}</b>
                <span>{c.title}</span>
                <span className="muted">근거 {c.evidence}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="기준 문서" wide>
        {g === null ? null : <Governance g={g} />}
      </Modal>
    </section>
  );
}
