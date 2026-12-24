import { appUrl } from '@forgestead/contract/base.ts';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

/** 메뉴 항목: `href` 가 있으면 링크(내려받기), 없으면 단추. */
export interface MenuItem {
  readonly key: string;
  readonly label: string;
  /** 항목 아래의 작은 설명. */
  readonly hint?: string;
  readonly href?: string;
  /** 링크를 내려받기로 연다(`<a download>`). */
  readonly download?: boolean;
  readonly onSelect?: () => void;
  /** 삭제처럼 되돌릴 수 없는 항목(빨간 글). */
  readonly danger?: boolean;
}

/**
 * 단추를 누르면 아래로 펴지는 작은 메뉴. 밖을 누르거나 Esc, Tab 이면 닫는다(Esc 와 항목 고르기는 초점을 단추로 돌린다).
 * 키보드: 단추에서 Enter, Space, 아래 화살표로 열면 첫 항목에 초점이 가고, 항목 사이는 위아래 화살표와 Home, End 로
 * 옮긴다. 항목은 Enter 와 Space 로 고른다.
 */
export function Menu(props: {
  readonly label: ReactNode;
  readonly title?: string;
  readonly className?: string;
  /** 아이콘만 있는 단추: 아래 화살표를 빼고 `title` 을 이름으로 읽는다. */
  readonly iconOnly?: boolean;
  /** 펴는 쪽. 주지 않으면 단추 자리를 보고 정한다. */
  readonly align?: 'left';
  readonly items: readonly MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  // 단추가 화면 왼쪽에 붙어 있으면(좁은 화면에서 줄이 바뀐 때) 왼쪽에 맞춰 편다
  const [side, setSide] = useState<'left' | 'right'>('right');
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const focusFirst = useRef(false);
  const id = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    if (focusFirst.current) {
      focusFirst.current = false;
      items()[0]?.focus();
    }
    const onDown = (e: PointerEvent) => {
      if (root.current !== null && !root.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const items = (): HTMLElement[] => [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const show = (focus: boolean) => {
    const rect = button.current?.getBoundingClientRect();
    setSide(props.align ?? (rect !== undefined && rect.right < 260 ? 'left' : 'right'));
    focusFirst.current = focus;
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) {
      button.current?.focus();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (!open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        show(true);
      }
      return;
    }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      // 서랍 닫기 같은 바깥의 Esc 처리로 번지지 않게 한다
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      list[(at + step + list.length) % list.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    } else if (e.key === ' ' && list[at]?.tagName === 'A') {
      // 링크 항목(내려받기)은 Space 로 눌리지 않는다(단추 항목만 된다) — 메뉴 항목은 Space 로도 고른다
      e.preventDefault();
      list[at]!.click();
    }
  };

  return (
    <span className="menu" ref={root} onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className={props.className ?? 'btn sm'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={props.title}
        aria-label={props.iconOnly === true ? props.title : undefined}
        // Enter, Space 로 누른 것(detail 0)이면 첫 항목에 초점을 둔다. 마우스로 열면 단추에 둔다
        onClick={(e) => (open ? setOpen(false) : show(e.detail === 0))}
      >
        {props.label}
        {props.iconOnly !== true && (
          <span className="chev" aria-hidden>
            ▾
          </span>
        )}
      </button>
      {open && (
        <div className={`menu-pop ${side}`} id={id} role="menu">
          {props.items.map((item) =>
            item.href !== undefined ? (
              <a
                key={item.key}
                role="menuitem"
                className="menu-item"
                href={appUrl(item.href)}
                download={item.download === true ? '' : undefined}
                onClick={() => close(true)}
              >
                {item.label}
                {item.hint !== undefined && <span className="hint">{item.hint}</span>}
              </a>
            ) : (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className={`menu-item${item.danger === true ? ' danger' : ''}`}
                onClick={() => {
                  close(true);
                  item.onSelect?.();
                }}
              >
                {item.label}
                {item.hint !== undefined && <span className="hint">{item.hint}</span>}
              </button>
            ),
          )}
        </div>
      )}
    </span>
  );
}
