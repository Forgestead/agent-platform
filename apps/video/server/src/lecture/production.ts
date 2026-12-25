import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { Production } from '../api/stage-data.ts';
import type { ProjectService } from '../project/project-service.ts';
import { TransitionError } from '../stage/machine.ts';
import type { StageService } from '../stage/stage-service.ts';
import type { EpisodeService } from './episode-service.ts';

export interface ProductionDeps {
  readonly projects: ProjectService;
  readonly stages: StageService;
  readonly episodes: EpisodeService;
}

/** 제작 방식을 고르고, 대본을 이미 승인했으면 그 방식의 다음 작업을 넣는다. 넣을 것이 없으면 null. */
export function chooseProduction(deps: ProductionDeps, projectId: number, production: Production): Job | null {
  const row = deps.episodes.scriptEpisode(projectId);
  if (row !== null) {
    // 도는 작업이 방식이 바뀐 뒤에 결과를 남기지 않게
    deps.episodes.assertOwnVideo(row.id);
  }
  deps.projects.setProduction(projectId, production);
  if (deps.stages.approved(projectId, 'SCRIPT') === null) {
    return null;
  }
  if (production === 'AI' && row !== null && row.ownFile !== null) {
    // 넣어 둔 완성 파일 대신 AI 로 만들기로 했다
    return deps.episodes.write(row.id);
  }
  return production === 'AI' ? produceVideo(deps, projectId) : planScenes(deps, projectId);
}

/**
 * 「AI 제작」: 지금 승인한 대본으로 영상 작업을 넣는다. 이미 그 대본으로 만들었거나 사람이 완성 파일을 넣었으면 넣지 않는다.
 * 앞 작업이 돌고 있으면 넣지 못한다(제작 화면이 대본이 바뀐 것을 알린다).
 */
export function produceVideo(deps: Pick<ProductionDeps, 'episodes' | 'stages'>, projectId: number): Job | null {
  const made = deps.episodes.scriptEpisode(projectId);
  const script = deps.stages.approved(projectId, 'SCRIPT');
  if (made !== null && (made.ownFile !== null || (made.visual !== null && made.scriptVersion === script?.version))) {
    return null;
  }
  try {
    return deps.episodes.write((made ?? deps.episodes.ensureScriptEpisode(projectId)).id);
  } catch (e) {
    if (e instanceof TransitionError) {
      return null;
    }
    throw e;
  }
}

/** 「직접 촬영」: 장면이 없거나 업데이트가 필요하면 만든다. 이미 만드는 중이면 그대로 둔다. */
function planScenes(deps: ProductionDeps, projectId: number): Job | null {
  const scenes = deps.stages.current(projectId, 'SCENES');
  const running = deps.stages.snapshot(projectId).activeJobs.some((j) => j.kind === 'SCENES');
  return running || (scenes !== null && scenes.status !== 'STALE') ? null : deps.stages.run(projectId, 'SCENES');
}
