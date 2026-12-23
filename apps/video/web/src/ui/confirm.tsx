import { useEffect, useRef, useSyncExternalStore } from 'react';

/** 되돌릴 수 없는 동작 전의 확인 창(브라우저 기본 confirm 대신 같은 모양의 dialog). */
interface Ask {
  readonly title: string;
  readonly body: string;
  readonly ok: string;
  /** 지우기처럼 되돌릴 수 없는 동작이면 danger(빨간 단추), 알리고 이어 가는 확인이면 plain. */
  readonly tone: 'danger' | 'plain';
  readonly resolve: (yes: boolean) => void;
}

const listeners = new Set<() => void>();
let current: Ask | null = null;

function set(next: Ask | null): void {
  current = next;
  listeners.forEach((fn) => fn());
}

export function confirmAsk(title: string, body: string, ok = '지우기', tone: Ask['tone'] = 'danger'): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => set({ title, body, ok, tone, resolve }));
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
  useEffect(() => {
    const d = ref.current;
    if (d === null) {
      return;
    }
    if (ask !== null && !d.open) {
      d.showModal();
    }
    if (ask === null && d.open) {
      d.close();
    }
  }, [ask]);
  const answer = (yes: boolean) => {
    ask?.resolve(yes);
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
