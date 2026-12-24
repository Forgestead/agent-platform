import { EPISODE_STATUS_LABELS, type EpisodeView, PRIVACY_LABELS, type VideoStats } from '@api/lecture.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { ACTION_LABELS, actionsOn, type EpisodeAction, type EpisodeScreen, isBusy, isPrimary, statsLine } from '../../lib/lecture.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toastError } from '../../ui/toast.tsx';
import { askPrivacy, YouTubeEdit } from './YouTubeEdit.tsx';

const STATUS_CLASS: Readonly<Record<EpisodeView['status'], string>> = {
  PLANNED: 'gray',
  WRITING: 'run',
  WRITTEN: 'wait',
  RENDERING: 'run',
  RENDERED: 'info',
  UPLOADING: 'run',
  UPLOADED: 'ok',
  FAILED: 'err',
};

/**
 * 편 카드. 「영상 만들기」에서는 대본과 영상, 「업로드」에서는 유튜브의 공개 범위와 고치기, 통계를 맡는다. 영상 미리 보기는 둘 다 있다.
 */
export function EpisodeCard({
  ep,
  screen,
  connected,
  stats,
}: {
  readonly ep: EpisodeView;
  readonly screen: EpisodeScreen;
  readonly connected: boolean;
  readonly stats: VideoStats | undefined;
}) {
  const [open, setOpen] = useState(false);
  const actions = actionsOn(screen, ep, connected);
  const upload = screen === 'upload';
  const run = async (a: EpisodeAction) => {
    try {
      if (a === 'publish' || a === 'unpublish') {
        await askPrivacy(ep.id, a === 'publish' ? 'public' : 'private');
      } else if (a === 'approve' || a === 'rerender') {
        await api.renderEpisode(ep.id);
      } else if (a === 'rewrite') {
        if (
          ep.visual === null ||
          (await confirmAsk('대본을 다시 생성할까요?', '현재 대본과 화면 구성을 새로 만든 것으로 바꿉니다.', '다시 생성', 'plain'))
        ) {
          await api.writeEpisode(ep.id);
        }
      } else if (a === 'upload' || a === 'reupload') {
        if (
          a === 'upload' ||
          (await confirmAsk(
            '다시 업로드할까요?',
            '유튜브에 새 영상으로 올라갑니다. 이전 영상은 유튜브에서 직접 삭제하세요.',
            '업로드',
            'plain',
          ))
        ) {
          await api.uploadEpisode(ep.id);
        }
      }
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <article className="card lec-ep">
      <div className="row lec-ep-head">
        <span className="lec-no">{ep.number}편</span>
        <b className="lec-title">{ep.visual?.title ?? ep.title}</b>
        <span className={`badge ${STATUS_CLASS[ep.status]}`}>{EPISODE_STATUS_LABELS[ep.status]}</span>
        {upload && ep.youtube !== null && <span className="badge gray">{PRIVACY_LABELS[ep.youtube.privacy]}</span>}
      </div>
      {!upload && <p className="hint">{ep.goal}</p>}
      <div className="lec-meta">
        {!upload && <span>목표 {seconds(ep.targetSec)}</span>}
        {!upload && ep.narrationChars > 0 && <span>내레이션 {ep.narrationChars.toLocaleString('ko-KR')}자</span>}
        {ep.videoSec !== null && <span>영상 {seconds(Math.round(ep.videoSec))}</span>}
        {!upload && ep.covers.length > 0 && <span>다루는 내용: {ep.covers.join(', ')}</span>}
      </div>
      {ep.error !== null && ep.status === 'FAILED' && <div className="callout err">{ep.error}</div>}
      {upload && ep.youtube?.thumbnailError != null && (
        <div className="callout warn">썸네일을 적용하지 못했습니다: {ep.youtube.thumbnailError}</div>
      )}
      {upload && ep.youtube !== null && (
        <div className="lec-yt-line">
          <a href={ep.youtube.url} target="_blank" rel="noreferrer">
            {ep.youtube.url}
          </a>
          <span className="hint">{statsLine(stats)}</span>
        </div>
      )}
      <div className="row lec-actions">
        {actions.map((a) => (
          <button key={a} className={`btn sm${isPrimary(a, ep) ? ' primary' : ''}`} onClick={() => void run(a)}>
            {ACTION_LABELS[a]}
          </button>
        ))}
        {isBusy(ep) && <span className="hint">진행 상황은 작업 목록(Alt+J)에서 볼 수 있습니다.</span>}
        <span className="sp" />
        {(ep.videoUrl !== null || ep.visual !== null) && (
          <button className="btn sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? '접기' : '자세히'}
          </button>
        )}
      </div>
      {open && <EpisodeDetail ep={ep} upload={upload} />}
    </article>
  );
}

/** 펼친 편: 영상 미리 보기와 내레이션, 업로드 화면이면 유튜브의 제목, 설명, 썸네일 수정. */
function EpisodeDetail({ ep, upload }: { readonly ep: EpisodeView; readonly upload: boolean }) {
  const narration = ep.visual?.scenes.map((s) => ({ id: s.id, heading: s.heading, say: s.beats.map((b) => b.say).join(' ') })) ?? [];
  return (
    <div className="lec-detail">
      {ep.videoUrl !== null && (
        // 같은 편을 다시 만들면 주소가 같아 옛 영상이 보이지 않게 길이를 붙인다
        <video
          className="lec-video"
          src={appUrl(`${ep.videoUrl}?v=${ep.videoSec ?? 0}`)}
          poster={appUrl(`${ep.videoUrl.replace(/episode\.mp4$/, 'poster.png')}?v=${ep.videoSec ?? 0}`)}
          controls
          preload="metadata"
        />
      )}
      {upload && ep.youtube !== null && <YouTubeEdit episodeId={ep.id} />}
      {!upload && narration.length > 0 && (
        <details>
          <summary>내레이션({narration.length}장면)</summary>
          <ol className="lec-narr">
            {narration.map((n) => (
              <li key={n.id}>
                {n.heading !== null && <b>{n.heading}</b>} {n.say}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
