import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { queryId, useRoute } from '../../lib/router.ts';
import { ExperimentDetail } from './ExperimentDetail.tsx';
import { ExperimentList } from './ExperimentList.tsx';
import { newExperimentOf } from './next-idea.ts';

/**
 * ③ 실험: 목록(카드 + 지표 비교 차트, 「새 실험」)과 상세(`/experiments?id=5`).
 * 새 실험 창은 주소로 열린다(`/experiments?new=1`, 미리 채울 글은 `idea`).
 */
export function Experiments({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const id = route.tab === 'experiments' ? queryId(route.query, 'id') : null;
  const fresh = newExperimentOf(route.tab, route.query);
  const list = useResource(`exps:${projectId}`, (signal) => api.experiments.list(projectId, signal), {
    projectId,
    kinds: ['experiment'],
    jobKinds: ['EXP_PLAN', 'EXP_RUN'],
  });
  return id === null ? (
    <ExperimentList projectId={projectId} list={list} newOpen={fresh.open} newIdea={fresh.idea} />
  ) : (
    <ExperimentDetail key={id} projectId={projectId} id={id} />
  );
}
