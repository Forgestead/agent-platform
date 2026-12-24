import { useEffect, useRef, useState } from 'react';

import { errorText } from '../lib/hub.ts';
import { PHOTO_MAX, type PhotoPlace, preparePhoto, uploadPhoto } from '../lib/photos.ts';
import { useHub } from './hub-context.tsx';
import { Icon } from './icons.tsx';
import { toast } from './toast.tsx';

interface Photo {
  readonly key: number;
  /** 미리보기(브라우저 안의 주소) */
  readonly url: string;
  /** 플랫폼이 정한 이름. 업로드 중이면 null */
  readonly name: string | null;
}

export interface Photos {
  readonly list: readonly Photo[];
  readonly pending: boolean;
  /** 메시지와 함께 보낼 이름(쉼표 구분). 없으면 null */
  readonly names: string | null;
  readonly add: (files: readonly File[]) => Promise<void>;
  readonly remove: (key: number) => void;
  readonly clear: () => void;
}

let seq = 0;

/** 보낼 사진. 고르는 대로 올려 두고 메시지에는 이름만 싣는다. */
export function usePhotos(place: PhotoPlace | null): Photos {
  const hub = useHub();
  const [list, setList] = useState<readonly Photo[]>([]);
  // 올리는 동안에는 그리기 전의 지금 목록을 봐야 한다
  const now = useRef<readonly Photo[]>([]);
  const put = (next: readonly Photo[]): void => {
    now.current = next;
    setList(next);
  };
  const remove = (key: number): void => {
    now.current.filter((p) => p.key === key).forEach((p) => URL.revokeObjectURL(p.url));
    put(now.current.filter((p) => p.key !== key));
  };
  const clear = (): void => {
    now.current.forEach((p) => URL.revokeObjectURL(p.url));
    put([]);
  };
  useEffect(() => () => now.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = async (files: readonly File[]): Promise<void> => {
    if (place === null || files.length === 0) {
      return;
    }
    const room = PHOTO_MAX - now.current.length;
    if (files.length > room) {
      toast(`사진은 한 번에 ${PHOTO_MAX}장까지 보낼 수 있습니다.`, 'fail');
    }
    const added = files.slice(0, Math.max(0, room)).map((file) => ({ key: ++seq, url: URL.createObjectURL(file), file }));
    put([...now.current, ...added.map(({ key, url }) => ({ key, url, name: null }))]);
    // 한 장씩: 본인 확인이 필요하면 첫 장에서 한 번만 묻고, 큰 사진 여러 장을 한꺼번에 펼치지 않는다
    for (const { key, file } of added) {
      if (!now.current.some((p) => p.key === key)) {
        continue; // 기다리는 동안 뺐다
      }
      try {
        const name = await uploadPhoto(hub, place, await preparePhoto(file));
        put(now.current.map((p) => (p.key === key ? { ...p, name } : p)));
      } catch (e) {
        toast(errorText(e), 'fail');
        remove(key);
      }
    }
  };

  const names = list.flatMap((p) => (p.name === null ? [] : [p.name]));
  return { list, pending: names.length < list.length, names: names.length === 0 ? null : names.join(','), add, remove, clear };
}

/** 보내기 전의 사진들 */
export function PhotoTray({ photos }: { readonly photos: Photos }) {
  if (photos.list.length === 0) {
    return null;
  }
  return (
    <div className="photos">
      {photos.list.map((p, i) => (
        <span key={p.key} className={p.name === null ? 'photo busy' : 'photo'}>
          <img src={p.url} alt={`첨부할 사진 ${i + 1}`} />
          <button type="button" aria-label={`사진 ${i + 1} 삭제`} onClick={() => photos.remove(p.key)}>
            <Icon name="close" />
          </button>
        </span>
      ))}
    </div>
  );
}

/** 사진 고르기 단추. iOS 는 여기서 촬영, 보관함, 파일을 고르게 한다. */
export function PhotoButton({ photos }: { readonly photos: Photos }) {
  return (
    <label className="attach">
      <Icon name="photo" />
      <input
        type="file"
        accept="image/*"
        multiple
        aria-label="사진 첨부"
        onChange={(e) => {
          void photos.add([...(e.target.files ?? [])]);
          e.target.value = ''; // 같은 사진을 다시 고를 수 있게
        }}
      />
    </label>
  );
}

/** 보낸 메시지의 사진들. 누르면 화면 가득 본다. `paths` 는 개발 플랫폼의 API 경로다. */
export function SentPhotos({ paths }: { readonly paths: readonly string[] }) {
  return paths.length === 0 ? null : (
    <div className="photos sent">
      {paths.map((path) => (
        <SentPhoto key={path} path={path} />
      ))}
    </div>
  );
}

/** 서명한 요청으로 읽어야 해서 `<img>` 에 주소를 바로 줄 수 없다. 받은 것을 브라우저 안의 주소로 바꿔 보인다. */
function SentPhoto({ path }: { readonly path: string }) {
  const hub = useHub();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const big = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    hub.getBlob('dev', path).then(
      (blob) => {
        if (live) {
          made = URL.createObjectURL(blob);
          setUrl(made);
        }
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (made !== null) {
        URL.revokeObjectURL(made);
      }
    };
  }, [hub, path]);
  if (failed) {
    return <span className="photo none">사진을 불러오지 못했습니다</span>;
  }
  if (url === null) {
    return <span className="photo busy" />;
  }
  return (
    <>
      <button type="button" className="photo" aria-label="사진 크게 보기" onClick={() => big.current?.showModal()}>
        <img src={url} alt="첨부한 사진" />
      </button>
      <dialog ref={big} className="photo-view" aria-label="첨부한 사진" onClick={() => big.current?.close()}>
        <img src={url} alt="첨부한 사진" />
        <button type="button" aria-label="닫기">
          <Icon name="close" />
        </button>
      </dialog>
    </>
  );
}
