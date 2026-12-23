import { EPISODE_STATUS_LABELS, type EpisodeView, PRIVACY_LABELS, type VideoStats } from '@api/lecture.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type ChangeEvent, useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { ACTION_LABELS, type EpisodeAction, episodeActions, isBusy, statsLine } from '../../lib/lecture.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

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

/** 편 카드: 주제, 상태, 단추, 영상 미리 보기, 올린 영상의 공개 범위와 고치기, 통계. */
export function EpisodeCard({
  ep,
  connected,
  stats,
}: {
  readonly ep: EpisodeView;
  readonly connected: boolean;
  readonly stats: VideoStats | undefined;
}) {
  const [open, setOpen] = useState(false);
  const actions = episodeActions(ep, connected);
  const run = async (a: EpisodeAction) => {
    try {
      if (a === 'publish' || a === 'unpublish') {
        const pub = a === 'publish';
        const ok = await confirmAsk(
          pub ? '공개로 전환할까요?' : '비공개로 전환할까요?',
          pub ? '누구나 유튜브에서 이 영상을 볼 수 있습니다.' : '링크를 아는 사람도 더 이상 볼 수 없습니다.',
          pub ? '공개' : '비공개',
          pub ? 'plain' : 'danger',
        );
        if (ok) {
          await api.setPrivacy(ep.id, pub ? 'public' : 'private');
          toast(pub ? '공개로 전환했습니다.' : '비공개로 전환했습니다.', 'ok');
        }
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
        {ep.youtube !== null && <span className="badge gray">{PRIVACY_LABELS[ep.youtube.privacy]}</span>}
      </div>
      <p className="hint">{ep.goal}</p>
      <div className="lec-meta">
        <span>목표 {seconds(ep.targetSec)}</span>
        {ep.narrationChars > 0 && <span>내레이션 {ep.narrationChars.toLocaleString('ko-KR')}자</span>}
        {ep.videoSec !== null && <span>영상 {seconds(Math.round(ep.videoSec))}</span>}
        {ep.covers.length > 0 && <span>다루는 내용: {ep.covers.join(', ')}</span>}
      </div>
      {ep.error !== null && ep.status === 'FAILED' && <div className="callout err">{ep.error}</div>}
      {ep.youtube?.thumbnailError != null && <div className="callout warn">썸네일을 적용하지 못했습니다: {ep.youtube.thumbnailError}</div>}
      {ep.youtube !== null && (
        <div className="lec-yt-line">
          <a href={ep.youtube.url} target="_blank" rel="noreferrer">
            {ep.youtube.url}
          </a>
          <span className="hint">{statsLine(stats)}</span>
        </div>
      )}
      <div className="row lec-actions">
        {actions.map((a, i) => (
          <button key={a} className={`btn sm${i === 0 ? ' primary' : ''}`} onClick={() => void run(a)}>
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
      {open && <EpisodeDetail ep={ep} />}
    </article>
  );
}

/** 펼친 편: 영상 미리 보기, 내레이션, 올린 영상의 제목, 설명, 썸네일 고치기. */
function EpisodeDetail({ ep }: { readonly ep: EpisodeView }) {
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
      {ep.youtube !== null && <YouTubeEdit ep={ep} />}
      {narration.length > 0 && (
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

function YouTubeEdit({ ep }: { readonly ep: EpisodeView }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // 유튜브의 지금 제목, 설명을 읽기 전에는 고치기를 막는다(빈 설명으로 덮지 않게)
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    api
      .youtubeText(ep.id)
      .then((t) => {
        if (live) {
          setTitle(t.title);
          setDescription(t.description);
          setBusy(false);
        }
      })
      .catch(toastError);
    return () => {
      live = false;
    };
  }, [ep.id]);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.setYouTubeText(ep.id, title, description);
      setTitle(saved.title);
      toast('유튜브의 제목과 설명을 수정했습니다.', 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file === undefined) {
      return;
    }
    try {
      const res = await api.setThumbnail(ep.id, file);
      if (res.error === null) {
        toast('썸네일을 변경했습니다.', 'ok');
      } else {
        toast(`썸네일을 적용하지 못했습니다: ${res.error}`, 'err');
      }
    } catch (err) {
      toastError(err);
    }
  };
  return (
    <div className="lec-edit">
      <label className="fld">
        <span>유튜브 제목</span>
        <input className="in" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="fld">
        <span>유튜브 설명(「0:00 제목」 줄을 지우면 챕터도 사라집니다)</span>
        <textarea className="in" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm primary" disabled={busy || title.trim() === ''} onClick={() => void save()}>
          저장
        </button>
        <label className="btn sm">
          썸네일 변경(JPEG, PNG, 2MB 이하)
          <input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => void pick(e)} />
        </label>
      </div>
    </div>
  );
}
