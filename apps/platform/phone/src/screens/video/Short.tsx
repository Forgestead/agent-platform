import { useState } from 'react';

import { type Episode, type VideoShort } from '../../lib/video.ts';
import { Block, Options } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act } from '../../ui/parts.tsx';
import { SwitchSetting } from '../../ui/settings.tsx';
import { useBlobUrl } from './Kit.tsx';

/** 쇼츠를 보고 제목과 함께 업로드할지를 정한다. 대본 수정과 다시 만들기는 PC 에서 한다. */
export function Short({ e, short, reload }: { readonly e: Episode; readonly short: VideoShort; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [playing, setPlaying] = useState<string | null>(null);
  const { video } = short;
  const save = async (patch: { readonly use?: boolean; readonly title?: number }) => {
    await hub.act('video', 'PUT', `/api/episodes/${e.id}/short`, patch);
    await reload();
  };
  return (
    <Block title={video === null ? '쇼츠' : `쇼츠 ${Math.round(video.seconds)}초`}>
      {short.state === 'MAKING' && <p className="muted">쇼츠를 만드는 중입니다.</p>}
      {short.error !== null && <p className="muted">쇼츠를 만들지 못했습니다: {short.error}</p>}
      {video !== null && (
        <>
          {short.state !== 'MAKING' &&
            (video.issues ?? []).map((t) => (
              <p key={t} className="muted">
                확인 필요: {t}
              </p>
            ))}
          {playing === video.videoUrl ? (
            <Player path={playing} />
          ) : (
            <Act
              run={() => {
                setPlaying(video.videoUrl);
                return Promise.resolve();
              }}
            >
              쇼츠 보기
            </Act>
          )}
          {short.state !== 'MAKING' && (
            <>
              <Options
                options={video.titles.map((t) => ({ label: t.title, effect: t.why }))}
                picked={video.title}
                pick={(title) => void save({ title }).catch(() => reload())}
              />
              <SwitchSetting
                name="함께 업로드"
                what={short.use ? '본편과 함께 비공개로 업로드합니다.' : '본편만 업로드합니다.'}
                on={short.use}
                change={(use) => save({ use })}
              />
            </>
          )}
        </>
      )}
    </Block>
  );
}

function Player({ path }: { readonly path: string }) {
  const url = useBlobUrl(path);
  return url === null ? (
    <p className="muted">영상을 불러오는 중입니다.</p>
  ) : (
    <video src={url} controls autoPlay playsInline style={{ width: '100%', maxHeight: '70vh', borderRadius: 12, background: '#000' }} />
  );
}
