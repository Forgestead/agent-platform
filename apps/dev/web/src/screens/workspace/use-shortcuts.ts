import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from 'react';

import type { Conversation } from './use-conversation.ts';
import type { FilePanelApi } from './use-file-panel.ts';
import type { WorkspaceLayout } from './use-layout.ts';

/** 파일 찾기. `mention` 은 입력칸의 `@` 자리(단축키로 열었으면 null). */
export interface FinderOpen {
  readonly mention: number | null;
}

interface ShortcutDeps {
  readonly asleep: boolean;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly selRef: Conversation['selRef'];
  readonly layout: WorkspaceLayout;
  readonly panel: FilePanelApi;
  readonly finder: FinderOpen | null;
  readonly setFinder: Dispatch<SetStateAction<FinderOpen | null>>;
  /** 긁은 글 위에 뜬 단추를 닫는다. */
  readonly hideSelAsk: () => void;
}

/** 단축키와, 화면이 가려질 때 겹쳐 뜬 것 닫기. */
export function useShortcuts({ asleep, rootRef, selRef, layout, panel, finder, setFinder, hideSelAsk }: ShortcutDeps): void {
  const { filesOpen, setFilesOpen, setFmax, toggleSide, sidePop, setSidePop } = layout;

  // ── 단축키(보이는 동안만): Alt+B 목록 · Alt+P 파일 패널 · Alt+Shift+P 파일만 크게 · Ctrl+P 파일 찾기 · Esc 겹쳐 뜬 것 닫기
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => {
    const k = e.key.toLowerCase();
    const alt = e.altKey && !e.ctrlKey && !e.metaKey;
    if (alt && (e.code === 'KeyP' || k === 'p')) {
      e.preventDefault();
      if (e.shiftKey) {
        if (!filesOpen) {
          setFilesOpen(true);
        }
        setFmax((v) => !v);
      } else {
        setFilesOpen(!filesOpen);
      }
    } else if (alt && (e.code === 'KeyB' || k === 'b')) {
      e.preventDefault();
      toggleSide();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyP' || k === 'p') && selRef.current !== null) {
      e.preventDefault(); // 인쇄 창이 뜨지 않게
      if (rootRef.current?.querySelector('dialog[open]') == null) {
        setFinder((f) => (f === null ? { mention: null } : null));
      }
    } else if (e.key === 'Escape' && rootRef.current?.querySelector('dialog[open]') == null) {
      if (finder !== null) {
        setFinder(null);
      } else if (sidePop) {
        setSidePop(false);
      } else {
        const s = panel.now();
        if (s.treeOpen && !s.treePin && s.file !== null) {
          panel.toggleTree(false);
        }
      }
      hideSelAsk();
    }
  };
  useEffect(() => {
    if (asleep) {
      return;
    }
    const onKey = (e: globalThis.KeyboardEvent) => keyRef.current(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [asleep]);
  // 가려지면 겹쳐 뜬 것을 닫는다(파일 찾기·목록)
  useEffect(() => {
    if (asleep) {
      setFinder(null);
      setSidePop(false);
    }
  }, [asleep, setFinder, setSidePop]);
}
