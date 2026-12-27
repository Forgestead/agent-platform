import { type ReactNode, useEffect, useState } from 'react';

import { errorText } from '../lib/hub.ts';
import { useRefresh } from './hub-context.tsx';
import { toast } from './toast.tsx';

/** 아래에서 올라오는 창. 바깥을 누르거나 Esc 로 닫는다 */
export function Sheet({ title, close, children }: { readonly title: string; readonly close: () => void; readonly children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  return (
    <div className="sheet-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export interface WriteProps {
  /** 창을 여는 단추의 글 */
  readonly label: string;
  readonly title: string;
  readonly hint?: string;
  readonly placeholder?: string;
  /** 비워 두고 보낼 수 있다 */
  readonly optional?: boolean;
  readonly kind?: 'plain' | 'danger' | 'main';
  readonly disabled?: boolean;
  /** 보내는 단추. 둘이면 첫째가 주 단추다 */
  readonly sends: readonly { readonly label: string; readonly run: (text: string) => Promise<string | void> }[];
}

/** 글을 적어 보내는 단추. 입력칸은 누를 때만 보인다. 보내지 못하면 쓴 글을 그대로 두고 이유를 창 안에 적는다 */
export function Write({ label, title, hint, placeholder, optional = false, kind = 'plain', disabled = false, sends }: WriteProps) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (run: (text: string) => Promise<string | void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const done = await run(text.trim());
      setOpen(false);
      setText('');
      if (typeof done === 'string') {
        toast(done);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  return (
    <>
      <button className={`btn ${kind}`} disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <Sheet title={title} close={() => !busy && setOpen(false)}>
          {hint !== undefined && <p className="muted">{hint}</p>}
          <textarea
            rows={5}
            autoFocus
            value={text}
            aria-label={title}
            {...(placeholder === undefined ? {} : { placeholder })}
            onChange={(e) => setText(e.target.value)}
          />
          {error !== null && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {sends.map((s, i) => (
            <button
              key={s.label}
              className={`btn wide ${i > 0 ? 'plain' : kind === 'danger' ? 'danger' : 'main'}`}
              aria-busy={busy}
              disabled={busy || (!optional && text.trim() === '')}
              onClick={() => void send(s.run)}
            >
              {s.label}
            </button>
          ))}
        </Sheet>
      )}
    </>
  );
}
