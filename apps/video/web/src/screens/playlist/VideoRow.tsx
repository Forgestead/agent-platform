import type { EpisodeView, LectureSettings } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { clock } from '../../lib/kit.ts';
import { onLink } from '../../lib/router.ts';
import { imageOf, titleOf, videoRow } from '../../lib/videos.ts';
import { toastError } from '../../ui/toast.tsx';

/** 영상의 그림. 아직 없으면 빈 칸이다. */
export function Thumb({ url, sec = null }: { readonly url: string | null; readonly sec?: number | null }) {
  return (
    <span className={`tb${url === null ? ' no' : ''}`}>
      {url !== null && <img src={appUrl(url)} alt="" loading="lazy" />}
      {sec !== null && <u>{clock(Math.round(sec))}</u>}
    </span>
  );
}

/** 재생목록의 한 줄: 차례, 그림, 제목과 지금 상태, 다음에 누를 단추. */
export function VideoRow({ ep, no, settings }: { readonly ep: EpisodeView; readonly no: number; readonly settings: LectureSettings }) {
  const [busy, setBusy] = useState(false);
  const row = videoRow(ep, settings);
  const { kind, label, primary } = row.action;
  const cls = `btn sm${primary ? ' primary' : ''}`;
  const href = appUrl(screenPath(row.route));
  const title = titleOf(ep);
  const write = async () => {
    setBusy(true);
    try {
      await api.writeEpisode(ep.id);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="vr">
      <span className="n">{no}</span>
      <a href={href} onClick={onLink} tabIndex={-1} aria-hidden>
        <Thumb url={imageOf(ep)} sec={ep.videoSec} />
      </a>
      <div className="vt">
        <a href={href} onClick={onLink}>
          <b>{title}</b>
        </a>
        <p className="hint" title={row.note}>
          {row.note}
        </p>
      </div>
      <span className={`badge ${row.badge[0]}`}>{row.badge[1]}</span>
      {kind === 'write' ? (
        <button className={cls} disabled={busy} aria-label={`「${title}」 ${label}`} onClick={() => void write()}>
          {label}
        </button>
      ) : kind === 'watch' && ep.youtube !== null ? (
        <a className={cls} href={ep.youtube.url} target="_blank" rel="noreferrer" aria-label={`「${title}」 ${label}`}>
          {label}
        </a>
      ) : (
        <a className={cls} href={href} onClick={onLink} aria-label={`「${title}」 ${label}`}>
          {label}
        </a>
      )}
    </li>
  );
}
