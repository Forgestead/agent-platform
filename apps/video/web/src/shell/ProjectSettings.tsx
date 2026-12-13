import type { ProjectSettings } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';

import { categoryLabel, targetLabel } from '../lib/project-settings.ts';
import { projectDialog } from './ProjectDialog.tsx';

/** 분류 칩과 목표 길이 칩(보드 카드, 프로젝트 화면 머리). 정하지 않은 것은 흐리게 적는다. */
export function SettingsChips({ settings }: { readonly settings: ProjectSettings }) {
  return (
    <>
      <span className={`chip set ${settings.category === null ? 'none' : ''}`}>
        {settings.category !== null && <span className="sr-only">분류: </span>}
        {categoryLabel(settings.category)}
      </span>
      <span className={`chip set ${settings.targetSec === null ? 'none' : ''}`}>{targetLabel(settings.targetSec)}</span>
    </>
  );
}

/** 프로젝트 화면 머리의 오른쪽: 분류와 목표 길이, 그리고 그것을 고치는 「설정」. */
export function ProjectSettingsBar({ project }: { readonly project: ProjectSummary }) {
  return (
    <div className="pset" role="group" aria-label="프로젝트 설정">
      <SettingsChips settings={project} />
      <button className="btn sm" onClick={() => projectDialog.edit(project)} title="이름, 분류, 목표 길이를 고칩니다">
        설정
      </button>
    </div>
  );
}
