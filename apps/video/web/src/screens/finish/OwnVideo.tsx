import { OWN_VIDEO_EXTENSIONS } from '@api/limits.ts';
import { useRef } from 'react';

import type { OwnTarget } from '../../lib/api.ts';
import { cancelOwnUpload, uploadOwnVideo, useOwnUpload } from '../../lib/own-video.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 「완성 파일 업로드」 단추와 진행. 직접 촬영한 영상이나, 만든 영상을 편집기로 다듬은 파일을 넣는다. */
export function OwnVideoButton(props: {
  readonly projectId: number;
  readonly episodeId: OwnTarget;
  /** 이미 영상이 있으면 바꿀지 묻는다. */
  readonly hasVideo: boolean;
  readonly primary?: boolean;
}) {
  const { projectId, episodeId, hasVideo, primary = false } = props;
  const input = useRef<HTMLInputElement>(null);
  const uploading = useOwnUpload();
  const mine = uploading !== null && uploading.projectId === projectId && uploading.episodeId === episodeId;
  const pick = async (file: File) => {
    if (hasVideo && !(await confirmAsk('영상을 바꿀까요?', `현재 영상 대신 「${file.name}」을 사용합니다.`, '바꾸기', 'plain'))) {
      return;
    }
    try {
      if (await uploadOwnVideo(projectId, episodeId, file)) {
        toast('완성 파일을 업로드했습니다.', 'ok');
      }
    } catch (e) {
      toastError(e);
    }
  };
  if (mine) {
    const percent = Math.floor(uploading.ratio * 100);
    return (
      <span className="row own-up">
        <progress value={uploading.ratio} max={1} aria-label={`${uploading.name} 업로드`} />
        <span className="hint">{uploading.ratio >= 1 ? '영상 확인 중' : `업로드 ${percent}%`}</span>
        <button type="button" className="btn sm" onClick={cancelOwnUpload} disabled={uploading.ratio >= 1}>
          취소
        </button>
      </span>
    );
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={OWN_VIDEO_EXTENSIONS.join(',')}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // 같은 파일을 다시 골라도 바뀐 것으로 받게 비운다
          e.target.value = '';
          if (file !== undefined) {
            void pick(file);
          }
        }}
      />
      <button
        type="button"
        className={`btn sm${primary ? ' primary' : ''}`}
        disabled={uploading !== null}
        title={uploading === null ? 'MP4, MOV, WEBM' : '다른 영상 파일을 업로드하는 중입니다'}
        onClick={() => input.current?.click()}
      >
        {hasVideo ? '다른 파일로 바꾸기' : '완성 파일 업로드'}
      </button>
    </>
  );
}
