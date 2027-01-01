import { type ChangeEvent, useEffect, useState } from 'react';

import { api, type VideoRef } from '../../lib/api.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 업로드한 영상에 하는 일. 「업로드」와 「채널」 화면이 함께 쓴다. */

/** 확인을 받고 공개 범위를 바꾼다. */
export async function askPrivacy(video: VideoRef, to: 'public' | 'private'): Promise<void> {
  const pub = to === 'public';
  const ok = await confirmAsk(
    pub ? '공개로 전환할까요?' : '비공개로 전환할까요?',
    pub ? '누구나 유튜브에서 이 영상을 볼 수 있습니다.' : '링크를 아는 사람도 더 이상 볼 수 없습니다.',
    pub ? '공개' : '비공개',
    pub ? 'plain' : 'danger',
  );
  if (ok) {
    await api.setPrivacy(video, to);
    toast(pub ? '공개로 전환했습니다.' : '비공개로 전환했습니다.', 'ok');
  }
}

/** 확인을 받고 유튜브에서 삭제한다. 삭제했으면(비공개로만 바꾼 것도) true. `gone` 이면 유튜브에 이미 없는 영상이다. */
export async function askRemove(video: VideoRef, gone: boolean): Promise<boolean> {
  // 이 플랫폼에서 올린 영상은 번호로 가리킨다
  const own = typeof video === 'number';
  const ok = gone
    ? await confirmAsk('업로드 기록을 삭제할까요?', '유튜브에서 이미 삭제된 영상입니다. 만든 영상 파일은 프로젝트에 남습니다.')
    : await confirmAsk(
        '유튜브에서 영상을 삭제할까요?',
        `조회수와 댓글도 함께 삭제되며 되돌릴 수 없습니다.${own ? ' 만든 영상 파일은 프로젝트에 남습니다.' : ' 원본 파일이 있는지 먼저 확인하세요.'}`,
      );
  if (!ok) {
    return false;
  }
  const { outcome, reason } = await api.removeVideo(video);
  if (outcome === 'HIDDEN') {
    toast(`유튜브가 삭제를 거절해 비공개로 바꿨습니다. 나중에 다시 삭제하세요. 이유: ${reason}`, 'err');
  } else {
    toast(outcome === 'GONE' ? '유튜브에 없는 영상이라 기록만 삭제했습니다.' : '유튜브에서 삭제했습니다.', 'ok');
  }
  return true;
}

/** 제목, 설명, 썸네일 수정. */
export function YouTubeEdit({ video, onSaved }: { readonly video: VideoRef; readonly onSaved?: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // 유튜브의 지금 제목, 설명을 읽기 전에는 고치기를 막는다(빈 설명으로 덮지 않게)
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    api
      .youtubeText(video)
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
  }, [video]);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.setYouTubeText(video, title, description);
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
      const res = await api.setThumbnail(video, file);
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
