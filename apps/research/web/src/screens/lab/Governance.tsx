import type { GovernanceEntry } from '@api/harness.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';

type Section = 'charter' | 'evidence' | 'scope' | 'criteria' | 'rules';
const SECTIONS: readonly { readonly id: Section; readonly label: string }[] = [
  { id: 'charter', label: '핵심 주장' },
  { id: 'evidence', label: '근거 행렬' },
  { id: 'scope', label: '범위 대장' },
  { id: 'criteria', label: '판정 기준' },
  { id: 'rules', label: '규칙' },
];

/**
 * 기준 문서(연구 폴더 main 의 governance/). 읽기만 한다. 핵심 주장, 판정 기준, 규칙을 바꾸는 것은 승인 카드로만 한다(R2).
 * 판정 기준의 「미정」은 실험 결과를 보기 전에 정해야 한다(R3).
 */
export function Governance({ projectId }: { readonly projectId: number }) {
  const res = useResource(`h-gov:${projectId}`, (signal) => api.harness.governance(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'setup'],
  });
  const [sec, setSec] = useState<Section>('charter');
  const g = res.data;
  if (g === null) {
    return res.error === null ? <Skeleton lines={5} /> : <div className="form-err">{res.error}</div>;
  }
  if (!g.present) {
    return (
      <Empty title="기준 문서가 없습니다">
        <p>핵심 주장, 범위, 판정 기준을 정하면 에이전트에게 작업을 맡길 수 있습니다.</p>
        <AppLink href={hrefOf('start')} className="btn primary">
          연구 방향 정하기
        </AppLink>
      </Empty>
    );
  }
  return (
    <div className="lab-gov">
      <div className="seg" role="tablist" aria-label="기준 문서">
        {SECTIONS.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={sec === s.id} onClick={() => setSec(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {sec === 'rules' ? (
        <table className="tbl">
          <thead>
            <tr>
              <th>번호</th>
              <th>제목</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {g.rules.map((r) => (
              <tr key={r.number}>
                <td>R{r.number}</td>
                <td>{r.title}</td>
                <td>{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Entries list={g[sec]} />
      )}
    </div>
  );
}

function Entries({ list }: { readonly list: readonly GovernanceEntry[] }) {
  if (list.length === 0) {
    return <p className="muted">항목이 없습니다.</p>;
  }
  return (
    <ul className="lab-entries">
      {list.map((e) => (
        <li key={e.id} className="lab-entry">
          <div>
            <b>{e.id}</b> {e.title}
          </div>
          <dl className="lab-kv">
            {Object.entries(e.fields).map(([k, v]) => (
              <Field key={k} k={k} v={v} />
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Field({ k, v }: { readonly k: string; readonly v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className={v.includes('미정') ? 'lab-undecided' : undefined}>{v}</dd>
    </>
  );
}
