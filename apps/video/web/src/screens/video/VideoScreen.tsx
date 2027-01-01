import { steps } from '@api/flow.ts';
import type { EpisodeView, LectureSettings, VideoStats } from '@api/lecture.ts';
import { screenPath, type VideoRoute, type VideoStep } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { videoEntry, videoRoute, videoSteps } from '@api/video-steps.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useMemo } from 'react';

import { api } from '../../lib/api.ts';
import { go, navigate, onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { titleOf, videoRow, videoState } from '../../lib/videos.ts';
import { useYouTube } from '../../lib/youtube.ts';
import { HeadRow, playlistUp } from '../../shell/ProjectHead.tsx';
import type { NavStep } from '../../shell/step-keys.ts';
import { StepNav } from '../../shell/StepNav.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { Publish } from '../publish/Publish.tsx';
import { VideoCard } from './VideoCard.tsx';
import { YouTubeCard } from './YouTubeCard.tsx';

const HEADS: Readonly<Record<VideoStep, readonly [title: string, sub: string]>> = {
  topic: ['주제', '이 영상에서 다룰 내용입니다'],
  script: ['대본', '이야기를 정하고 대본과 화면 구성을 만듭니다'],
  making: ['제작', 'AI 음성을 입혀 영상을 만듭니다'],
  publish: ['공개 준비', '썸네일, 제목, 설명을 선택하고 업로드합니다'],
  upload: ['업로드', '비공개로 업로드한 영상을 확인하고 공개합니다'],
};

/** 재생목록의 영상 하나: 이름과 단계, 지금 단계의 내용, 앞뒤 영상. 상태 전이는 서버가 409 로 막고 화면은 보일 단추만 고른다. */
export function VideoScreen({ detail, route }: { readonly detail: ProjectDetail; readonly route: VideoRoute }) {
  const { projectId, episodeId, step } = route;
  const lecture = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId));
  if (lecture.data === null) {
    return lecture.error !== null ? (
      <div className="callout err">{lecture.error}</div>
    ) : (
      <div className="card">
        <div className="skel" style={{ width: '45%' }} />
      </div>
    );
  }
  const { episodes, settings } = lecture.data;
  const ep = episodes.find((e) => e.id === episodeId);
  if (ep === undefined) {
    return (
      <div className="card empty">
        <b>영상을 찾을 수 없습니다</b>
        <span>삭제했거나 자료를 다시 나눈 영상입니다.</span>
        <a className="btn primary" href={appUrl(playlistUp(detail.project).href)} onClick={onLink}>
          재생목록으로
        </a>
      </div>
    );
  }
  return <Opened detail={detail} ep={ep} step={step} list={episodes} settings={settings} />;
}

interface OpenedProps {
  readonly detail: ProjectDetail;
  readonly ep: EpisodeView;
  readonly step: VideoStep;
  readonly list: readonly EpisodeView[];
  readonly settings: LectureSettings;
}

function Opened({ detail, ep, step, list, settings }: OpenedProps) {
  const p = detail.project;
  const state = videoState(ep, settings);
  // 승인한 대본으로 만드는 영상의 대본과 제작은 「제작」 화면이 맡는다
  const at = videoRoute(p.id, state, step);
  const elsewhere = at.screen === 'video' ? null : screenPath(at);
  useEffect(() => {
    if (elsewhere !== null) {
      navigate(elsewhere);
    }
  }, [elsewhere]);
  const script = ep.source === 'SCRIPT';
  const nav = useMemo<readonly NavStep[]>(
    () =>
      script ? steps(p) : videoSteps(videoState(ep, settings)).map((s) => ({ ...s, key: s.step, route: videoRoute(p.id, ep, s.step) })),
    [script, p, ep, settings],
  );
  if (elsewhere !== null) {
    return null;
  }
  const open = (e: EpisodeView) => {
    const v = videoState(e, settings);
    return videoRoute(p.id, v, videoEntry(v).step);
  };
  const i = list.indexOf(ep);
  const lock = nav.find((s) => s.key === step)?.lock ?? null;
  const [title, sub] = HEADS[step];
  return (
    <>
      <HeadRow project={p} up={playlistUp(p)} name={<Title ep={ep} list={list} settings={settings} open={(e) => go(open(e))} />}>
        <StepNav list={nav} here={step} />
      </HeadRow>
      <div className="head">
        <h1>{title}</h1>
        <span className="sub">{sub}</span>
        <span className="sp" />
        {[
          { label: '이전 영상', to: list[i - 1] },
          { label: '다음 영상', to: list[i + 1] },
        ].map(({ label, to }) =>
          to === undefined ? null : (
            <a key={label} className="btn sm" href={appUrl(screenPath(open(to)))} title={titleOf(to)} onClick={onLink}>
              {label}
            </a>
          ),
        )}
      </div>
      {lock !== null ? (
        <div className="callout info">{lock}</div>
      ) : step === 'publish' ? (
        <PublishStep ep={ep} />
      ) : step === 'upload' ? (
        <UploadStep ep={ep} />
      ) : (
        <VideoCard ep={ep} screen={step} onDeleted={() => go({ screen: 'playlist', projectId: p.id })} />
      )}
    </>
  );
}

/** 영상 제목. 누르면 재생목록의 다른 영상을 고른다. */
function Title(props: {
  readonly ep: EpisodeView;
  readonly list: readonly EpisodeView[];
  readonly settings: LectureSettings;
  readonly open: (ep: EpisodeView) => void;
}) {
  const { ep, list, settings, open } = props;
  const others = list.filter((e) => e.id !== ep.id);
  const name = <span className="phname">{titleOf(ep)}</span>;
  return others.length === 0 ? (
    name
  ) : (
    <Menu
      label={name}
      title={`${titleOf(ep)}: 다른 영상으로 이동`}
      className="phswitch"
      align="left"
      items={others.map((e) => ({
        key: String(e.id),
        label: titleOf(e),
        hint: videoRow(e, settings).badge[1],
        onSelect: () => open(e),
      }))}
    />
  );
}

function PublishStep({ ep }: { readonly ep: EpisodeView }) {
  return <Publish ep={ep} youtube={useYouTube()} />;
}

/** 유튜브 연결, 공개, 업로드한 영상 수정과 통계. */
function UploadStep({ ep }: { readonly ep: EpisodeView }) {
  const youtube = useYouTube();
  const connected = youtube.data?.connected === true;
  const uploaded = ep.youtube?.videoId ?? '';
  // 통계는 올린 영상이 바뀔 때만 다시 읽는다(작업 알림마다 유튜브 API 를 부르지 않게)
  const stats = useLoad(
    `yt-stats:${ep.projectId}:${uploaded}:${connected}`,
    () => (connected && uploaded !== '' ? api.youtubeStats(ep.projectId) : Promise.resolve([] as VideoStats[])),
    () => false,
  );
  return (
    <>
      <YouTubeCard status={youtube.data} reload={youtube.reload} />
      {stats.error !== null && <div className="callout warn">유튜브 통계를 불러오지 못했습니다: {stats.error}</div>}
      <VideoCard ep={ep} screen="upload" connected={connected} stats={stats.data?.find((s) => s.episodeId === ep.id)} />
    </>
  );
}
