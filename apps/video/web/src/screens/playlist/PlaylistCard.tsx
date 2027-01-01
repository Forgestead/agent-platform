import type { PlaylistView } from '@api/playlist.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { type Counts, countText } from '../../lib/videos.ts';
import { toast, toastError } from '../../ui/toast.tsx';
import { Thumb } from './VideoRow.tsx';

/** 공개한 만큼 초록, 완성한 만큼 강조색으로 채운 막대. 같은 내용을 늘 글로도 적는다. */
export function ProgressBar({ total, made, published }: Pick<Counts, 'total' | 'made' | 'published'>) {
  const width = (n: number) => `${total === 0 ? 0 : (n / total) * 100}%`;
  return (
    <div className="plbar" aria-hidden>
      <i className="pub" style={{ width: width(published) }} />
      <i style={{ width: width(Math.max(0, made - published)) }} />
    </div>
  );
}

/** 재생목록의 머리: 대표 그림, 이름, 진행, 이름 추천, 유튜브에서 보기. */
export function PlaylistCard(props: {
  readonly projectId: number;
  readonly playlist: PlaylistView;
  readonly counts: Counts;
  readonly cover: string | null;
}) {
  const { projectId, playlist, counts, cover } = props;
  const [busy, setBusy] = useState(false);
  const act = async (run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const pick = (name: string) =>
    act(async () => {
      const { playlistError } = await api.namePlaylist(projectId, name);
      toast(
        playlistError === null ? '재생목록 이름을 바꿨습니다.' : `이름을 바꿨지만 유튜브에는 적용하지 못했습니다: ${playlistError}`,
        playlistError === null ? 'ok' : 'err',
      );
    });
  return (
    <section className="card">
      <div className="pl">
        <div className="stack">
          <Thumb url={cover} />
        </div>
        <div className="pltx">
          <h1>{playlist.name}</h1>
          <p className="hint">유튜브 재생목록 · {counts.total === 0 ? '영상 없음' : countText(counts)}</p>
          <ProgressBar {...counts} />
        </div>
        <button
          className="btn sm"
          disabled={busy || playlist.suggesting || counts.total === 0}
          title={counts.total === 0 ? '영상을 추가하면 추천받을 수 있습니다' : undefined}
          onClick={() => void act(async () => void (await api.suggestNames(projectId)))}
        >
          {playlist.suggesting ? '추천하는 중' : playlist.ideas.length > 0 ? '이름 다시 추천받기' : '재생목록 이름 추천받기'}
        </button>
        {playlist.url !== null && (
          <a className="btn sm" href={playlist.url} target="_blank" rel="noreferrer">
            유튜브에서 보기
          </a>
        )}
      </div>
      {playlist.ideas.length > 0 && (
        <ul className="plideas" aria-label="추천한 이름">
          {playlist.ideas.map((x) => (
            <li key={x.name}>
              <div className="vt">
                <b>{x.name}</b>
                <span className="hint">{x.why}</span>
              </div>
              <button className="btn sm" disabled={busy} aria-label={`「${x.name}」 선택`} onClick={() => void pick(x.name)}>
                선택
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
