import type { EpisodeView, VideoStats } from '@api/lecture.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { SendButton } from '@forgestead/ui/send/SendButton.tsx';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import {
  actionLabel,
  actionsOn,
  type EpisodeAction,
  type EpisodeScreen,
  isBusy,
  isPrimary,
  statsLine,
  statusLabel,
} from '../../lib/lecture.ts';
import { privacyText, whenText } from '../../lib/publish.ts';
import { CheckBody } from '../../review/CheckCard.tsx';
import { ReviewBody } from '../../review/ReviewCard.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { OwnVideoButton } from '../finish/OwnVideo.tsx';
import { Experience } from './Experience.tsx';
import { Performance } from './Performance.tsx';
import { ScheduleForm } from './Schedule.tsx';
import { StoryBody } from './Story.tsx';
import { askPrivacy, askRemove, YouTubeEdit } from './YouTubeEdit.tsx';

const STATUS_CLASS: Readonly<Record<EpisodeView['status'], string>> = {
  PLANNED: 'gray',
  WRITING: 'run',
  WRITTEN: 'wait',
  CHECKING: 'run',
  REVIEWING: 'run',
  RENDERING: 'run',
  RENDERED: 'info',
  PREPARING: 'run',
  UPLOADING: 'run',
  UPLOADED: 'ok',
  FAILED: 'err',
};

/**
 * 영상 카드(강의의 편이나 대본으로 만든 영상). 「제작」에서는 대본과 영상, 「업로드」에서는 유튜브의 공개 범위와 고치기, 통계를 맡는다. 영상 미리 보기는 둘 다 있다.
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
  const [when, setWhen] = useState(false);
  const actions = actionsOn(screen, ep, connected);
  const upload = screen === 'upload';
  const single = ep.source === 'SCRIPT';
  const canSchedule = connected && ep.status === 'UPLOADED' && ep.youtube?.schedulable === true;
  const gone = stats?.found === false;
  const sceneName = (id: string) => ep.visual?.scenes.find((s) => s.id === id)?.heading ?? id;
  const run = async (a: EpisodeAction) => {
    try {
      if (a === 'publish' || a === 'unpublish') {
        await askPrivacy(ep.id, a === 'publish' ? 'public' : 'private');
      } else if (a === 'approve' || a === 'rerender') {
        await api.renderEpisode(ep.id);
      } else if (a === 'rewrite') {
        if (
          ep.visual === null ||
          (await (single
            ? confirmAsk('화면을 다시 구성할까요?', '승인한 대본으로 화면 구성과 영상을 새로 만듭니다.', '다시 구성', 'plain')
            : confirmAsk('대본을 다시 생성할까요?', '현재 대본과 화면 구성을 새로 만든 것으로 바꿉니다.', '다시 생성', 'plain')))
        ) {
          await api.writeEpisode(ep.id);
        }
      } else if (a === 'upload' || a === 'reupload') {
        if (
          a === 'upload' ||
          (await confirmAsk(
            '다시 업로드할까요?',
            '유튜브에 새 영상으로 올라가고 이전 영상은 그대로 남습니다. 이전 영상을 내리려면 먼저 「유튜브에서 삭제」를 누르세요.',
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
  const applyThumbnail = async () => {
    try {
      const { error } = await api.applyThumbnail(ep.id);
      toast(error === null ? '썸네일을 적용했습니다.' : `썸네일을 적용하지 못했습니다: ${error}`, error === null ? 'ok' : 'err');
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <article className="card lec-ep">
      <div className="row lec-ep-head">
        {!single && <span className="lec-no">{ep.number}편</span>}
        <b className="lec-title">{ep.ownVideo ? ep.title : (ep.kit?.titles[ep.kit.title]?.title ?? ep.visual?.title ?? ep.title)}</b>
        <span className={`badge ${ep.uploadWaiting ? 'wait' : STATUS_CLASS[ep.status]}`}>{statusLabel(ep)}</span>
        {ep.ownVideo && <span className="badge gray">업로드한 파일</span>}
        {upload && ep.youtube !== null && <span className="badge gray">{privacyText(ep.youtube)}</span>}
      </div>
      {!upload && <p className="hint">{ep.goal}</p>}
      <div className="lec-meta">
        {!upload && !single && <span>목표 {seconds(ep.targetSec)}</span>}
        {!upload && !ep.ownVideo && ep.narrationChars > 0 && <span>내레이션 {ep.narrationChars.toLocaleString('ko-KR')}자</span>}
        {ep.videoSec !== null && <span>영상 {seconds(Math.round(ep.videoSec))}</span>}
        {!upload && !single && ep.covers.length > 0 && <span>다루는 내용: {ep.covers.join(', ')}</span>}
      </div>
      {!upload && !single && !ep.ownVideo && <Experience ep={ep} />}
      {ep.error !== null && ep.status === 'FAILED' && (
        <div className="callout err ep-failed">
          <span>{ep.error}</span>
          <SendButton
            kind="issue"
            label="이슈 후보로 보내기"
            draft={() => ({
              title: `영상 제작 실패: ${ep.title}`,
              body: `영상 플랫폼에서 「${ep.title}」 제작이 실패했습니다.\n\n${ep.error}`,
              from: `영상 「${ep.title}」`,
            })}
          />
        </div>
      )}
      {upload && ep.youtube?.thumbnailError != null && (
        <div className="callout warn ep-failed">
          <span>썸네일을 적용하지 못했습니다: {ep.youtube.thumbnailError}</span>
          {connected && !isBusy(ep) && (
            <button className="btn sm" onClick={() => void applyThumbnail()}>
              다시 적용
            </button>
          )}
        </div>
      )}
      {upload && ep.youtube?.shortError != null && <div className="callout warn">{ep.youtube.shortError}</div>}
      {upload && ep.ownVideo && ep.youtube !== null && ep.youtube.privacy !== 'public' && (
        <p className="hint">AI로 만들거나 합성한 장면이 있으면 공개하기 전에 YouTube 스튜디오의 영상 세부정보에서 표시하세요.</p>
      )}
      {upload && ep.youtube !== null && (
        <div className="lec-yt-line">
          <a href={ep.youtube.url} target="_blank" rel="noreferrer">
            {ep.youtube.url}
          </a>
          {ep.youtube.shortUrl !== null && (
            <a href={ep.youtube.shortUrl} target="_blank" rel="noreferrer">
              쇼츠 보기
            </a>
          )}
          {ep.youtube.publishAt !== null && <span>{whenText(ep.youtube.publishAt)} 공개 예정</span>}
          <span className="hint">{statsLine(stats)}</span>
        </div>
      )}
      {!upload && !ep.ownVideo && ep.story !== null && <StoryBody story={ep.story} />}
      {!upload && !single && !ep.ownVideo && ep.visual !== null && (
        <CheckBody
          key={ep.check?.id ?? 0}
          check={ep.check}
          nameOf={sceneName}
          actions={{
            start: isBusy(ep) ? null : () => api.checkEpisode(ep.id),
            fix: isBusy(ep) ? null : (picked) => api.fixEpisode(ep.id, picked),
          }}
        />
      )}
      {!upload && !ep.ownVideo && ep.visual !== null && (
        <ReviewBody
          key={`review-${ep.review?.id ?? 0}`}
          review={ep.review}
          nameOf={sceneName}
          actions={
            isBusy(ep)
              ? null
              : {
                  start: () => api.reviewEpisode(ep.id),
                  fix: (picked) => api.fixReview(ep.id, picked),
                  accept: () => api.acceptReview(ep.id),
                }
          }
        />
      )}
      <div className="row lec-actions">
        {actions.map((a) => (
          <button key={a} className={`btn sm${isPrimary(a, ep) ? ' primary' : ''}`} onClick={() => void run(a)}>
            {actionLabel(a, ep)}
          </button>
        ))}
        {upload && canSchedule && (
          <button className="btn sm" onClick={() => setWhen((o) => !o)} aria-expanded={when}>
            {ep.youtube!.publishAt === null ? '공개 예약' : '예약 변경, 취소'}
          </button>
        )}
        {upload && connected && ep.youtube !== null && !isBusy(ep) && (
          <button className="btn sm danger" onClick={() => void askRemove(ep.id, gone).catch(toastError)}>
            {gone ? '기록 삭제' : '유튜브에서 삭제'}
          </button>
        )}
        {!upload && !isBusy(ep) && <OwnVideoButton projectId={ep.projectId} episodeId={ep.id} hasVideo={ep.videoSec !== null} />}
        {isBusy(ep) && <span className="hint">진행 상황은 작업 목록(Alt+J)에서 볼 수 있습니다.</span>}
        <span className="sp" />
        {(ep.videoUrl !== null || ep.visual !== null) && (
          <button className="btn sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? '접기' : '자세히'}
          </button>
        )}
      </div>
      {upload && canSchedule && when && <ScheduleForm video={ep.id} youtube={ep.youtube!} onDone={() => setWhen(false)} />}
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
          poster={ep.posterUrl === null ? undefined : appUrl(`${ep.posterUrl}?v=${ep.videoSec ?? 0}`)}
          controls
          preload="metadata"
        />
      )}
      {upload && ep.youtube?.privacy === 'public' && <Performance video={ep.id} />}
      {upload && ep.youtube !== null && <YouTubeEdit video={ep.id} />}
      {!upload && !ep.ownVideo && narration.length > 0 && (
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
