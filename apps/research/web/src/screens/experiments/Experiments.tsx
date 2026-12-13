import { api } from '../../lib/api.ts';
import { queryId, useRoute } from '../../lib/router.ts';
import { useResource } from '../../lib/resource.ts';
import { ExperimentDetail } from './ExperimentDetail.tsx';
import { ExperimentList } from './ExperimentList.tsx';

/** ③ 실험: 목록(카드 + 지표 비교 차트, 「새 실험」)과 상세(`/experiments?id=5`). */
export function Experiments({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const id = route.tab === 'experiments' ? queryId(route.query, 'id') : null;
  const list = useResource(`exps:${projectId}`, (signal) => api.experiments.list(projectId, signal), {
    projectId,
    kinds: ['experiment'],
    jobKinds: ['EXP_PLAN', 'EXP_RUN'],
  });
  return id === null ? <ExperimentList projectId={projectId} list={list} /> : <ExperimentDetail key={id} projectId={projectId} id={id} />;
}
