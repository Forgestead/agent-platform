import type { EpisodeView } from '@api/lecture.ts';
import { EXPERIENCE_MAX } from '@api/story.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast, toastError } from '../../ui/toast.tsx';

/** 편에 녹일 자기 경험(선택). 비워 두면 경험담 없이 만든다. */
export function Experience({ ep }: { readonly ep: EpisodeView }) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = ep.status === 'WRITING';
  if (text === null) {
    return (
      <div className="lec-exp">
        {ep.experience !== null && <span className="hint">내 경험: {ep.experience}</span>}
        <button
          type="button"
          className="link-btn"
          disabled={writing}
          title={writing ? '대본을 쓰는 중입니다. 끝난 뒤 수정하세요' : undefined}
          aria-label={`${ep.number}편 내 경험 ${ep.experience === null ? '추가' : '수정'}`}
          onClick={() => setText(ep.experience ?? '')}
        >
          {ep.experience === null ? '내 경험 추가(선택)' : '수정'}
        </button>
      </div>
    );
  }
  const save = async () => {
    setBusy(true);
    try {
      await api.setExperience(ep.id, text);
      toast(text.trim() === '' ? '경험을 삭제했습니다.' : '경험을 저장했습니다.', 'ok');
      setText(null);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lec-exp-edit">
      <textarea
        className="in"
        rows={2}
        autoFocus
        maxLength={EXPERIENCE_MAX}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        placeholder="예: 운영 서버의 메모리가 가득 차서 새벽에 재시작한 적이 있다"
        aria-label={`${ep.number}편에 넣을 내 경험`}
      />
      <div className="row">
        <span className="hint" style={{ flex: 1 }}>
          직접 겪은 일이나 잰 수치를 한두 줄 적으면 대본에 한 번 녹입니다. 비워 두어도 됩니다.
          {ep.visual !== null && ' 이미 만든 대본에는 「대본 다시 생성」을 눌러야 반영됩니다.'}
        </span>
        <button type="button" className="btn sm" disabled={busy} onClick={() => setText(null)}>
          취소
        </button>
        <button type="button" className="btn sm primary" disabled={busy} onClick={() => void save()}>
          저장
        </button>
      </div>
    </div>
  );
}
