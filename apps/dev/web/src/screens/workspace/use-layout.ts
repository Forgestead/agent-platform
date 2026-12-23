import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { KEYS, readText, writeText } from '../../lib/storage.ts';
import type { Conversation } from './use-conversation.ts';
import { splitPct } from './view.ts';

const NARROW_PX = 760;

/** 화면 배치: 목록 접기, 파일 패널, 파일만 크게, 좁은 폭. */
export function useWorkspaceLayout() {
  const [sideOff, setSideOff] = useState(() => {
    const p = readText(KEYS.wsSide);
    return p === null ? window.innerWidth < 1600 : p === '0';
  });
  const [sidePop, setSidePop] = useState(false);
  const [filesOpen, setFilesOpenState] = useState(() => {
    const p = readText(KEYS.wsFiles);
    return p === null ? window.innerWidth >= 1500 : p === '1';
  });
  const [fmax, setFmax] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const setFilesOpen = (on: boolean) => {
    setFilesOpenState(on);
    writeText(KEYS.wsFiles, on ? '1' : '0');
    if (!on) {
      setFmax(false);
    }
  };
  const scrollBottom = () => {
    requestAnimationFrame(() => {
      const b = chatRef.current;
      if (b !== null) {
        b.scrollTop = b.scrollHeight;
        atBottom.current = true;
      }
    });
  };

  /** 입력칸이 보이게 한다(파일만 크게 보던 중이면 대화를 다시 편다). */
  const showChat = () => {
    if (fmax) {
      setFmax(false);
    }
    if (narrow && filesOpen) {
      setFilesOpen(false);
    }
  };
  const toggleSide = () => {
    const off = !sideOff;
    setSideOff(off);
    setSidePop(false);
    writeText(KEYS.wsSide, off ? '0' : '1');
  };

  return {
    sideOff,
    sidePop,
    setSidePop,
    toggleSide,
    filesOpen,
    setFilesOpen,
    fmax,
    setFmax,
    narrow,
    setNarrow,
    mainRef,
    chatRef,
    atBottom,
    scrollBottom,
    showChat,
  };
}
export type WorkspaceLayout = ReturnType<typeof useWorkspaceLayout>;

/** 배치에 딸린 효과: 겹쳐 뜬 목록 닫기, 좁은 폭 재기, 대화 | 파일 경계, 새 내용 따라 내려가기. */
export function useLayoutEffects(layout: WorkspaceLayout, conversation: Conversation) {
  const { sidePop, setSidePop, setNarrow, mainRef, chatRef, atBottom } = layout;
  const { sel, selRef, conv } = conversation;

  // 겹쳐 뜬 목록은 대화를 고르거나 바깥을 누르면 닫힌다
  useEffect(() => {
    if (!sidePop) {
      return;
    }
    const onDown = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.wside, .whead .wt, .btnside, dialog') === null) {
        setSidePop(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [sidePop, setSidePop]);

  // 본문 폭이 좁으면(창이 작거나 목록을 펴 둔 경우) 파일을 열 때 대화를 접는다 — 화면 폭이 아니라 본문 폭 기준
  useEffect(() => {
    const m = mainRef.current;
    if (m === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(() => {
      if (m.clientWidth > 0) {
        setNarrow(m.clientWidth < NARROW_PX);
      }
    });
    ro.observe(m);
    return () => ro.disconnect();
  }, [mainRef, setNarrow]);

  // 대화 | 파일 경계: 작업 공간마다 기억(더블클릭 = 기본)
  const applySplit = () => {
    const ws = selRef.current;
    const v = (ws !== null ? readText(KEYS.wsSplitPrefix + ws) : null) ?? readText(KEYS.wsSplit);
    const m = mainRef.current;
    if (m === null) {
      return;
    }
    if (v !== null && Number(v) > 0) {
      m.style.setProperty('--chat-w', `${Number(v)}%`);
    } else {
      m.style.removeProperty('--chat-w');
    }
  };
  useLayoutEffect(applySplit, [sel, selRef, mainRef]);
  const onSplitDown = (e: PointerEvent<HTMLDivElement>) => {
    const h = e.currentTarget;
    const m = mainRef.current;
    if (e.button !== 0 || m === null) {
      return;
    }
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    h.classList.add('drag');
    document.body.classList.add('resizing');
    const r = m.getBoundingClientRect();
    let pct = 0;
    const move = (ev: globalThis.PointerEvent) => {
      pct = splitPct(ev.clientX, r.left, r.width);
      m.style.setProperty('--chat-w', `${pct.toFixed(1)}%`);
    };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      h.classList.remove('drag');
      document.body.classList.remove('resizing');
      if (pct > 0) {
        writeText(KEYS.wsSplit, pct.toFixed(1));
        if (selRef.current !== null) {
          writeText(KEYS.wsSplitPrefix + selRef.current, pct.toFixed(1));
        }
      }
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  };

  // 새 내용이 오면 맨 아래를 보고 있던 경우에만 따라 내려간다
  useLayoutEffect(() => {
    const b = chatRef.current;
    if (b !== null && atBottom.current) {
      b.scrollTop = b.scrollHeight;
    }
  }, [conv, chatRef, atBottom]);

  /** 경계를 기본 폭으로 되돌린다. */
  const resetSplit = () => {
    writeText(KEYS.wsSplit, null);
    if (selRef.current !== null) {
      writeText(KEYS.wsSplitPrefix + selRef.current, null);
    }
    applySplit();
  };

  return { onSplitDown, resetSplit };
}
