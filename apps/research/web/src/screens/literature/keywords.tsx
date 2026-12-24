import { type KeyboardEvent, type ReactNode, useState } from 'react';

import { X } from '../../ui/icons.tsx';

/** 키워드 여러 개를 칩으로 넣는 칸(문헌 검색, 새 논문 자동 검색). Enter 나 쉼표로 나누고, 빈 칸에서 지우면 마지막 것을 뺀다. */
export function useKeywords(id: string, initial: readonly string[] = []) {
  const [keywords, setKeywords] = useState<readonly string[]>(initial);
  const [draft, setDraft] = useState('');

  /** 쓰던 글까지 넣은 목록. */
  const addDraft = (): readonly string[] => {
    const parts = draft
      .split(/[,\n]/)
      .map((k) => k.trim())
      .filter((k) => k !== '');
    if (parts.length === 0) {
      return keywords;
    }
    const next = [...keywords];
    for (const p of parts) {
      if (!next.some((k) => k.toLowerCase() === p.toLowerCase())) {
        next.push(p);
      }
    }
    setKeywords(next);
    setDraft('');
    return next;
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) {
      return;
    }
    if (e.key === ',' || (e.key === 'Enter' && draft.trim() !== '' && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault();
      addDraft();
    } else if (e.key === 'Backspace' && draft === '' && keywords.length > 0) {
      setKeywords(keywords.slice(0, -1));
    }
  };

  const box = (action: ReactNode = null) => (
    <div className="kw-box" onClick={() => document.getElementById(id)?.focus()}>
      {keywords.map((k) => (
        <span key={k} className="chip">
          <span>{k}</span>
          <button type="button" className="x" aria-label={`키워드 ${k} 제거`} onClick={() => setKeywords(keywords.filter((x) => x !== k))}>
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        id={id}
        className="kw-in"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => addDraft()}
        placeholder={keywords.length === 0 ? '예: graph neural network, drug discovery' : '키워드 추가'}
        autoComplete="off"
      />
      {action}
    </div>
  );
  return { keywords, setKeywords, draft, addDraft, box };
}
