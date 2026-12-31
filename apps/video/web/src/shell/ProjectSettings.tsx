import type { ProjectSettings } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';

import { categoryLabel, speechLabel, targetLabel } from '../lib/project-settings.ts';
import { projectDialog } from './ProjectDialog.tsx';

/** 분류 칩과 목표 길이 칩(프로젝트 화면 머리). 정하지 않은 것은 흐리게 적는다. */
export function SettingsChips({ settings }: { readonly settings: ProjectSettings & { readonly speechRate?: number | null } }) {
  return (
    <>
      <span className={`chip set ${settings.category === null ? 'none' : ''}`}>
        {settings.category !== null && <span className="sr-only">분류: </span>}
        {categoryLabel(settings.category)}
      </span>
      <span className={`chip set ${settings.targetSec === null ? 'none' : ''}`}>{targetLabel(settings.targetSec)}</span>
      {/* 말하기 속도는 정했을 때만(기본이면 칩을 더하지 않는다) */}
      {settings.speechRate !== undefined && settings.speechRate !== null && (
        <span className="chip set" title="말하기 속도: AI 목소리, 읽는 시간, 프롬프터의 빠르기">
          {speechLabel(settings.speechRate)}
        </span>
      )}
    </>
  );
}

/** 프로젝트 화면 머리의 오른쪽: 분류와 목표 길이, 그리고 그것을 고치는 「설정」. */
export function ProjectSettingsBar({ project }: { readonly project: ProjectSummary }) {
  return (
    <div className="pset" role="group" aria-label="프로젝트 설정">
      <SettingsChips settings={project} />
      <button
        className="btn sm"
        onClick={() => projectDialog.edit(project)}
        title="이름, 분류, 목표 길이, AI 목소리, 말하기 속도를 수정합니다"
      >
        프로젝트 설정
      </button>
    </div>
  );
}
