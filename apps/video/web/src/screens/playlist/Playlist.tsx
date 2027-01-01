import { entryStep, planning } from '@api/flow.ts';
import { screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { cancelOwnUpload, useOwnUpload } from '../../lib/own-video.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { countsOf } from '../../lib/videos.ts';
import { Plan, Plus } from '../../ui/icons.tsx';
import { SettingsCard } from '../video/SettingsCard.tsx';
import { AddVideo } from './AddVideo.tsx';
import { GroupCard, type Numbered, Rows } from './GroupCard.tsx';
import { PlaylistCard } from './PlaylistCard.tsx';

/**
 * 재생목록(프로젝트 하나 = 유튜브 재생목록 하나): 묶음마다 영상과 지금 할 일. 영상은 재생목록의 차례대로 번호를 붙인다.
 * 설계: server `docs/specs/2027-01-01-playlist.md`.
 */
export function Playlist({ detail }: { readonly detail: ProjectDetail }) {
  const { project } = detail;
  const projectId = project.id;
  const lecture = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId));
  const [adding, setAdding] = useState(false);
  if (lecture.data === null) {
    return lecture.error !== null ? (
      <div className="callout err">{lecture.error}</div>
    ) : (
      <div className="card">
        <div className="skel" style={{ width: '45%' }} />
      </div>
    );
  }
  const { episodes, groups, playlist, settings } = lecture.data;
  const numbered = episodes.map((ep, i): Numbered => ({ ep, no: i + 1 }));
  const loose = numbered.filter(({ ep }) => !groups.some((g) => g.id === ep.groupId));
  // 처음에는 만들던 영상이 있는 첫 묶음만 편다
  const first = groups.find((g) => episodes.some((e) => e.groupId === g.id && e.status !== 'PLANNED' && e.youtube?.privacy !== 'public'));
  const planned = planning(project) && project.script === null;
  return (
    <>
      <PlaylistCard projectId={projectId} playlist={playlist} counts={countsOf(episodes, settings)} cover={project.coverUrl} />
      <div className="head">
        <h2 className="h2">영상</h2>
        <span className="sub">자료를 한 번 넣을 때마다 묶음이 하나 생깁니다</span>
        <span className="sp" />
        <button className="btn primary" onClick={() => setAdding(true)}>
          <Plus /> 영상 추가
        </button>
      </div>
      <NewUpload projectId={projectId} />
      {planned && <PlanningCard detail={detail} />}
      {groups.map((g) => (
        <GroupCard
          key={g.id}
          group={g}
          list={numbered.filter(({ ep }) => ep.groupId === g.id)}
          settings={settings}
          projectId={projectId}
          startOpen={groups.length === 1 || g.id === (first ?? groups[0]!).id}
        />
      ))}
      {loose.length > 0 && (
        <section className="card vg">
          {groups.length > 0 && (
            <div className="vgh">
              <span className="vgt">
                <b>자료 없이 추가한 영상</b>
                <span className="hint">{loose.length}개</span>
              </span>
            </div>
          )}
          <Rows list={loose} settings={settings} />
        </section>
      )}
      {groups.length === 0 && episodes.length === 0 && !planned && (
        <div className="card empty">
          <div className="big">
            <Plan />
          </div>
          <b>첫 영상을 추가하세요</b>
          <span>자료를 넣으면 AI가 영상 여러 개로 나누고 제목을 추천합니다.</span>
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Plus /> 영상 추가
          </button>
        </div>
      )}
      <SettingsCard
        projectId={projectId}
        projectName={project.name}
        settings={settings}
        show={['approveTopics', 'checkContent', 'approveScripts', 'checkVideo', 'approvePublish', 'makeShorts', 'course']}
      />
      {adding && <AddVideo detail={detail} groups={groups} onClose={() => setAdding(false)} />}
    </>
  );
}

/** 기획부터 만들고 있는 영상. 대본을 승인해 제작을 시작하면 아래 목록의 영상이 된다. */
function PlanningCard({ detail }: { readonly detail: ProjectDetail }) {
  const at = entryStep(detail.project);
  return (
    <section className="card cta">
      <div className="grow">
        <b>기획부터 만드는 영상</b>
        <div className="hint">
          {at.label} 단계: {at.note}
        </div>
      </div>
      <a className="btn primary" href={appUrl(screenPath(at.route))} onClick={onLink}>
        이어서 하기
      </a>
    </section>
  );
}

/** 새로 추가하는 완성 파일의 진행. */
function NewUpload({ projectId }: { readonly projectId: number }) {
  const up = useOwnUpload();
  if (up === null || up.projectId !== projectId || up.episodeId !== 'new') {
    return null;
  }
  const checking = up.ratio >= 1;
  return (
    <section className="card cta">
      <div className="grow">
        <b>{up.name}</b>
        <div className="hint">{checking ? '영상을 확인하는 중입니다' : `업로드하는 중입니다(${Math.floor(up.ratio * 100)}%)`}</div>
      </div>
      <progress value={up.ratio} max={1} aria-label={`${up.name} 업로드`} />
      <button className="btn sm" onClick={cancelOwnUpload} disabled={checking}>
        취소
      </button>
    </section>
  );
}
