import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { Apps, Arrow, Refresh } from './icons.tsx';
import { isPlatformsResponse, pageAddress, type SwitchLoad, type SwitchRow, switchView } from './platform-switch.ts';

/** 메뉴를 그린 뒤 초점을 둘 줄 */
type Aim = 'first' | 'last' | null;

/** 창으로 돌아올 때 잇달아 오는 `visibilitychange` 와 `focus` 를 하나로 합치는 간격 */
const REFOCUS_MERGE_MS = 500;

export interface PlatformSwitcherProps {
  /** 이 화면의 플랫폼. */
  readonly self: PlatformId;
  /** `GET /api/platforms` 부르기. 모양은 메뉴가 확인한다. */
  readonly platforms: () => Promise<unknown>;
  /** 지금 화면을 가리키는 글. 바뀌면 메뉴를 닫는다. */
  readonly page: string;
  /** 메뉴와 겹치는 창, 서랍, 알림함이 열려 있는가. 열리면 메뉴를 닫는다. */
  readonly covered: boolean;
  /** 메뉴를 열 때 부른다(함께 열리지 않게 알림함이나 서랍을 닫는 자리). */
  readonly onOpen?: () => void;
}

/**
 * 위 막대 브랜드 옆의 「플랫폼 전환」 단추와 메뉴. 메뉴를 열 때마다 `GET /api/platforms` 를 한 번 부른다(주기적으로 묻지 않는다).
 * 떠 있는 다른 제품은 링크다. 같은 탭으로 옮겨 가고, 가운데 누르기와 Ctrl/Cmd+누르기의 새 탭은 브라우저가 한다
 * (다른 출처의 보통 링크라 화면 안 이동을 거치지 않는다).
 * 줄의 모양은 `platform-switch.ts` 의 `switchView` 가 정한다.
 *
 * 키보드(WAI-ARIA 메뉴 단추): Enter, Space, 아래 화살표로 열고 첫 줄로, 위 화살표로 열고 끝 줄로.
 * 메뉴 안에서 위아래 화살표, Home, End 로 줄을 옮긴다. 비활성 줄도 초점은 받는다(화면 읽기에서 꺼진 제품도 들리게).
 * 고르지는 못한다. Esc 와 바깥 누르기는 닫고 초점을 단추로 돌려준다. Tab 은 닫고 단추 다음으로 넘어간다.
 * 새 전역 단축키는 없다.
 *
 * 열린 동안 창이 다시 보이거나 초점을 얻으면 한 번 다시 부른다(그 사이 꺼진 제품의 링크가 남지 않게).
 * 다른 창이나 서랍이 덮거나(`covered`) 화면(`page`)을 옮기면 닫는다.
 */
export function PlatformSwitcher({ self, platforms, page, covered, onOpen }: PlatformSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<SwitchLoad>({ kind: 'loading' });
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const aim = useRef<Aim>(null);
  /** 늦게 온 앞 응답이 새 응답을 덮지 않게 */
  const seq = useRef(0);
  const read = useRef(platforms);
  read.current = platforms;

  const fetchList = useCallback(() => {
    const mine = ++seq.current;
    setLoad({ kind: 'loading' });
    read.current().then(
      (r) => {
        if (seq.current === mine) {
          setLoad(isPlatformsResponse(r) ? { kind: 'ok', platforms: r.platforms, discovery: r.discovery } : { kind: 'error' });
        }
      },
      () => {
        if (seq.current === mine) {
          setLoad({ kind: 'error' });
        }
      },
    );
  }, []);

  const items = (): HTMLElement[] => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  const show = (focus: Aim): void => {
    aim.current = focus;
    onOpen?.();
    setOpen(true);
    fetchList();
  };

  const close = (refocus: boolean): void => {
    setOpen(false);
    if (refocus) {
      button.current?.focus();
    }
  };

  // 열린 동안 창이 다시 보이거나 초점을 얻으면 한 번 다시 부른다. 주기 조회는 하지 않는다
  useEffect(() => {
    if (!open) {
      return;
    }
    let last = 0;
    const again = () => {
      const now = Date.now();
      if (now - last < REFOCUS_MERGE_MS) {
        return;
      }
      last = now;
      fetchList();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        again();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', again);
    };
  }, [open, fetchList]);

  // 다른 것이 덮거나 화면을 옮기면(단축키 포함) 닫는다
  useEffect(() => {
    if (covered) {
      // 창과 서랍은 이 효과 뒤에 열린다(같은 그리기의 효과는 위 막대가 먼저 돈다). 모달은 열 때의 초점을 닫을 때 돌려주므로,
      // 숨길 줄에 남아 있으면 문서 처음으로 떨어진다. 열리기 전에 단추로 옮겨 둔다
      if (menu.current?.contains(document.activeElement)) {
        button.current?.focus();
      }
      setOpen(false);
    }
  }, [covered]);
  useEffect(() => {
    setOpen(false);
  }, [page]);
  // 닫힐 때 초점이 메뉴 안이었으면 단추로 돌려준다(숨긴 줄에 초점이 남지 않게)
  useEffect(() => {
    if (!open && menu.current?.contains(document.activeElement)) {
      button.current?.focus();
    }
  }, [open]);

  // 연 뒤(또는 다시 시도 뒤) 줄이 그려지면 초점을 옮긴다. 줄은 부르는 동안에도 셋이 다 있다(확인 중)
  useEffect(() => {
    if (!open || aim.current === null) {
      return;
    }
    const list = items();
    const target = aim.current === 'last' ? list[list.length - 1] : list[0];
    aim.current = null;
    target?.focus();
  }, [open, load]);

  // 바깥을 누르면 닫는다. 다른 것이 전파를 막아도 보도록 잡기 단계에서 듣는다.
  // 누른 곳이 초점을 받는 것(입력 칸 등)이면 그대로 두고, 아니면 단추로 돌려준다. 초점은 누르기의 기본 동작이 끝난 뒤에 본다
  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && wrap.current?.contains(e.target)) {
        return;
      }
      setOpen(false);
      setTimeout(() => {
        const a = document.activeElement;
        if (a === null || a === document.body || (menu.current?.contains(a) ?? false)) {
          button.current?.focus();
        }
      }, 0);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const onWrapKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      // 서랍 닫기 같은 바깥의 Esc 처리로 번지지 않게 한다
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  const onButtonKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') {
      return;
    }
    e.preventDefault();
    const last = e.key === 'ArrowUp';
    if (!open) {
      show(last ? 'last' : 'first');
      return;
    }
    const list = items();
    (last ? list[list.length - 1] : list[0])?.focus();
  };

  const onMenuKey = (e: ReactKeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        move(at + 1);
        return;
      case 'ArrowUp':
        move(at < 0 ? list.length - 1 : at - 1);
        return;
      case 'Home':
        move(0);
        return;
      case 'End':
        move(list.length - 1);
        return;
      case 'Tab':
        // 단추로 돌려 둔 뒤 브라우저의 Tab 이동에 맡긴다. 단추 다음(Shift 면 앞)으로 간다. 숨긴 줄에서 Tab 이 문서 처음으로 튀지 않게
        button.current?.focus();
        setOpen(false);
        return;
      case 'Enter':
      case ' ': {
        const el = at < 0 ? null : list[at];
        if (el === undefined || el === null) {
          return;
        }
        if (el.getAttribute('aria-disabled') === 'true') {
          e.preventDefault();
          return;
        }
        // 링크와 단추의 Enter 는 브라우저 기본 동작 그대로. Space 는 링크가 받지 않으므로 누른 것으로 바꾼다
        if (e.key === ' ') {
          e.preventDefault();
          el.click();
        }
        return;
      }
    }
  };

  const retry = () => {
    aim.current = 'first';
    fetchList();
  };

  const view = switchView(self, load, pageAddress(location));
  return (
    <div className="pswitch" ref={wrap} onKeyDown={onWrapKey}>
      <button
        type="button"
        ref={button}
        className={`icon-btn${open ? ' on' : ''}`}
        id="platformBtn"
        title="플랫폼 전환"
        aria-label="플랫폼 전환"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="platformMenu"
        onClick={() => (open ? close(false) : show('first'))}
        onKeyDown={onButtonKey}
      >
        <Apps />
      </button>
      <div className="pswitch-pop" id="platformPop" hidden={!open}>
        <div className="pshead">플랫폼 전환</div>
        <div className="psnotes" id="platformNote" role="status">
          {view.notes.map((n) => (
            <div key={n.text} className={`psnote ${n.cls}`}>
              {n.text}
            </div>
          ))}
        </div>
        <div
          className="psmenu"
          role="menu"
          id="platformMenu"
          ref={menu}
          aria-label="플랫폼 전환"
          aria-describedby={view.notes.length > 0 ? 'platformNote' : undefined}
          aria-busy={load.kind === 'loading'}
          onKeyDown={onMenuKey}
        >
          {view.retry ? (
            <button type="button" role="menuitem" tabIndex={-1} className="btn sm psretry" onClick={retry}>
              <Refresh size={13} />
              다시 시도
            </button>
          ) : null}
          {view.rows.map((r) => (
            <Row key={r.id} row={r} onGo={() => setOpen(false)} />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 메뉴의 한 줄. 모두 `<a>` 로 그린다. 확인 중에서 떠 있음으로 바뀌어도 같은 요소라 초점이 남는다.
 * 옮겨 갈 수 있는 줄만 주소(`href`)가 있고, 나머지는 `aria-disabled` 로 고르지 못한다.
 */
function Row({ row, onGo }: { readonly row: SwitchRow; readonly onGo: () => void }) {
  const go = row.kind === 'go' && row.href !== null;
  const inner = (
    <>
      <span className={`psdot ${row.dot}`} aria-hidden="true" />
      <span className="psb">
        <span className="psn">
          <b>{row.name}</b> <span className="psl">{row.label}</span>
        </span>
        <span className="pss">{row.status}</span>
      </span>
      {row.kind === 'current' ? (
        <span className="pstag">지금</span>
      ) : go ? (
        <span className="psgo" aria-hidden="true">
          <Arrow size={13} />
        </span>
      ) : null}
    </>
  );
  if (go) {
    return (
      <a role="menuitem" tabIndex={-1} className={`psitem ${row.kind}`} data-platform={row.id} href={row.href!} onClick={onGo}>
        {inner}
      </a>
    );
  }
  return (
    <a
      role="menuitem"
      tabIndex={-1}
      className={`psitem ${row.kind}`}
      data-platform={row.id}
      aria-disabled="true"
      aria-current={row.kind === 'current' ? 'page' : undefined}
      onClick={(e: ReactMouseEvent) => e.preventDefault()}
    >
      {inner}
    </a>
  );
}
