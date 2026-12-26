import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { ConventionDraftView } from '../api/settings.ts';
import { DONE, isActive, KIND_CONVENTIONS } from '../research/job.ts';
import type { ResearchService } from '../research/service.ts';
import { sameProject } from './project-settings.ts';
import type { IssueProjects } from './projects.ts';

/**
 * 코드 관례의 초안. 조사(`research/`)의 한 형식으로 만들어 대기열, 읽기 전용 작업트리, 사용량 한도, 2차 검증을 그대로 쓴다.
 * 초안은 쓰이지 않는다. 사용자가 읽고 고쳐 프로젝트 설정에 저장한 것만 이슈 세션에 실린다.
 */
export interface ConventionDrafts {
  start(path: string): Promise<void>;
  view(path: string): ConventionDraftView;
}

const REQUEST = '이 저장소의 코드 관례 정리';

export function conventionDrafts(d: {
  readonly research: Pick<ResearchService, 'submit' | 'last'>;
  readonly projects: Pick<IssueProjects, 'projects' | 'devBranch'>;
}): ConventionDrafts {
  return {
    async start(path) {
      const target = d.projects.projects().find((p) => sameProject(p, path));
      if (target === undefined) {
        throw new InputError('대상 프로젝트가 아닙니다.');
      }
      // 이슈 에이전트가 고칠 브랜치를 조사한다
      const projects = [`${target}@${await d.projects.devBranch(target)}`];
      const last = d.research.last(KIND_CONVENTIONS, target);
      if (last === null || !isActive(last)) {
        await d.research.submit({ question: REQUEST, projects, kind: KIND_CONVENTIONS, requester: 'conventions' });
      }
    },

    view(path) {
      const job = d.research.last(KIND_CONVENTIONS, path);
      if (job === null) {
        return { jobId: null, state: 'none', text: null, error: null };
      }
      const state = isActive(job) ? 'running' : job.state === DONE ? 'done' : 'failed';
      return { jobId: job.rootId, state, text: state === 'done' ? job.resultMd : null, error: job.lastError };
    },
  };
}
