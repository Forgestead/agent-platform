import { flowOf } from '@api/flow.ts';
import type { EpisodeView } from '@api/lecture.ts';
import type { PublishKitView } from '@api/publish-kit.ts';
import { type ProjectScreen, screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { firstEpisode, kitBadge, kitState, shortUsed } from '../../lib/kit.ts';
import { statusLabel } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { useYouTube } from '../../lib/youtube.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { SCREEN_ICONS } from '../../ui/icons.tsx';
import { toastError } from '../../ui/toast.tsx';
import { SettingsCard } from '../lecture/SettingsCard.tsx';
import { YouTubeCard } from '../lecture/YouTubeCard.tsx';
import { Preview } from './Preview.tsx';
import { ShortCard, ShortScreen } from './Shorts.tsx';
import { TextCard, Titles } from './Texts.tsx';
import { Thumbnails } from './Thumbnails.tsx';

/** 업로드하기 전에 썸네일, 제목, 설명, 태그를 후보 중에서 선택하고 다듬는 단계. 업로드는 여기서 시작한다. */
export function Publish({ detail }: { readonly detail: ProjectDetail }) {
  const projectId = detail.project.id;
  const lecture = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId));
  const youtube = useYouTube();
  const [picked, setPicked] = useState<number | null>(null);
  const single = flowOf(detail.project, 'publish') === 'video';
  const head = (
    <div className="head">
      <h1>공개 준비</h1>
      <span className="sub">썸네일, 제목, 설명을 후보 중에서 선택하고 다듬습니다</span>
    </div>
  );
  if (lecture.data === null) {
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
  const { episodes, settings } = lecture.data;
  const ep = episodes.find((e) => e.id === picked) ?? firstEpisode(episodes);
  const connected = youtube.data?.connected === true;
  return (
    <>
      {head}
      {ep === null || episodes.every((e) => e.videoSec === null && e.youtube === null) ? (
        <Empty projectId={projectId} to={single ? 'finish' : 'lecture'} />
      ) : (
        <>
          {episodes.length > 1 && (
            <div className="pub-eps" role="group" aria-label="편 선택">
              {episodes.map((e) => {
                const [cls, text] = kitBadge(e);
                return (
                  <button key={e.id} className="pub-ep" aria-pressed={e.id === ep.id} title={e.title} onClick={() => setPicked(e.id)}>
                    {e.number}편 <span className={`badge ${cls}`}>{text}</span>
                  </button>
                );
              })}
            </div>
          )}
          {youtube.data !== null && !connected && <YouTubeCard status={youtube.data} reload={youtube.reload} />}
          <Body key={ep.id} ep={ep} connected={connected} channel={youtube.data?.channelTitle ?? null} />
        </>
      )}
      <SettingsCard
        projectId={projectId}
        projectName={detail.project.name}
        settings={settings}
        single={single}
        show={['approvePublish', 'makeShorts']}
      />
    </>
  );
}

function Body({ ep, connected, channel }: { readonly ep: EpisodeView; readonly connected: boolean; readonly channel: string | null }) {
  const [waiting, setWaiting] = useState(false);
  const state = kitState(ep);
  const [atShort, setAtShort] = useState(false);
  const act = async (run: () => Promise<unknown>) => {
    setWaiting(true);
    try {
      await run();
      return true;
    } catch (e) {
      toastError(e);
      return false;
    } finally {
      setWaiting(false);
    }
  };
  const make = () => void act(() => api.makeKit(ep.id, 'all'));
  const kit = ep.kit;
  // 후보를 만드는 동안에도 쇼츠를 만들고 고칠 수 있다
  const shorts = {
    ep,
    connected,
    act,
    locked: waiting || (state !== 'ready' && state !== 'making' && state !== 'done' && state !== 'none'),
  };
  const video = ep.short?.video ?? null;
  if (atShort && video !== null) {
    return <ShortScreen {...shorts} video={video} back={() => setAtShort(false)} />;
  }
  const shortCard = <ShortCard {...shorts} open={() => setAtShort(true)} />;
  if (kit === null) {
    return (
      <section className="card empty">
        {state === 'none' ? (
          <>
            <b>{ep.error === null ? '아직 후보를 만들지 않았습니다' : '후보를 만들지 못했습니다'}</b>
            <span>{ep.error ?? '영상을 바탕으로 썸네일, 제목, 설명, 태그를 만듭니다'}</span>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={waiting} onClick={make}>
                {ep.error === null ? '후보 만들기' : '다시 만들기'}
              </button>
              {connected && (
                <button className="btn" disabled={waiting} onClick={() => void act(() => upload(ep, false))}>
                  후보 없이 업로드
                </button>
              )}
            </div>
          </>
        ) : state === 'done' ? (
          <Uploaded ep={ep} />
        ) : (
          <>
            <b>{state === 'making' ? '후보를 만드는 중입니다' : state === 'early' ? '영상이 완성되면 후보를 만듭니다' : statusLabel(ep)}</b>
            {state === 'making' && <span>장면을 골라 썸네일을 그리고 제목과 설명을 씁니다</span>}
          </>
        )}
      </section>
    );
  }
  // 작업이 돌거나 이미 업로드했으면 보기만 한다. 고친 것이 유튜브에 가지 않는다
  const locked = waiting || state !== 'ready';
  const parts = { ep, kit, locked, act };
  return (
    <div className="pub">
      <div>
        {state === 'making' && <div className="callout info">후보를 다시 만드는 중입니다. 끝나면 이 화면이 바뀝니다.</div>}
        {state === 'ready' && ep.error !== null && <div className="callout err">{ep.error}</div>}
        <Thumbnails {...parts} />
        <Titles {...parts} />
        <TextCard {...parts} />
      </div>
      <aside>
        <Preview ep={ep} kit={kit} channel={channel} />
        {shortCard}
        <section className="card pub-go">
          {state === 'done' ? (
            <Uploaded ep={ep} />
          ) : (
            <>
              <button
                className="btn primary"
                disabled={locked || !connected}
                onClick={() => void act(() => upload(ep, true))}
                title={connected ? undefined : '유튜브를 연결하면 업로드할 수 있습니다'}
              >
                {state === 'busy' ? statusLabel(ep) : '선택한 대로 업로드'}
              </button>
              {shortUsed(ep) && (
                <button
                  className="btn"
                  disabled={locked || !connected}
                  onClick={() =>
                    void act(async () => {
                      await api.patchShort(ep.id, { use: false });
                      await upload(ep, true);
                    })
                  }
                >
                  쇼츠 빼고 업로드
                </button>
              )}
              <button className="btn" disabled={locked} onClick={make}>
                모두 다시 만들기
              </button>
              <p className="hint">비공개로 업로드합니다. 공개는 「업로드」 단계에서 합니다.</p>
            </>
          )}
        </section>
      </aside>
    </div>
  );
}

/** 카드가 함께 받는 것. `act` 는 요청하는 동안 단추를 막고 실패를 알린다. */
export interface KitParts {
  readonly ep: EpisodeView;
  readonly kit: PublishKitView;
  readonly locked: boolean;
  readonly act: (run: () => Promise<unknown>) => Promise<boolean>;
}

async function upload(ep: EpisodeView, picked: boolean): Promise<void> {
  if (
    ep.short?.state === 'MAKING' &&
    !(await confirmAsk(
      '본편만 먼저 업로드할까요?',
      '쇼츠를 아직 만드는 중입니다. 쇼츠는 완성된 뒤 이 화면에서 따로 업로드할 수 있습니다.',
      '업로드',
      'plain',
    ))
  ) {
    return;
  }
  if (
    (picked && ep.youtube === null) ||
    (await confirmAsk(
      ep.youtube === null ? '후보 없이 업로드할까요?' : '다시 업로드할까요?',
      ep.youtube === null
        ? '지금 제목과 영상의 첫 그림으로 비공개로 업로드합니다.'
        : '유튜브에 새 영상으로 올라가고 이전 영상은 그대로 남습니다.',
      '업로드',
      'plain',
    ))
  ) {
    await api.uploadEpisode(ep.id);
  }
}

function Uploaded({ ep }: { readonly ep: EpisodeView }) {
  return (
    <>
      <b>유튜브에 업로드했습니다</b>
      <span className="hint">제목, 설명, 썸네일은 「업로드」 단계에서 수정합니다.</span>
      <a className="btn primary" href={appUrl(screenPath({ screen: 'upload', projectId: ep.projectId }))} onClick={onLink}>
        업로드로
      </a>
    </>
  );
}

function Empty({ projectId, to }: { readonly projectId: number; readonly to: ProjectScreen }) {
  const Icon = SCREEN_ICONS.publish;
  return (
    <div className="card empty">
      <div className="big">
        <Icon />
      </div>
      <b>완성된 영상이 아직 없습니다</b>
      <a className="btn primary" href={appUrl(screenPath({ screen: to, projectId }))} onClick={onLink}>
        제작으로
      </a>
    </div>
  );
}
