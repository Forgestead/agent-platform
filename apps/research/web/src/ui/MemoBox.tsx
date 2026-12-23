import { MEMO_MAX } from '@api/research.ts';
import { useState } from 'react';

import { errorText } from '../lib/api.ts';
import { toast } from './toast.tsx';

/**
 * 내 메모 칸(참고 문헌, 실험): 사람이 적는 자유 글. 저장하면 서버에 남고 Claude 문맥에도 「내 메모(사람)」 로 실린다.
 * 빈 글로 저장하면 지운다. 서버의 값이 바뀌면(다른 창) 고치는 중이 아닐 때만 따라간다.
 */
export function MemoBox({
  id,
  memo,
  onSave,
}: {
  readonly id: string;
  readonly memo: string | null;
  readonly onSave: (memo: string) => Promise<unknown>;
}) {
  const [text, setText] = useState(memo ?? '');
  const [base, setBase] = useState(memo ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = text !== base;
  if (!dirty && (memo ?? '') !== base) {
    setBase(memo ?? '');
    setText(memo ?? '');
  }

  const save = async () => {
    setBusy(true);
    try {
      await onSave(text);
      setBase(text.trim());
      setText(text.trim());
      toast(text.trim() === '' ? '메모를 지웠습니다.' : '메모를 저장했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="memo-box">
      <label className="lb" htmlFor={id}>
        내 메모
      </label>
      <textarea
        id={id}
        className="in"
        rows={3}
        maxLength={MEMO_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="직접 읽고 든 생각, 면담 내용, 다음에 볼 것. Claude 도 문맥으로 읽습니다"
      />
      <div className="row">
        <span className="muted">{dirty ? '저장하지 않은 변경이 있습니다' : ''}</span>
        <span className="sp" />
        <button type="button" className="btn sm" disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? <span className="spin" aria-hidden="true" /> : null} 메모 저장
        </button>
      </div>
    </div>
  );
}
