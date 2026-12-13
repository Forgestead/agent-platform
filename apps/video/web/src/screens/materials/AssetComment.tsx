import { COMMENT_MAX_CHARS, commentLength } from '@api/limits.ts';
import type { AssetView } from '@api/types.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { Comment } from '../../ui/icons.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 코멘트는 다시 분석을 부르지 않는다. 언제 Claude 에게 가는지를 편집 칸 아래에 한 줄로 알린다. */
const WHEN: Readonly<Record<AssetView['kind'], string>> = {
  MATERIAL: '다음 실행부터 Claude 에게 전해집니다. 끝난 분석에 반영하려면 「다시 분석」을 누르세요.',
  BRIEF: '다음 실행(기획, 대본, 장면)부터 Claude 에게 전해집니다.',
};

/**
 * 자료와 설명 카드의 코멘트: 사람이 붙이는 한두 줄(예: 「3장 그래프를 꼭 써 줘」, 「참고만」).
 * 카드에서 바로 고친다. Enter 저장, Esc 취소, 비우고 저장하면 지운다.
 */
export function AssetComment({ a }: { readonly a: AssetView }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  // 편집을 마치면 초점을 편집을 연 단추로 돌려준다
  useEffect(() => {
    if (wasEditing.current && !editing) trigger.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const start = () => {
    setText(a.comment ?? '');
    setEditing(true);
  };
  const count = commentLength(text);
  const over = count > COMMENT_MAX_CHARS;
  const save = async () => {
    if (over || busy) return;
    setBusy(true);
    try {
      const saved = await api.setComment(a.id, text);
      toast(saved.comment === null ? `${a.file} 의 코멘트를 지웠습니다.` : `${a.file} 에 코멘트를 붙였습니다. 다음 실행부터 반영됩니다.`, 'ok');
      setEditing(false);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return a.comment === null ? (
      <button ref={trigger} className="cmt-btn acmt-add" onClick={start} title="Claude 에게 전할 한두 줄을 붙입니다">
        <Comment /> 코멘트 달기
      </button>
    ) : (
      <div className="acmt">
        <span className="ic" aria-hidden>
          <Comment />
        </span>
        <span className="tx">
          <span className="sr-only">코멘트: </span>
          {a.comment}
        </span>
        <button ref={trigger} className="link-btn" onClick={start} aria-label={`${a.file} 코멘트 고치기`}>
          코멘트 고치기
        </button>
      </div>
    );
  }
  const hintId = `acmt-hint-${a.id}`;
  return (
    <div className="cmt acmt-edit">
      <textarea
        className="in"
        rows={2}
        autoFocus
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // 한글 조합 중의 Enter 는 글자를 확정하는 것이다
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setEditing(false);
          }
        }}
        placeholder="예: 3장 그래프를 꼭 써 줘 / 참고만"
        aria-label={`${a.file} 코멘트`}
        aria-describedby={hintId}
        aria-invalid={over}
      />
      <div className="row">
        <span id={hintId} className="hint" style={{ flex: 1 }}>
          <span className={over ? 'bad num' : 'num'}>
            {count}/{COMMENT_MAX_CHARS}자
          </span>
          {' · '}
          {WHEN[a.kind]} 비우고 저장하면 지웁니다.
        </span>
        <button className="btn sm" onClick={() => setEditing(false)} disabled={busy}>
          취소
        </button>
        <button className="btn sm primary" onClick={() => void save()} disabled={busy || over} title={over ? `코멘트는 ${COMMENT_MAX_CHARS}자까지입니다` : 'Enter'}>
          저장
        </button>
      </div>
    </div>
  );
}
