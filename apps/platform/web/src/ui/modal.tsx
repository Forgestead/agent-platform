import '../styles/modal.css';

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';

interface ModalProps {
  readonly label: string;
  /** 저장하지 않은 것이 있는가. 있으면 Esc 와 바깥쪽 누르기로 바로 닫지 않고 묻는다. */
  readonly dirty: boolean;
  readonly onClose: () => void;
  readonly side: ReactNode;
  /** 창의 색. 왼쪽 면의 바탕은 `--tint` 다 */
  readonly tint: CSSProperties;
  readonly wide?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
  /** 아래 왼쪽의 삭제 */
  readonly danger?: { readonly label: string; readonly run: () => void };
  /** 삭제 곁의 다른 일(복제) */
  readonly extra?: { readonly label: string; readonly run: () => void };
  readonly cancel?: string;
  /** 아래 줄에 적을 것(삭제하면 어떻게 되는지) */
  readonly note?: string | undefined;
  /** 없으면 닫기만 있다 */
  readonly ok?: { readonly label: string; readonly run: () => void };
}

/** 가운데에 뜨는 설정 창. 왼쪽은 지금 모습, 오른쪽은 고르는 것이다. */
export function Modal({
  label,
  dirty,
  onClose,
  side,
  tint,
  wide = false,
  className = '',
  children,
  danger,
  extra,
  cancel = '취소',
  note,
  ok,
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const downOn = useRef<EventTarget | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const d = dialog.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  const leave = (): void => (dirty ? setAsking(true) : onClose());
  return (
    <dialog
      ref={dialog}
      className={`agent-dlg ${wide ? 'wide' : ''} ${className}`}
      style={tint}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onClose={onClose}
      onPointerDown={(e) => (downOn.current = e.target)}
      onClick={(e) => {
        // 안에서 글을 끌어 고르다 바깥에서 놓은 것은 닫기가 아니다.
        if (e.target === dialog.current && downOn.current === dialog.current) {
          leave();
        }
      }}
    >
      <div className="sheet">
        <div className="look">{side}</div>
        <div className="form">
          <div className="body">{children}</div>
          {asking && dirty ? (
            <footer role="alert">
              <span className="ask">수정한 내용을 저장하지 않고 닫을까요?</span>
              <button type="button" className="btn" onClick={() => setAsking(false)}>
                계속 수정
              </button>
              <button type="button" className="btn danger" onClick={onClose}>
                저장하지 않고 닫기
              </button>
            </footer>
          ) : (
            <footer>
              {danger === undefined ? null : (
                <button type="button" className="btn danger" onClick={danger.run}>
                  {danger.label}
                </button>
              )}
              {extra === undefined ? null : (
                <button type="button" className="btn" onClick={extra.run}>
                  {extra.label}
                </button>
              )}
              <span className="ask">{note}</span>
              <button type="button" className="btn" onClick={onClose}>
                {cancel}
              </button>
              {ok === undefined ? null : (
                <button type="button" className="btn primary" onClick={ok.run}>
                  {ok.label}
                </button>
              )}
            </footer>
          )}
        </div>
      </div>
    </dialog>
  );
}
