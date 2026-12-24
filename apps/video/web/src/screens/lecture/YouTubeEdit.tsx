import { type ChangeEvent, useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 업로드한 영상에 하는 일. 「업로드」와 「채널」 화면이 함께 쓴다. */

/** 확인을 받고 공개 범위를 바꾼다. */
export async function askPrivacy(episodeId: number, to: 'public' | 'private'): Promise<void> {
  const pub = to === 'public';
  const ok = await confirmAsk(
    pub ? '공개로 전환할까요?' : '비공개로 전환할까요?',
    pub ? '누구나 유튜브에서 이 영상을 볼 수 있습니다.' : '링크를 아는 사람도 더 이상 볼 수 없습니다.',
    pub ? '공개' : '비공개',
    pub ? 'plain' : 'danger',
  );
  if (ok) {
    await api.setPrivacy(episodeId, to);
    toast(pub ? '공개로 전환했습니다.' : '비공개로 전환했습니다.', 'ok');
  }
}

/** 제목, 설명, 썸네일 수정. */
export function YouTubeEdit({ episodeId, onSaved }: { readonly episodeId: number; readonly onSaved?: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // 유튜브의 지금 제목, 설명을 읽기 전에는 고치기를 막는다(빈 설명으로 덮지 않게)
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    api
      .youtubeText(episodeId)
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
  }, [episodeId]);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.setYouTubeText(episodeId, title, description);
      setTitle(saved.title);
      toast('유튜브의 제목과 설명을 수정했습니다.', 'ok');
      onSaved?.();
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
      const res = await api.setThumbnail(episodeId, file);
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
