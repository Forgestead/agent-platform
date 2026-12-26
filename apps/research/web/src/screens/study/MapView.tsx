import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { useProject } from '../../lib/store.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { ClaimsBoard } from '../overview/ClaimsBoard.tsx';
import { EvidenceList } from './ClaimParts.tsx';

/** 연구 지도: 핵심 주장 아래 하위 주장마다 근거와 선행연구, 다음 제안. 주장에 잇지 않은 근거는 따로 모은다. */
export function MapView({ projectId, claim }: { readonly projectId: number; readonly claim: string | null }) {
  const res = useResource(`h-map:${projectId}`, (signal) => api.harness.map(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'h-run', 'h-decision', 'comparison', 'experiment', 'setup'],
    delay: 400,
  });
  const missing = useProject()?.missing === true;
  const d = res.data;
  if (d === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  return (
    <>
      <ClaimsBoard projectId={projectId} map={d} focus={claim} missing={missing} />
      {d.loose.length === 0 ? null : (
        <section className="card">
          <h2 className="card-h">주장에 연결되지 않은 근거</h2>
          <EvidenceList items={d.loose} />
        </section>
      )}
    </>
  );
}
