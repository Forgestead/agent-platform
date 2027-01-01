import { type ChannelUploads, PRIVACIES, PRIVACY_LABELS, type VideoNumbers, type VideoStats } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import {
  arrange,
  CHANNEL_SORTS,
  type ChannelFilter,
  type ChannelGroup,
  type ChannelItem,
  channelItems,
  type ChannelSort,
  channelTotals,
  filterItems,
  SORT_LABELS,
  STATE_LABELS,
} from '../../lib/channel.ts';
import { ago, seconds } from '../../lib/format.ts';
import { statsLine } from '../../lib/lecture.ts';
import { privacyText, whenText } from '../../lib/publish.ts';
import { onLink } from '../../lib/router.ts';
import { useLoad } from '../../lib/use-load.ts';
import { useYouTube } from '../../lib/youtube.ts';
import { SCREEN_ICONS } from '../../ui/icons.tsx';
import { toastError } from '../../ui/toast.tsx';
import { Performance } from '../video/Performance.tsx';
import { ScheduleForm } from '../video/Schedule.tsx';
import { YouTubeCard } from '../video/YouTubeCard.tsx';
import { askPrivacy, askRemove, YouTubeEdit } from '../video/YouTubeEdit.tsx';

/** 묶음 하나에 한 번에 보이는 영상의 수. */
const PAGE = 30;

/**
 * 채널: 연결한 유튜브 계정의 영상을 모두 모아 관리한다(공개 범위와 예약, 제목, 설명, 썸네일, 성과). 이 플랫폼에서 업로드한 영상은 기록을
 * 읽어 연결이 없어도 보이고, 유튜브에서 직접 올린 영상과 통계, 수정은 연결했을 때만 된다.
 */
export function Channel() {
  const youtube = useYouTube();
  const videos = useLoad(
    'channel',
    () => api.channel(),
    (e) => e.type === 'record' && (e.change.what === 'episode' || e.change.what === 'project'),
  );
  const own = videos.data ?? [];
  const connected = youtube.data?.connected === true;
  const ids = own.map((v) => v.youtube.videoId).join(',');
  // 통계는 목록이 바뀔 때만 다시 읽는다(기록 알림마다 유튜브 API 를 부르지 않게)
  const stats = useLoad(
    `channel-stats:${ids}:${connected}`,
    () => (connected && ids !== '' ? api.channelStats() : Promise.resolve([] as VideoStats[])),
    () => false,
  );
  // 직접 올린 영상은 기록이 없어 화면을 열 때와 여기서 고친 뒤에 유튜브에서 읽는다
  const uploads = useLoad(
    `channel-uploads:${connected ? youtube.data?.channelId : ''}`,
    () => (connected ? api.channelUploads() : Promise.resolve(null as ChannelUploads | null)),
    () => false,
  );
  const [filter, setFilter] = useState<ChannelFilter>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ChannelSort>('group');
  const list = channelItems(own, stats.data ?? [], uploads.data?.videos ?? []);
  // 공개 범위를 바꿔 고른 범위의 영상이 없어졌으면 전체를 보인다
  const counts = PRIVACIES.map((p) => ({ key: p, count: list.filter((v) => v.youtube.privacy === p).length })).filter((c) => c.count > 0);
  const on = counts.some((c) => c.key === filter) ? filter : null;
  const groups = arrange(filterItems(list, on, query), sort);
  const numbers = list.flatMap((v) => (v.stats?.found === true ? [v.stats] : []));
  const reading = youtube.data === null ? youtube.error === null : connected && uploads.loading;
  return (
    <>
      <div className="head">
        <h1>채널</h1>
        <span className="sub">
          {connected ? '유튜브 채널의 모든 영상' : '이 플랫폼에서 유튜브에 업로드한 영상'}
          {list.length > 0 && !reading && ` ${list.length}개`}
        </span>
      </div>
      <YouTubeCard status={youtube.data} reload={youtube.reload} />
      {stats.error !== null && <div className="callout warn">유튜브 통계를 불러오지 못했습니다: {stats.error}</div>}
      {uploads.error !== null && (
        <div className="callout warn">
          유튜브에서 직접 올린 영상을 불러오지 못했습니다: {uploads.error}{' '}
          <button type="button" className="btn sm" onClick={uploads.reload}>
            다시 시도
          </button>
        </div>
      )}
      {videos.error !== null && <div className="callout err">{videos.error}</div>}
      {youtube.data?.connected === false && own.length > 0 && (
        <p className="hint">유튜브를 연결하면 유튜브에서 직접 올린 영상도 함께 보입니다.</p>
      )}
      {list.length > 0 && (
        <>
          {numbers.length > 0 && <Totals stats={numbers} subscribers={uploads.data?.subscribers ?? null} />}
          <div className="row ch-tools">
            <div className="tagrow bfilter" role="group" aria-label="공개 범위">
              {counts.length > 1 &&
                [{ key: null, count: list.length }, ...counts].map((c) => (
                  <button
                    key={c.key ?? 'all'}
                    type="button"
                    className="tagchip"
                    aria-pressed={on === c.key}
                    onClick={() => setFilter(c.key)}
                  >
                    {c.key === null ? '전체' : PRIVACY_LABELS[c.key]}
                    <span className="n">{c.count}</span>
                  </button>
                ))}
            </div>
            <input
              className="in"
              type="search"
              placeholder="제목 검색"
              aria-label="제목 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select className="in" aria-label="정렬" value={sort} onChange={(e) => setSort(e.target.value as ChannelSort)}>
              {CHANNEL_SORTS.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          {groups.length === 0 && !reading && <div className="card empty">조건에 맞는 영상이 없습니다.</div>}
          {groups.map((g) => (
            <Group
              // 조건을 바꾸면 처음 30개부터 다시 보인다
              key={`${g.videos[0]!.project === null}:${g.name}:${sort}:${on}:${query}`}
              group={g}
              connected={connected}
              reload={(v) => (v.project === null ? uploads.reload() : stats.reload())}
            />
          ))}
        </>
      )}
      {reading || (videos.data === null && videos.error === null) ? (
        <div className="card" role="status">
          <span className="hint">유튜브의 영상을 불러오는 중입니다.</span>
          <div className="skel" style={{ width: '45%', marginTop: 10 }} />
        </div>
      ) : (
        list.length === 0 && videos.error === null && uploads.error === null && <Empty connected={connected} />
      )}
    </>
  );
}

function Empty({ connected }: { readonly connected: boolean }) {
  return (
    <div className="card empty">
      <div className="big">{SCREEN_ICONS.channel()}</div>
      <b>아직 업로드한 영상이 없습니다</b>
      <span>
        프로젝트의 「업로드」 단계에서 유튜브에 업로드하면 여기에 모입니다.
        {!connected && ' 유튜브를 연결하면 유튜브에서 직접 올린 영상도 함께 보입니다.'}
      </span>
      <a className="btn" href={appUrl('/')} onClick={onLink}>
        프로젝트 목록으로
      </a>
    </div>
  );
}

function Group(props: { readonly group: ChannelGroup; readonly connected: boolean; readonly reload: (v: ChannelItem) => void }) {
  const { group: g, connected, reload } = props;
  const [limit, setLimit] = useState(PAGE);
  const rest = g.videos.length - limit;
  return (
    <section className="card ch-group">
      {g.name !== null && (
        <div className="row lec-bar">
          <h2>{g.name}</h2>
          <span className="hint">{g.videos.length}개</span>
          <span className="sp" />
          {g.playlistUrl !== null && (
            <a className="btn sm" href={g.playlistUrl} target="_blank" rel="noreferrer">
              재생목록 열기
            </a>
          )}
        </div>
      )}
      <ul className={`ch-list${g.name === null ? ' flat' : ''}`}>
        {g.videos.slice(0, limit).map((v) => (
          <VideoRow key={v.ref} v={v} connected={connected} reload={() => reload(v)} />
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className="btn sm ch-more" onClick={() => setLimit((n) => n + PAGE)}>
          더 보기({rest}개 남음)
        </button>
      )}
    </section>
  );
}

function Totals({ stats, subscribers }: { readonly stats: readonly VideoNumbers[]; readonly subscribers: number | null }) {
  const t = channelTotals(stats);
  const items = [
    ...(subscribers === null ? [] : [['구독자', `${subscribers.toLocaleString('ko-KR')}명`]]),
    ['조회수', t.views.toLocaleString('ko-KR')],
    ['좋아요', t.likes.toLocaleString('ko-KR')],
    ['시청 시간', t.watchMinutes === null ? '집계 전' : `${Math.round(t.watchMinutes).toLocaleString('ko-KR')}분`],
  ];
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

function VideoRow({ v, connected, reload }: { readonly v: ChannelItem; readonly connected: boolean; readonly reload: () => void }) {
  /** 아래에 펼친 것. */
  const [open, setOpen] = useState<'edit' | 'when' | 'performance' | null>(null);
  const toggle = (what: typeof open) => setOpen((o) => (o === what ? null : what));
  const blocked = connected ? undefined : '유튜브를 먼저 연결하세요';
  const [noPoster, setNoPoster] = useState(false);
  const gone = v.stats?.found === false;
  const isPublic = v.youtube.privacy === 'public';
  // 이 플랫폼에서 올린 영상은 기록 알림으로 바뀌고, 직접 올린 영상은 유튜브에서 다시 읽는다
  const refresh = () => {
    if (v.project === null) {
      reload();
    }
  };
  const changePrivacy = async () => {
    await askPrivacy(v.ref, isPublic ? 'private' : 'public');
    refresh();
  };
  const remove = async () => {
    if (await askRemove(v.ref, gone)) {
      refresh();
    }
  };
  const scheduled = () => {
    setOpen(null);
    refresh();
  };
  return (
    <li className="ch-video">
      <a className="ch-thumb" href={v.youtube.url} target="_blank" rel="noreferrer" aria-label={`유튜브에서 보기: ${v.title}`}>
        {noPoster || v.image === null ? (
          SCREEN_ICONS.channel()
        ) : (
          <img
            src={v.image.startsWith('/') ? appUrl(v.image) : v.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setNoPoster(true)}
          />
        )}
        {v.videoSec !== null && <span className="ch-len">{seconds(Math.round(v.videoSec))}</span>}
      </a>
      <div className="ch-body">
        <div className="row lec-ep-head">
          <b className="lec-title">{v.title}</b>
          <span className={`badge ${gone ? 'err' : isPublic ? 'ok' : 'gray'}`}>{gone ? '유튜브에서 삭제됨' : privacyText(v.youtube)}</span>
          {v.state !== null && (
            <span className={`badge ${v.state === 'failed' || v.state === 'rejected' ? 'err' : 'info'}`}>{STATE_LABELS[v.state]}</span>
          )}
        </div>
        <div className="lec-meta">
          {v.project !== null && (
            <a
              href={appUrl(
                screenPath(
                  typeof v.ref === 'number'
                    ? { screen: 'video', projectId: v.project.id, episodeId: v.ref, step: 'upload' }
                    : { screen: 'playlist', projectId: v.project.id },
                ),
              )}
              onClick={onLink}
            >
              {v.project.label}
            </a>
          )}
          <span>{ago(v.youtube.uploadedAt)} 업로드</span>
          {!gone && v.youtube.publishAt !== null && <span>{whenText(v.youtube.publishAt)} 공개 예정</span>}
          {connected && !gone && <span>{statsLine(v.stats)}</span>}
        </div>
        {v.youtube.thumbnailError !== null && !gone && (
          <div className="callout warn">썸네일을 적용하지 못했습니다: {v.youtube.thumbnailError}</div>
        )}
        <div className="row lec-actions">
          {!gone && (
            <>
              <button
                className={`btn sm${isPublic || v.youtube.publishAt !== null || v.project === null ? '' : ' primary'}`}
                disabled={!connected}
                title={blocked}
                onClick={() => void changePrivacy().catch(toastError)}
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
              <button
                className="btn sm"
                disabled={!connected}
                title={blocked}
                aria-expanded={open === 'edit'}
                onClick={() => toggle('edit')}
              >
                {open === 'edit' ? '접기' : '제목, 설명, 썸네일 수정'}
              </button>
            </>
          )}
          <button className="btn sm danger" disabled={!connected} title={blocked} onClick={() => void remove().catch(toastError)}>
            {gone ? '기록 삭제' : '삭제'}
          </button>
        </div>
        {open === 'when' && v.youtube.schedulable && connected && !gone && (
          <ScheduleForm video={v.ref} youtube={v.youtube} onDone={scheduled} />
        )}
        {open === 'performance' && isPublic && connected && !gone && <Performance video={v.ref} />}
        {open === 'edit' && connected && !gone && <YouTubeEdit video={v.ref} onSaved={reload} />}
      </div>
    </li>
  );
}
