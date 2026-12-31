import type { EpisodeView } from '@api/lecture.ts';
import { SHORT_SAY_MAX, SHORT_SEC, type ShortVideoView } from '@api/short.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { clock, shortBadge } from '../../lib/kit.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { TitleCard } from './Texts.tsx';

export interface ShortParts {
  readonly ep: EpisodeView;
  readonly locked: boolean;
  readonly connected: boolean;
  readonly act: (run: () => Promise<unknown>) => Promise<boolean>;
}

/** 공개 준비 옆의 쇼츠 칸: 상태와 다음 할 일. 만들 수 없는 영상이면 보이지 않는다. */
export function ShortCard({ ep, locked, connected, act, open }: ShortParts & { readonly open: () => void }) {
  const { short, youtube } = ep;
  if (short === null && !ep.canShort) {
    return null;
  }
  const badge = shortBadge(ep);
  const making = short?.state === 'MAKING';
  const video = short?.video ?? null;
  const make = () => void act(() => api.makeShort(ep.id));
  return (
    <section className="card">
      <div className="pub-hd">
        <h2>쇼츠</h2>
        {badge !== null && <span className={`badge ${badge[0]}`}>{badge[1]}</span>}
      </div>
      {short?.error != null && <div className="callout err">{short.error}</div>}
      {youtube?.shortError != null && <div className="callout warn">{youtube.shortError}</div>}
      <p className="hint">
        {making
          ? '본편을 짧게 요약한 세로 영상을 만들고 있습니다. 그동안 썸네일과 제목을 선택할 수 있습니다.'
          : video === null
            ? '본편의 3D 장면으로 1분 안쪽의 세로 영상을 만듭니다.'
            : '본편을 짧게 요약한 세로 영상입니다. 본편과 함께 업로드합니다.'}
      </p>
      <div className="row" style={{ gap: 8 }}>
        {video !== null && (
          <button className="btn sm" onClick={open}>
            쇼츠 보기
          </button>
        )}
        {video === null && !making && (
          <button className="btn sm" disabled={locked} onClick={make}>
            {short === null ? '쇼츠 만들기' : '다시 만들기'}
          </button>
        )}
        {video !== null && !making && ep.status === 'UPLOADED' && youtube !== null && youtube.shortUrl === null && (
          <button
            className="btn sm primary"
            disabled={locked || !connected}
            onClick={() =>
              void act(async () => {
                const open = youtube.privacy !== 'private';
                if (
                  !open ||
                  (await confirmAsk('쇼츠를 업로드할까요?', '본편을 공개했으므로 쇼츠도 같은 공개 범위로 올라갑니다.', '업로드', 'plain'))
                ) {
                  await api.patchShort(ep.id, { use: true });
                  await api.uploadShort(ep.id);
                }
              })
            }
          >
            쇼츠 업로드
          </button>
        )}
      </div>
    </section>
  );
}

/** 쇼츠를 보고 제목을 고르고 대본을 고치는 화면. */
export function ShortScreen({ ep, video, locked, act, back }: ShortParts & { readonly video: ShortVideoView; readonly back: () => void }) {
  const [says, setSays] = useState<readonly string[] | null>(null);
  const making = ep.short?.state === 'MAKING';
  // 업로드한 뒤에 고친 것은 유튜브에 가지 않는다
  const done = ep.youtube?.shortUrl != null;
  const blocked = locked || making;
  return (
    <div className="pub">
      <div>
        {making && <div className="callout info">쇼츠를 다시 만드는 중입니다. 끝나면 이 화면이 바뀝니다.</div>}
        {!making && ep.short?.error != null && <div className="callout err">{ep.short.error}</div>}
        {!making && (video.issues ?? []).length > 0 && (
          <div className="callout warn">
            AI 검증에서 찾았지만 고치지 못한 문제입니다. 영상을 보고 사용할지 정하세요.
            <ul>
              {video.issues!.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        <section className="card">
          <div className="pub-hd">
            <h2>{ep.source === 'SCRIPT' ? '쇼츠' : `${ep.number}편 쇼츠`}</h2>
            <span className="badge">{Math.round(video.seconds)}초</span>
            <span className="hint">세로 9:16</span>
            <span className="sp" />
            {says === null && (
              <>
                <button className="btn sm" disabled={blocked} onClick={() => setSays(video.beats.map((b) => b.say))}>
                  대본 수정
                </button>
                <button className="btn sm" disabled={blocked} onClick={() => void act(() => api.makeShort(ep.id))}>
                  다시 만들기
                </button>
              </>
            )}
          </div>
          <div className="pub-short">
            <video
              key={video.videoUrl}
              src={appUrl(video.videoUrl)}
              poster={appUrl(video.posterUrl)}
              controls
              playsInline
              preload="metadata"
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  await api.rewordShort(ep.id, says!);
                  setSays(null);
                });
              }}
            >
              <ol>
                {video.beats.map((b, i) => (
                  <li key={i}>
                    <span className="hint">{clock(b.at)}</span>
                    {b.stillUrl === null ? <i /> : <img src={appUrl(b.stillUrl)} alt="" loading="lazy" />}
                    {says === null ? (
                      <div>
                        <b>{b.say}</b>
                        <span className="hint">{b.note}</span>
                      </div>
                    ) : (
                      <textarea
                        className="in"
                        aria-label={`${clock(b.at)} 대본`}
                        rows={2}
                        maxLength={SHORT_SAY_MAX}
                        value={says[i]}
                        onChange={(e) => setSays(says.map((s, k) => (k === i ? e.target.value : s)))}
                      />
                    )}
                  </li>
                ))}
              </ol>
              {says !== null && (
                <>
                  <p className="hint">장면은 그대로 두고 목소리와 영상을 다시 만듭니다. 전체 {SHORT_SEC.max}초까지입니다.</p>
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn sm primary" disabled={blocked || says.some((s) => s.trim() === '')}>
                      저장하고 다시 만들기
                    </button>
                    <button type="button" className="btn sm" onClick={() => setSays(null)}>
                      취소
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </section>
      </div>
      <aside>
        <TitleCard
          head="쇼츠 제목"
          name={`short-${ep.id}`}
          titles={video.titles}
          picked={video.title}
          locked={blocked || done}
          save={(title, titles) => act(() => api.patchShort(ep.id, { title, ...(titles === undefined ? {} : { titles }) }))}
        />
        <section className="card">
          <div className="pub-hd">
            <h2>본편 연결</h2>
          </div>
          <p className="hint">
            설명에 본편 제목과 주소를 자동으로 넣습니다. 쇼츠 화면의 「관련 동영상」은 업로드한 뒤 YouTube 스튜디오에서 한 번 선택해야
            합니다.{' '}
            <a href="https://support.google.com/youtube/answer/14075157?hl=ko" target="_blank" rel="noreferrer">
              방법 보기
            </a>
          </p>
        </section>
        <section className="card pub-go">
          {done ? (
            <a className="btn" href={ep.youtube!.shortUrl!} target="_blank" rel="noreferrer">
              유튜브에서 보기
            </a>
          ) : (
            <button
              className="btn primary"
              disabled={blocked}
              onClick={() =>
                void act(async () => {
                  await api.patchShort(ep.id, { use: true });
                  back();
                })
              }
            >
              이 쇼츠 사용
            </button>
          )}
          <button className="btn" onClick={back}>
            공개 준비로 돌아가기
          </button>
        </section>
      </aside>
    </div>
  );
}
