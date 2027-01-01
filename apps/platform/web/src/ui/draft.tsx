import { useEffect, useRef, useState } from 'react';

const IDLE_MS = 600;

interface DraftProps {
  readonly value: string;
  readonly label: string;
  readonly max: number;
  readonly onSave: (value: string) => void;
  readonly placeholder?: string;
  readonly className?: string;
  readonly disabled?: boolean;
  /** 주면 여러 줄 */
  readonly rows?: number;
  /** 비워 두면 저장하지 않고, 떠날 때 앞의 값으로 돌아간다. */
  readonly required?: boolean;
}

/** 입력을 잠시 멈추거나 칸을 떠나면 저장하는 입력 칸 */
export function Draft({ value, label, max, onSave, rows, required = false, className = 'in', ...rest }: DraftProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef({ draft, value, onSave });
  live.current = { draft, value, onSave };

  const commit = (): boolean => {
    const { draft: text, value: saved, onSave: put } = live.current;
    if (text === null || text === saved || (required && text.trim() === '')) {
      return text === saved;
    }
    put(text);
    return true;
  };
  const save = useRef(commit);
  save.current = commit;

  useEffect(() => {
    if (draft === null) {
      return;
    }
    const timer = setTimeout(() => {
      if (save.current()) {
        setDraft(null);
      }
    }, IDLE_MS);
    return () => clearTimeout(timer);
  }, [draft]);
  // 다른 에이전트를 열어 칸이 사라질 때도 입력한 것을 잃지 않는다.
  useEffect(() => () => void save.current(), []);

  const props = {
    ...rest,
    className,
    'aria-label': label,
    maxLength: max,
    value: draft ?? value,
    onChange: (e: { readonly target: { readonly value: string } }) => setDraft(e.target.value),
    onBlur: () => {
      save.current();
      setDraft(null);
    },
  };
  return rows === undefined ? <input {...props} /> : <textarea rows={rows} {...props} />;
}
