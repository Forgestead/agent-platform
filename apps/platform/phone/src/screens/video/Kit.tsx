import { useEffect, useState } from 'react';

import { type Episode, type VideoKit } from '../../lib/video.ts';
import { Block, Options } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act } from '../../ui/parts.tsx';

/** 업로드하기 전에 썸네일과 제목을 고른다. 문구, 장면, 설명 수정은 PC 에서 한다. */
export function Kit({ e, kit, reload }: { readonly e: Episode; readonly kit: VideoKit; readonly reload: () => Promise<void> }) {
  const [thumbnail, setThumbnail] = useState(kit.thumbnail);
  const [title, setTitle] = useState(kit.title);
  const hub = useHub();
  // 다시 만들었거나 PC 에서 고쳤으면 그것을 따른다
  useEffect(() => {
    setThumbnail(kit.thumbnail);
    setTitle(kit.title);
  }, [kit.thumbnail, kit.title]);
  const url = (thumbnail === null ? undefined : kit.thumbnails[thumbnail]?.url) ?? kit.ownImageUrl;
  const changed = thumbnail !== kit.thumbnail || title !== kit.title;
  return (
    <Block title="공개 준비">
      {url !== null && <Thumbnail key={url} path={url} />}
      {kit.thumbnails.length > 0 && (
        <Options
          options={kit.thumbnails.map((t) => ({ label: t.text.replaceAll('**', '').replaceAll('\n', ' '), effect: t.why }))}
          picked={thumbnail}
          pick={setThumbnail}
        />
      )}
      <p className="muted">제목</p>
      <Options options={kit.titles.map((t) => ({ label: t.title, effect: t.why }))} picked={title} pick={setTitle} />
      {changed && (
        <Act
          kind="main"
          run={async () => {
            await hub.act('video', 'PUT', `/api/episodes/${e.id}/kit`, { thumbnail, title });
            await reload();
            return '선택을 저장했습니다.';
          }}
        >
          이대로 선택
        </Act>
      )}
    </Block>
  );
}

function Thumbnail({ path }: { readonly path: string }) {
  const url = useBlobUrl(path);
  return url === null ? null : <img src={url} alt="선택한 썸네일" style={{ width: '100%', aspectRatio: '16 / 9', borderRadius: 12 }} />;
}

/** 영상 플랫폼의 파일. 서명한 요청으로 읽어야 해서 주소를 바로 줄 수 없다(`Photos.tsx` 의 `SentPhoto` 와 같다). 읽기 전이면 null. */
export function useBlobUrl(path: string): string | null {
  const hub = useHub();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    hub.getBlob('video', path).then(
      (blob) => {
        if (live) {
          made = URL.createObjectURL(blob);
          setUrl(made);
        }
      },
      () => {},
    );
    return () => {
      live = false;
      if (made !== null) {
        URL.revokeObjectURL(made);
      }
    };
  }, [hub, path]);
  return url;
}
