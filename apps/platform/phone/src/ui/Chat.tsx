import { type ReactNode, useEffect, useRef, useState } from 'react';

import { clock, type Tone } from '../lib/format.ts';
import { errorText } from '../lib/hub.ts';
import type { PhotoPlace } from '../lib/photos.ts';
import { Md } from './Md.tsx';
import { Badge } from './parts.tsx';
import { PhotoButton, PhotoTray, SentPhotos, usePhotos } from './Photos.tsx';
import { toast } from './toast.tsx';

/** 대화 한 차례: 내가 보낸 글과 답 */
export function Turn({
  mine,
  photos = [],
  answer,
  error,
  at,
  status,
  children,
}: {
  readonly mine: string;
  /** 함께 보낸 사진(개발 플랫폼의 API 경로) */
  readonly photos?: readonly string[];
  readonly answer: string | null;
  readonly error: string | null;
  readonly at?: string | number | null;
  readonly status?: { readonly label: string; readonly tone: Tone } | null;
  /** 답이 나오기 전의 진행 */
  readonly children?: ReactNode;
}) {
  return (
    <div className="turn">
      <SentPhotos paths={photos} />
      <div className="bubble mine">
        <p>{mine}</p>
        <time>{clock(at)}</time>
      </div>
      {children}
      {(answer !== null || error !== null || status != null) && (
        <div className="bubble theirs">
          {answer !== null && <Md text={answer} />}
          {error !== null && <p className="error">{error}</p>}
          {status != null && <Badge tone={status.tone}>{status.label}</Badge>}
        </div>
      )}
    </div>
  );
}

/**
 * 글 보내기 칸. 보내지 못하면 쓴 글과 사진을 그대로 둔다. `blocked` 는 지금 보낼 수 없는 이유다(쓰기는 된다).
 * `photosTo` 를 주면 사진을 붙일 수 있고, 올려 둔 사진의 이름(쉼표 구분)이 `send` 의 둘째 인자로 온다.
 */
export function Composer({
  placeholder,
  send,
  blocked = null,
  photosTo = null,
  children,
}: {
  readonly placeholder: string;
  readonly send: (text: string, photos: string | null) => Promise<string | void>;
  readonly blocked?: string | null;
  readonly photosTo?: PhotoPlace | null;
  readonly children?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const photos = usePhotos(photosTo);
  useEffect(() => {
    const el = box.current;
    if (el !== null) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }
  }, [text]);
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      const done = await send(text.trim(), photos.names);
      setText('');
      photos.clear();
      toEnd();
      if (typeof done === 'string') {
        toast(done);
      }
    } catch (e) {
      toast(errorText(e), 'fail');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {blocked !== null && <p className="blocked">{blocked}</p>}
      {children}
      <PhotoTray photos={photos} />
      <div className="composer-row">
        {photosTo !== null && <PhotoButton photos={photos} />}
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (photosTo !== null && images.length > 0) {
              e.preventDefault();
              void photos.add(images);
            }
          }}
        />
        <button className="send" disabled={busy || blocked !== null || photos.pending || text.trim() === ''} aria-label="보내기">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}

/** 보낸 글이 보이게 끝으로 내린다(화면이 바뀐 뒤에) */
function toEnd(): void {
  requestAnimationFrame(() => {
    const main = document.querySelector('main');
    main?.scrollTo({ top: main.scrollHeight });
  });
}

/** 대화 화면은 처음 열 때와 새 글이 올 때 끝으로 내린다. 위를 읽고 있으면 그대로 둔다. `openAtEnd` 가 false 면 처음에는 위에서 연다. */
export function useStickToEnd(mark: string | null, openAtEnd = true): void {
  const first = useRef(true);
  useEffect(() => {
    const main = document.querySelector('main');
    if (main === null || mark === null) {
      return;
    }
    const near = main.scrollHeight - main.scrollTop - main.clientHeight < 260;
    if (first.current ? openAtEnd : near) {
      main.scrollTop = main.scrollHeight;
    }
    first.current = false;
  }, [mark]);
}
