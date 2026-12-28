import type { FoundCheck, ProjectChecksView } from '../api/settings.ts';
import { detectChecks } from '../checks/detect.ts';
import { type CheckStep, KIND_LABEL } from '../checks/step.ts';
import type { GitRunner } from './git-runner.ts';
import { sameProject } from './project-settings.ts';
import type { IssueProjects } from './projects.ts';

export interface FindChecksDeps {
  readonly git: Pick<GitRunner, 'prepareReference'>;
  readonly projects: Pick<IssueProjects, 'projects' | 'project' | 'devBranch'>;
}

/** 화면에 보일 검사 목록: 대상 프로젝트의 개발 브랜치를 받아 찾는다. 실패는 `error` 로 돌려준다. */
export async function findProjectChecks(d: FindChecksDeps, path: string): Promise<ProjectChecksView> {
  const none = (error: string): ProjectChecksView => ({ branch: '', checks: [], notes: [], error });
  const target = d.projects.projects().find((p) => sameProject(p, path));
  if (target === undefined) {
    return none('대상 프로젝트가 아닙니다.');
  }
  try {
    const p = await d.projects.project(target);
    const branch = await d.projects.devBranch(target);
    const plan = await detectChecks(await d.git.prepareReference(p.path, p.httpUrl, branch));
    return { branch, checks: plan.steps.map(foundCheck), notes: plan.notes, error: null };
  } catch (e) {
    return none(`저장소를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function foundCheck(s: CheckStep): FoundCheck {
  return { id: s.id, label: KIND_LABEL[s.kind], command: s.display, dir: s.dir };
}
