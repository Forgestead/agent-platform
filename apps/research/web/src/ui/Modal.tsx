import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';

import { X } from './icons.tsx';

/**
 * 창 하나(브라우저 `<dialog>` 의 모달). 열면 초점이 창 안에 갇히고 Esc 로 닫힌다(브라우저 기본 동작). 바깥(어두운 곳)을 눌러도 닫힌다.
 * 닫히면 연 단추로 초점이 돌아간다.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
  className = '',
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: ReactNode;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly wide?: boolean;
  readonly className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (d === null) {
      return;
    }
    if (open && !d.open) {
      d.showModal();
      // 처음 초점: `data-autofocus` 가 붙은 것(없으면 브라우저가 고른 첫 칸)
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dlg${wide ? ' wide' : ''} ${className}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeRef.current();
      }}
      onMouseDown={(e) => {
        // 창 바깥(배경)을 누르면 닫는다: 대상이 dialog 자신이고 좌표가 창 밖일 때
        if (e.target !== ref.current) {
          return;
        }
        const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
          closeRef.current();
        }
      }}
    >
      {open ? (
        <>
          <div className="dlg-h">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="icon-btn bare sm" aria-label="창 닫기" onClick={() => closeRef.current()}>
              <X />
            </button>
          </div>
          <div className="dlg-b">{children}</div>
          {footer === undefined ? null : <div className="dlg-f">{footer}</div>}
        </>
      ) : null}
    </dialog>
  );
}

/* ---------- 확인 창(지우기 등): confirmAsk 로 열고 답을 기다린다 ---------- */

interface Ask {
  readonly title: string;
  readonly body: ReactNode;
  readonly ok: string;
  readonly danger: boolean;
  readonly resolve: (yes: boolean) => void;
}

let ask: Ask | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => ask;

/** 확인 창을 띄우고 「확인」이면 true. */
export function confirmAsk(opts: { title: string; body: ReactNode; ok?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    ask?.resolve(false);
    ask = { title: opts.title, body: opts.body, ok: opts.ok ?? '확인', danger: opts.danger ?? false, resolve };
    listeners.forEach((fn) => fn());
  });
}

function answer(yes: boolean): void {
  const a = ask;
  ask = null;
  listeners.forEach((fn) => fn());
  a?.resolve(yes);
}

export function ConfirmHost() {
  const a = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [last, setLast] = useState<Ask | null>(null);
  useEffect(() => {
    if (a !== null) {
      setLast(a);
    }
  }, [a]);
  const shown = a ?? last;
  return (
    <Modal
      open={a !== null}
      onClose={() => answer(false)}
      title={shown?.title ?? ''}
      footer={
        <>
          <button type="button" className="btn" onClick={() => answer(false)}>
            취소
          </button>
          <button type="button" className={`btn ${shown?.danger ? 'danger' : 'primary'}`} onClick={() => answer(true)} data-autofocus>
            {shown?.ok ?? '확인'}
          </button>
        </>
      }
    >
      <div className="confirm-body">{shown?.body}</div>
    </Modal>
  );
}
