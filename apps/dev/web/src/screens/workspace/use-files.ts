import { appUrl } from '@forgestead/contract/base.ts';
import { useRef } from 'react';

import { KEYS, writeJson, writeText } from '../../lib/storage.ts';
import { toast } from '../../ui/toast.tsx';
import type { Conversation } from './use-conversation.ts';
import type { FilePanelApi } from './use-file-panel.ts';
import type { WorkspaceLayout } from './use-layout.ts';
import { hashOf } from './view.ts';
import type { ViewMode } from './view-files.ts';

/** 파일 열기와 별도 창. */
export function useFiles(selRef: Conversation['selRef'], panel: FilePanelApi, layout: WorkspaceLayout) {
  const { filesOpen, setFilesOpen } = layout;
  const popWin = useRef<Window | null>(null);
  const popAlive = () => popWin.current !== null && !popWin.current.closed;
  /** 파일 열기. 패널이 닫혀 있으면 연다. 파일 보기를 별도 창으로 떼어 두었으면 그 창에 연다. */
  const openFile = (path: string, mode: ViewMode | null = null, turn: number | null = null) => {
    const ws = selRef.current;
    if (ws === null) {
      return;
    }
    if (popAlive()) {
      writeJson(KEYS.wsPopOpen, { ws, path, mode, turn, at: Date.now() });
      return;
    }
    panel.openFile(path, mode, turn);
    if (!filesOpen) {
      setFilesOpen(true);
    }
  };
  const popOut = () => {
    const ws = selRef.current;
    if (ws === null) {
      return;
    }
    const f = panel.now().file;
    if (f !== null) {
      writeText(KEYS.wsFilePrefix + ws, f);
    }
    const w = window.open(appUrl(`/workspace${hashOf(ws, null, true)}`), `da-ws-pop-${ws}`, 'popup,width=1180,height=920');
    if (w === null) {
      toast('새 창이 차단되었습니다. 브라우저의 팝업 허용을 확인하세요.', 'warn');
      return;
    }
    popWin.current = w;
    setFilesOpen(false);
  };

  return { openFile, popOut };
}
export type FilesApi = ReturnType<typeof useFiles>;
