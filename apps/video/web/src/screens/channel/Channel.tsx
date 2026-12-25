import { type ChannelVideo, PRIVACIES, PRIVACY_LABELS, type VideoStats } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { ago, seconds } from '../../lib/format.ts';
import { type ChannelFilter, channelGroups, channelTotals, statsLine } from '../../lib/lecture.ts';
import { privacyText, whenText } from '../../lib/publish.ts';
import { onLink } from '../../lib/router.ts';
import { useLoad } from '../../lib/use-load.ts';
import { SCREEN_ICONS } from '../../ui/icons.tsx';
import { toastError } from '../../ui/toast.tsx';
import { Performance } from '../lecture/Performance.tsx';
import { ScheduleForm } from '../lecture/Schedule.tsx';
import { YouTubeCard } from '../lecture/YouTubeCard.tsx';
import { askPrivacy, YouTubeEdit } from '../lecture/YouTubeEdit.tsx';

/**
 * 채널: 이 플랫폼에서 유튜브에 업로드한 영상을 프로젝트를 가리지 않고 모아 관리한다(공개 범위와 예약, 제목, 설명, 썸네일, 성과).
 * 유튜브에서 직접 올린 영상은 보이지 않는다. 목록은 기록만 읽어 연결이 없어도 보이고, 통계와 수정은 연결했을 때만 된다.
 */
export function Channel() {
  const youtube = useLoad(
    'youtube',
    () => api.youtube(),
    () => false,
  );
  const videos = useLoad(
    'channel',
    () => api.channel(),
    (e) => e.type === 'record' && (e.change.what === 'episode' || e.change.what === 'project'),
  );
  const list = videos.data ?? [];
  const connected = youtube.data?.connected === true;
  const ids = list.map((v) => v.youtube.videoId).join(',');
  // 통계는 목록이 바뀔 때만 다시 읽는다(기록 알림마다 유튜브 API 를 부르지 않게)
  const stats = useLoad(
    `channel-stats:${ids}:${connected}`,
    () => (connected && ids !== '' ? api.channelStats() : Promise.resolve([] as VideoStats[])),
    () => false,
  );
  const [filter, setFilter] = useState<ChannelFilter>(null);
  const statsOf = new Map((stats.data ?? []).map((s) => [s.episodeId, s]));
  // 공개 범위를 바꿔 고른 범위의 영상이 없어졌으면 전체를 보인다
  const counts = PRIVACIES.map((p) => ({ key: p, count: list.filter((v) => v.youtube.privacy === p).length })).filter((c) => c.count > 0);
  const on = counts.some((c) => c.key === filter) ? filter : null;
  return (
    <>
      <div className="head">
        <h1>채널</h1>
        <span className="sub">이 플랫폼에서 유튜브에 업로드한 영상{list.length > 0 && ` ${list.length}개`}</span>
      </div>
      <YouTubeCard status={youtube.data} reload={youtube.reload} />
      {stats.error !== null && <div className="callout warn">유튜브 통계를 불러오지 못했습니다: {stats.error}</div>}
      {videos.error !== null && <div className="callout err">{videos.error}</div>}
      {videos.data === null ? (
        videos.error === null && (
          <div className="card">
            <div className="skel" style={{ width: '45%' }} />
          </div>
        )
      ) : list.length === 0 ? (
        <div className="card empty">
          <div className="big">{SCREEN_ICONS.channel()}</div>
          <b>아직 업로드한 영상이 없습니다</b>
          <span>프로젝트의 「업로드」 단계에서 유튜브에 업로드하면 여기에 모입니다.</span>
          <a className="btn" href={appUrl('/')} onClick={onLink}>
            보드로
          </a>
        </div>
      ) : (
        <>
          {stats.data !== null && stats.data.length > 0 && <Totals stats={stats.data} />}
          {counts.length > 1 && (
            <div className="tagrow bfilter" role="group" aria-label="공개 범위">
              {[{ key: null, count: list.length }, ...counts].map((c) => (
                <button key={c.key ?? 'all'} type="button" className="tagchip" aria-pressed={on === c.key} onClick={() => setFilter(c.key)}>
                  {c.key === null ? '전체' : PRIVACY_LABELS[c.key]}
                  <span className="n">{c.count}</span>
                </button>
              ))}
            </div>
          )}
          {channelGroups(list, on).map((g) => (
            <section key={g.course} className="card ch-group">
              <div className="row lec-bar">
                <h2>{g.course}</h2>
                <span className="hint">{g.videos.length}편</span>
                <span className="sp" />
                {g.playlistUrl !== null && (
                  <a className="btn sm" href={g.playlistUrl} target="_blank" rel="noreferrer">
                    재생목록 열기
                  </a>
                )}
              </div>
              <ul className="ch-list">
                {g.videos.map((v) => (
                  <VideoRow key={v.episodeId} v={v} stats={statsOf.get(v.episodeId)} connected={connected} reload={stats.reload} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}

function Totals({ stats }: { readonly stats: readonly VideoStats[] }) {
  const t = channelTotals(stats);
  const items = [
    ['조회수', t.views.toLocaleString('ko-KR')],
    ['좋아요', t.likes.toLocaleString('ko-KR')],
    ['시청 시간', t.watchMinutes === null ? '집계 전' : `${Math.round(t.watchMinutes).toLocaleString('ko-KR')}분`],
  ] as const;
  return (
    <dl className="card ch-totals">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function VideoRow({
  v,
  stats,
  connected,
  reload,
}: {
  readonly v: ChannelVideo;
  readonly stats: VideoStats | undefined;
  readonly connected: boolean;
  readonly reload: () => void;
}) {
  /** 아래에 펼친 것. */
  const [open, setOpen] = useState<'edit' | 'when' | 'performance' | null>(null);
  const toggle = (what: typeof open) => setOpen((o) => (o === what ? null : what));
  const blocked = connected ? undefined : '유튜브를 먼저 연결하세요';
  const [noPoster, setNoPoster] = useState(false);
  const gone = stats?.found === false;
  const isPublic = v.youtube.privacy === 'public';
  return (
    <li className="ch-video">
      <a className="ch-thumb" href={v.youtube.url} target="_blank" rel="noreferrer" aria-label={`유튜브에서 보기: ${v.title}`}>
        {noPoster || v.posterUrl === null ? (
          SCREEN_ICONS.channel()
        ) : (
          // 같은 편을 다시 만들면 주소가 같아 옛 그림이 보이지 않게 길이를 붙인다
          <img src={appUrl(`${v.posterUrl}?v=${v.videoSec ?? 0}`)} alt="" loading="lazy" onError={() => setNoPoster(true)} />
        )}
        {v.videoSec !== null && <span className="ch-len">{seconds(Math.round(v.videoSec))}</span>}
      </a>
      <div className="ch-body">
        <div className="row lec-ep-head">
          {/* 유튜브에서 고친 제목이 있으면 그것이 지금 제목이다 */}
          <b className="lec-title">{stats?.title ?? v.title}</b>
          <span className={`badge ${gone ? 'err' : isPublic ? 'ok' : 'gray'}`}>{gone ? '유튜브에서 삭제됨' : privacyText(v.youtube)}</span>
        </div>
        <div className="lec-meta">
          <a href={appUrl(screenPath({ screen: 'upload', projectId: v.projectId }))} onClick={onLink}>
            {v.projectName}
            {v.number !== null && ` ${v.number}편`}
          </a>
          <span>{ago(v.youtube.uploadedAt)} 업로드</span>
          {!gone && v.youtube.publishAt !== null && <span>{whenText(v.youtube.publishAt)} 공개 예정</span>}
          {connected && !gone && <span>{statsLine(stats)}</span>}
        </div>
        {v.youtube.thumbnailError !== null && !gone && (
          <div className="callout warn">썸네일을 적용하지 못했습니다: {v.youtube.thumbnailError}</div>
        )}
        {!gone && (
          <div className="row lec-actions">
            <button
              className={`btn sm${isPublic || v.youtube.publishAt !== null ? '' : ' primary'}`}
              disabled={!connected}
              title={blocked}
              onClick={() => void askPrivacy(v.episodeId, isPublic ? 'private' : 'public').catch(toastError)}
            >
              {isPublic ? '비공개로 전환' : '공개로 전환'}
            </button>
            {v.youtube.schedulable && (
              <button
                className="btn sm"
                disabled={!connected}
                title={blocked}
                aria-expanded={open === 'when'}
                onClick={() => toggle('when')}
              >
                {v.youtube.publishAt === null ? '공개 예약' : '예약 변경, 취소'}
              </button>
            )}
            {isPublic && (
              <button
                className="btn sm"
                disabled={!connected}
                title={blocked}
                aria-expanded={open === 'performance'}
                onClick={() => toggle('performance')}
              >
                성과
              </button>
            )}
            <button className="btn sm" disabled={!connected} title={blocked} aria-expanded={open === 'edit'} onClick={() => toggle('edit')}>
              {open === 'edit' ? '접기' : '제목, 설명, 썸네일 수정'}
            </button>
          </div>
        )}
        {open === 'when' && v.youtube.schedulable && connected && !gone && (
          <ScheduleForm episodeId={v.episodeId} youtube={v.youtube} onDone={() => setOpen(null)} />
        )}
        {open === 'performance' && isPublic && connected && !gone && <Performance episodeId={v.episodeId} />}
        {open === 'edit' && connected && !gone && <YouTubeEdit episodeId={v.episodeId} onSaved={reload} />}
      </div>
    </li>
  );
}
