import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** 되돌릴 수 없는 동작 전의 확인 창(브라우저 기본 confirm 대신 같은 모양의 dialog). */
interface Ask {
  readonly title: string;
  readonly body: string;
  readonly ok: string;
  /** 지우기처럼 되돌릴 수 없는 동작이면 danger(빨간 단추), 알리고 이어 가는 확인이면 plain. */
  readonly tone: 'danger' | 'plain';
  /** 함께 할지 고르는 칸의 글. 처음에는 선택해 둔다. */
  readonly option: string | null;
  readonly resolve: (answer: Answer) => void;
}

interface Answer {
  readonly yes: boolean;
  /** 고르는 칸을 선택했다. */
  readonly option: boolean;
}

const NO: Answer = { yes: false, option: false };

const listeners = new Set<() => void>();
let current: Ask | null = null;

function set(next: Ask | null): void {
  current = next;
  listeners.forEach((fn) => fn());
}

export function confirmAsk(title: string, body: string, ok = '삭제', tone: Ask['tone'] = 'danger'): Promise<boolean> {
  return ask({ title, body, ok, tone, option: null }).then((a) => a.yes);
}

/** 삭제를 되물으면서 함께 할 일 하나를 고르게 한다. */
export function confirmWithOption(title: string, body: string, option: string): Promise<Answer> {
  return ask({ title, body, ok: '삭제', tone: 'danger', option });
}

function ask(what: Omit<Ask, 'resolve'>): Promise<Answer> {
  current?.resolve(NO);
  return new Promise((resolve) => set({ ...what, resolve }));
}

export function ConfirmHost() {
  const ask = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => current,
  );
  const ref = useRef<HTMLDialogElement>(null);
  const [option, setOption] = useState(true);
  useEffect(() => {
    const d = ref.current;
    if (d === null) {
      return;
    }
    if (ask !== null && !d.open) {
      setOption(true);
      d.showModal();
    }
    if (ask === null && d.open) {
      d.close();
    }
  }, [ask]);
  const answer = (yes: boolean) => {
    ask?.resolve(yes ? { yes, option: ask.option !== null && option } : NO);
    set(null);
  };
  return (
    <dialog ref={ref} className="confirm" onCancel={() => answer(false)}>
      {ask !== null && (
        <>
          <b style={{ fontSize: 15 }}>{ask.title}</b>
          <p className="hint" style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>
            {ask.body}
          </p>
          {ask.option !== null && (
            <label className="confirm-opt">
              <input type="checkbox" checked={option} onChange={(e) => setOption(e.target.checked)} />
              {ask.option}
            </label>
          )}
          <div className="row">
            <button className="btn sm" onClick={() => answer(false)}>
              취소
            </button>
            <button className={`btn sm ${ask.tone === 'danger' ? 'danger' : 'primary'}`} onClick={() => answer(true)} autoFocus>
              {ask.ok}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
