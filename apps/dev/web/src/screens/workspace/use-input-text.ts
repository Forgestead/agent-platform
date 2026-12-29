import { useRef, useState } from 'react';

import { KEYS, readText, writeText } from '../../lib/storage.ts';

/** 입력칸의 글과 고른 모델. 글을 바꾸는 곳이 여럿이라(넘겨받은 글, 인용, 예시) 상태만 따로 둔다. */
export function useInputText() {
  const [text, setText] = useState('');
  const textRef = useRef(text);
  textRef.current = text;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** 다음 그리기 뒤 입력칸에 할 일(커서 옮기기·넘겨받은 글의 빈자리 고르기) */
  const afterText = useRef<((el: HTMLTextAreaElement) => void) | null>(null);
  /** 넘겨받은 글을 보낸 이슈 세션. 보내면 그 작업의 「기록」에 이 대화가 남는다 */
  const issueRef = useRef<number | null>(null);
  const [model, setModelState] = useState(() => readText(KEYS.wsModel) ?? '');
  const modelRef = useRef(model);
  const setModel = (m: string) => {
    modelRef.current = m;
    setModelState(m);
    writeText(KEYS.wsModel, m === '' ? null : m);
  };

  return { text, setText, textRef, inputRef, afterText, issueRef, model, modelRef, setModel };
}
export type InputText = ReturnType<typeof useInputText>;
