import { flowOf } from '@api/flow.ts';
import type { EpisodeView, VideoStats } from '@api/lecture.ts';
import { type ProjectScreen, screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { lectureSummary, onUpload } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { useYouTube } from '../../lib/youtube.ts';
import { SCREEN_ICONS } from '../../ui/icons.tsx';
import { EpisodeCard } from './EpisodeCard.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { Topics } from './Topics.tsx';
import { YouTubeCard } from './YouTubeCard.tsx';

type LectureScreen = 'topics' | 'lecture' | 'upload';

const HEADS: Readonly<Record<LectureScreen, readonly [title: string, sub: string]>> = {
  topics: ['주제 나누기', '정리 노트를 5분 안팎의 영상 여러 편으로 나눕니다'],
  lecture: ['제작', '편마다 대본과 화면을 만들고 AI 음성을 입힙니다'],
  upload: ['업로드', '유튜브에 비공개로 업로드하고, 확인한 뒤 공개로 전환합니다'],
};

/**
 * 강의 영상의 주제 나누기와 제작(편마다 대본, 화면, 영상), 그리고 모든 프로젝트가 함께 쓰는 업로드(유튜브 비공개, 확인 뒤 공개).
 * 설계: server `docs/specs/2026-12-21-lecture-video.md`. 상태 전이는 서버가 409 로 막고, 화면은 보일 단추만 고른다.
 */
export function Lecture({ detail, screen }: { readonly detail: ProjectDetail; readonly screen: LectureScreen }) {
  const projectId = detail.project.id;
  const lecture = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId));
  const [title, sub] = HEADS[screen];
  const head = (
    <div className="head">
      <h1>{title}</h1>
      <span className="sub">{sub}</span>
    </div>
  );
  const data = lecture.data;
  if (data === null) {
    return (
      <>
        {head}
        {lecture.error !== null ? (
          <div className="callout err">{lecture.error}</div>
        ) : (
          <div className="card">
            <div className="skel" style={{ width: '45%' }} />
          </div>
        )}
      </>
    );
  }
  // 대본으로 만든 영상만 있으면 편 번호와 과목이 없는 영상 하나다
  const single = flowOf(detail.project, screen) === 'video';
  const settings = { projectId, projectName: detail.project.name, settings: data.settings };
  return (
    <>
      {head}
      {screen === 'topics' ? (
        <Topics detail={detail} settings={data.settings} list={data.episodes} />
      ) : screen === 'lecture' ? (
        <>
          <Making projectId={projectId} list={data.episodes.filter((e) => e.source === 'NOTES')} />
          <SettingsCard {...settings} show={['checkContent', 'approveScripts', 'checkVideo', 'approvePublish', 'makeShorts']} />
        </>
      ) : (
        <>
          <Upload projectId={projectId} list={data.episodes} single={single} />
          <SettingsCard {...settings} single={single} show={['course']} />
        </>
      )}
    </>
  );
}

/** 강의 ②: 편마다 대본, 화면, 영상. */
function Making({ projectId, list }: { readonly projectId: number; readonly list: readonly EpisodeView[] }) {
  if (list.length === 0) {
    return (
      <Empty screen="lecture" to="topics" projectId={projectId} link="주제 나누기로">
        주제를 나누면 편마다 대본과 영상을 여기서 만듭니다
      </Empty>
    );
  }
  const sum = lectureSummary(list);
  return (
    <>
      <section className="card lec-steps">
        <div className="row lec-bar">
          <h2>영상 목록</h2>
          <span className="hint">
            {sum.episodes}편, 완성 {sum.withVideo}편{sum.withVideo > 0 && `(${seconds(Math.round(sum.videoSec))})`}
          </span>
          <span className="sp" />
          {sum.withVideo > 0 && (
            <a className="btn sm" href={appUrl(screenPath({ screen: 'publish', projectId }))} onClick={onLink}>
              공개 준비로
            </a>
          )}
        </div>
      </section>
      {list.map((ep) => (
        // 업로드는 다음 단계의 일이라 연결 여부를 보지 않는다
        <EpisodeCard key={ep.id} ep={ep} screen="lecture" connected={false} stats={undefined} />
      ))}
    </>
  );
}

/** 유튜브 연결, 업로드, 공개, 업로드한 영상 수정과 통계. */
function Upload(props: { readonly projectId: number; readonly list: readonly EpisodeView[]; readonly single: boolean }) {
  const { projectId, list, single } = props;
  const youtube = useYouTube();
  const connected = youtube.data?.connected === true;
  const uploaded = list.flatMap((e) => (e.youtube === null ? [] : [e.youtube.videoId])).join(',');
  // 통계는 올린 영상 목록이 바뀔 때만 다시 읽는다(작업 알림마다 유튜브 API 를 부르지 않게)
  const stats = useLoad(
    `yt-stats:${projectId}:${uploaded}:${connected}`,
    () => (connected && uploaded !== '' ? api.youtubeStats(projectId) : Promise.resolve([] as VideoStats[])),
    () => false,
  );
  const ready = list.filter(onUpload);
  if (ready.length === 0) {
    return (
      <>
        <YouTubeCard status={youtube.data} reload={youtube.reload} />
        <Empty screen="upload" to={single ? 'finish' : 'lecture'} projectId={projectId} link="제작으로">
          완성된 영상이 아직 없습니다
        </Empty>
      </>
    );
  }
  const sum = lectureSummary(list);
  const statsOf = new Map((stats.data ?? []).map((s) => [s.episodeId, s]));
  return (
    <>
      <YouTubeCard status={youtube.data} reload={youtube.reload} />
      {stats.error !== null && <div className="callout warn">유튜브 통계를 불러오지 못했습니다: {stats.error}</div>}
      <section className="card lec-steps">
        <div className="row lec-bar">
          <h2>완성된 영상</h2>
          <span className="hint">
            {single ? '비공개로 업로드해 확인한 뒤 공개하세요' : `${ready.length}편, 업로드 ${sum.uploaded}편, 공개 ${sum.published}편`}
          </span>
          <span className="sp" />
          {sum.uploaded > 0 && (
            <a className="btn sm" href={appUrl('/channel')} onClick={onLink}>
              채널에서 보기
            </a>
          )}
        </div>
      </section>
      {ready.map((ep) => (
        <EpisodeCard key={ep.id} ep={ep} screen="upload" connected={connected} stats={statsOf.get(ep.id)} />
      ))}
    </>
  );
}

/** 앞 단계를 하지 않고 주소로 들어왔을 때. */
function Empty(props: {
  readonly screen: LectureScreen;
  readonly to: ProjectScreen;
  readonly projectId: number;
  readonly link: string;
  readonly children: string;
}) {
  const Icon = SCREEN_ICONS[props.screen];
  return (
    <div className="card empty">
      <div className="big">
        <Icon />
      </div>
      <b>{props.children}</b>
      <a className="btn primary" href={appUrl(screenPath({ screen: props.to, projectId: props.projectId }))} onClick={onLink}>
        {props.link}
      </a>
    </div>
  );
}
