import { planning, steps } from '@api/flow.ts';
import { type ProjectScreen, screenPath } from '@api/screens.ts';
import type { ProjectSummary } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import type { ReactNode } from 'react';

import { api } from '../lib/api.ts';
import { go, onLink } from '../lib/router.ts';
import { useLoad } from '../lib/use-load.ts';
import { countText } from '../lib/videos.ts';
import { Menu } from '../ui/Menu.tsx';
import { projectDialog } from './ProjectDialog.tsx';
import { StepNav } from './StepNav.tsx';

/**
 * 프로젝트 화면의 머리: 한 층 위로 돌아가기, 이름, 프로젝트 설정. 재생목록에서는 프로젝트 목록으로, 그 안의 화면에서는 재생목록으로
 * 돌아간다. 기획부터 만드는 영상이면 그 단계도 보인다. 영상 하나의 머리는 `screens/video/VideoScreen.tsx` 가 그린다.
 */
export function ProjectHead({ project, screen }: { readonly project: ProjectSummary; readonly screen: ProjectScreen }) {
  if (screen === 'playlist') {
    const files = project.materials.total + project.briefs;
    return (
      <HeadRow project={project} up={{ href: '/', label: '프로젝트 목록' }} name={<ProjectSwitch project={project} />}>
        <a className="btn sm" href={appUrl(screenPath({ screen: 'materials', projectId: project.id }))} onClick={onLink}>
          자료 {files}개
        </a>
      </HeadRow>
    );
  }
  const planned = screen !== 'materials' || planning(project);
  return (
    <HeadRow project={project} up={playlistUp(project)} name={<b className="phname">{planned ? '기획부터 만드는 영상' : '자료'}</b>}>
      {planned && <StepNav list={steps(project)} here={screen} />}
    </HeadRow>
  );
}

export const playlistUp = (project: ProjectSummary) => ({
  href: screenPath({ screen: 'playlist', projectId: project.id }),
  label: project.name,
});

export function HeadRow({
  project,
  up,
  name,
  children,
}: {
  readonly project: ProjectSummary;
  readonly up: { readonly href: string; readonly label: string };
  readonly name: ReactNode;
  /** 단추면 이름 줄에, 단계면 그 아래에 둔다. */
  readonly children?: ReactNode;
}) {
  const below = typeof children === 'object' && children !== null && 'type' in children && children.type === StepNav;
  return (
    <section className="phead" aria-label="프로젝트">
      <div className="phrow">
        <a className="crumb" href={appUrl(up.href)} onClick={onLink} title={up.label}>
          <span aria-hidden>←</span> <span className="crumb-t">{up.label}</span>
        </a>
        {name}
        <span className="sp" />
        {!below && children}
        <button
          className="btn sm"
          onClick={() => projectDialog.edit(project)}
          title="이름, 태그, 목표 길이, AI 목소리, 말하기 속도를 수정합니다"
        >
          프로젝트 설정
        </button>
      </div>
      {below && children}
    </section>
  );
}

/** 프로젝트 이름. 누르면 다른 프로젝트를 고른다. */
function ProjectSwitch({ project }: { readonly project: ProjectSummary }) {
  const projects = useLoad(
    'projects',
    () => api.projects(),
    (e) => e.type === 'record' && e.change.what === 'project',
  );
  const others = (projects.data ?? []).filter((p) => p.id !== project.id);
  if (others.length === 0) {
    return (
      <b className="phname" title={project.name}>
        {project.name}
      </b>
    );
  }
  return (
    <Menu
      label={<span className="phname">{project.name}</span>}
      title={`${project.name}: 다른 프로젝트로 이동`}
      className="phswitch"
      align="left"
      items={others.map((p) => ({
        key: String(p.id),
        label: p.name,
        hint: p.lecture.next?.text ?? progressText(p),
        onSelect: () => go({ screen: 'playlist', projectId: p.id }),
      }))}
    />
  );
}

/** `영상 17개 · 완성 4개 · 공개 1개`. 영상이 없으면 그렇게 적는다. */
export function progressText({ lecture }: Pick<ProjectSummary, 'lecture'>): string {
  const { episodes, videos, published } = lecture;
  return episodes === 0
    ? '영상 없음'
    : `${countText({ total: episodes, made: videos, published }, ' · ')}${videos === 0 ? ' · 완성 전' : ''}`;
}
