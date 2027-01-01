import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';

interface ModalProps {
  readonly label: string;
  /** 저장하지 않은 것이 있는가. 있으면 Esc 와 바깥쪽 누르기로 바로 닫지 않고 묻는다. */
  readonly dirty: boolean;
  readonly onClose: () => void;
  readonly side: ReactNode;
  /** 왼쪽 면의 색 */
  readonly tint: CSSProperties;
  readonly wide?: boolean;
  readonly children: ReactNode;
  /** 아래 왼쪽의 삭제 */
  readonly danger?: { readonly label: string; readonly run: () => void };
  readonly cancel?: string;
  readonly ok: { readonly label: string; readonly run: () => void };
}

/** 가운데에 뜨는 설정 창. 왼쪽은 지금 모습, 오른쪽은 고르는 것이다. */
export function Modal({ label, dirty, onClose, side, tint, wide = false, children, danger, cancel = '취소', ok }: ModalProps) {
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
      className={`agent-dlg ${wide ? 'wide' : ''}`}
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
        <div className="look" style={tint}>
          {side}
        </div>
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
              <span className="ask" />
              <button type="button" className="btn" onClick={onClose}>
                {cancel}
              </button>
              <button type="button" className="btn primary" onClick={ok.run}>
                {ok.label}
              </button>
            </footer>
          )}
        </div>
      </div>
    </dialog>
  );
}
