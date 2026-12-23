import type { FileResult, GitDiffResult, TreeResult, TurnDiffResult, WorkspaceViewError } from '@api/workspace.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { KEYS, readJson, readText, writeJson, writeText } from '../../lib/storage.ts';
import { forgetNames } from './Finder.tsx';
import { isMarkdown } from './md-doc.ts';
import { ancestors, folderMoved, initialMode, pushRecent, type ViewMode } from './view-files.ts';

/** 파일 패널의 상태와 조회(그리기는 `FilePanel.tsx`). */

type Dir = TreeResult | WorkspaceViewError;

export type Loaded<T> = T | WorkspaceViewError;

export const isErr = (r: unknown): r is WorkspaceViewError => (r as { ok?: unknown } | null)?.ok === false;

export interface PanelState {
  readonly dirs: ReadonlyMap<string, Dir>;
  readonly expanded: ReadonlySet<string>;
  readonly file: string | null;
  readonly data: FileResult | null;
  readonly err: string | null;
  readonly mode: ViewMode;
  readonly diff: Loaded<GitDiffResult> | null;
  /** 그 요청의 변경을 보는 차례 */
  readonly turn: number | null;
  readonly tdiff: Loaded<TurnDiffResult> | null;
  readonly treeOpen: boolean;
  readonly treePin: boolean;
}

const fresh = (pin: boolean): PanelState => ({
  dirs: new Map(),
  expanded: new Set(['']),
  file: null,
  data: null,
  err: null,
  mode: 'source',
  diff: null,
  turn: null,
  tdiff: null,
  treeOpen: false,
  treePin: pin,
});

export interface FilePanelApi {
  readonly st: PanelState;
  /** 지금 상태(이벤트 처리에서 — 다시 그리기 전 값까지) */
  readonly now: () => PanelState;
  readonly openFile: (path: string, mode?: ViewMode | null, turn?: number | null) => void;
  readonly toggleDir: (path: string) => void;
  readonly setMode: (m: ViewMode) => void;
  /** 펼친 폴더와 연 파일을 다시 읽는다 */
  readonly reload: () => void;
  readonly toggleTree: (on?: boolean) => void;
  readonly togglePin: () => void;
}

/**
 * 파일 패널 상태. `ws` 가 바뀌면 처음부터(마지막으로 연 파일을 다시 연다), `open` 이 켜지면 아직 읽지 않은 것을 읽는다.
 * `live`(작업 중) 이면 펼친 폴더를 주기적으로 다시 읽는다. `root`(작업 공간의 폴더 — 모르면 null)가 바뀌면 그 폴더 기준의
 * 기억(마지막으로 연 파일·최근 파일·파일 찾기 목록)을 버리고 처음부터 읽는다(등록 창에서 폴더를 바꾼 경우).
 */
export function useFilePanel(ws: number | null, open: boolean, live: boolean, root: string | null = null): FilePanelApi {
  const [st, setSt] = useState<PanelState>(() => fresh(readText(KEYS.wsTree) === 'pin'));
  const stRef = useRef(st);
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const liveRef = useRef(live);
  liveRef.current = live;
  const dirSeq = useRef(new Map<string, number>());
  const fileSeq = useRef(0);
  const fileBusy = useRef(false);
  const diffSeq = useRef(0);
  const tdiffSeq = useRef(0);
  const tick = useRef(0);
  const shownWs = useRef<number | null | undefined>(undefined);
  const shownRoot = useRef<string | null>(null);

  const update = (f: (s: PanelState) => PanelState) => {
    stRef.current = f(stRef.current);
    setSt(stRef.current);
  };

  const loadDir = async (dir: string) => {
    const w = wsRef.current;
    if (w === null) {
      return;
    }
    const my = (dirSeq.current.get(dir) ?? 0) + 1;
    dirSeq.current.set(dir, my);
    let d: Dir;
    try {
      d = await api.workspace.tree(w, dir);
    } catch {
      d = { ok: false, result: '조회 실패' };
    }
    if (w !== wsRef.current || dirSeq.current.get(dir) !== my) {
      return;
    }
    update((s) => {
      const dirs = new Map(s.dirs);
      const expanded = new Set(s.expanded);
      if (isErr(d) && dir !== '') {
        dirs.delete(dir); // 없어진 폴더: 접는다
        expanded.delete(dir);
      } else {
        dirs.set(dir, d);
      }
      return { ...s, dirs, expanded };
    });
  };

  const loadDiff = async () => {
    const w = wsRef.current;
    const path = stRef.current.file;
    if (w === null || path === null) {
      return;
    }
    const my = ++diffSeq.current;
    let d: Loaded<GitDiffResult>;
    try {
      d = await api.workspace.diff(w, path);
    } catch {
      d = { ok: false, result: '조회 실패' };
    }
    if (w === wsRef.current && path === stRef.current.file && my === diffSeq.current) {
      update((s) => ({ ...s, diff: d }));
    }
  };

  const loadTurnDiff = async () => {
    const w = wsRef.current;
    const { file: path, turn } = stRef.current;
    if (w === null || path === null || turn === null) {
      return;
    }
    const my = ++tdiffSeq.current;
    let d: Loaded<TurnDiffResult>;
    try {
      d = await api.workspace.turnDiff(turn, path);
    } catch {
      d = { ok: false, result: '조회 실패' };
    }
    if (w === wsRef.current && path === stRef.current.file && turn === stRef.current.turn && my === tdiffSeq.current) {
      update((s) => ({ ...s, tdiff: d }));
    }
  };

  /** 파일 읽기. `force` 가 아니면 수정 시각만 확인한다(처음부터 읽는 중이면 보내지 않는다). */
  const loadFile = async (force: boolean) => {
    const w = wsRef.current;
    const s0 = stRef.current;
    const path = s0.file;
    if (w === null || path === null || (!force && fileBusy.current)) {
      return;
    }
    const my = ++fileSeq.current;
    if (force) {
      fileBusy.current = true;
    }
    const seen = !force && s0.data !== null ? s0.data.mtime : 0;
    let d: Loaded<FileResult> | null;
    try {
      d = await api.workspace.file(w, path, seen);
    } catch {
      d = null;
    } finally {
      if (force && my === fileSeq.current) {
        fileBusy.current = false;
      }
    }
    if (w !== wsRef.current || path !== stRef.current.file || my !== fileSeq.current || d === null) {
      return; // 그 사이 다른 파일을 열었거나 더 나중에 보낸 조회가 있다
    }
    if (isErr(d)) {
      update((s) => ({ ...s, err: d.result, data: null }));
      return;
    }
    if (d.unchanged === true) {
      return;
    }
    update((s) => ({ ...s, err: null, data: d }));
    if (stRef.current.mode === 'diff') {
      void loadDiff();
    }
  };

  const openFile = (path: string, mode: ViewMode | null = null, turn: number | null = null) => {
    const w = wsRef.current;
    if (w === null) {
      return;
    }
    writeText(KEYS.wsFilePrefix + w, path);
    writeJson(KEYS.wsRecentPrefix + w, pushRecent(readJson<unknown>(KEYS.wsRecentPrefix + w), path));
    const need: string[] = [];
    update((s) => {
      const expanded = new Set(s.expanded);
      for (const d of ancestors(path)) {
        if (!expanded.has(d)) {
          expanded.add(d);
          if (!s.dirs.has(d)) {
            need.push(d);
          }
        }
      }
      return {
        ...s,
        expanded,
        file: path,
        data: null,
        diff: null,
        err: null,
        turn,
        tdiff: null,
        mode: initialMode(path, mode, turn, readText(KEYS.wsMdMode)),
        treeOpen: s.treePin ? s.treeOpen : false,
      };
    });
    need.forEach((d) => void loadDir(d));
    if (turn !== null) {
      void loadTurnDiff();
    }
    void loadFile(true);
  };

  const toggleDir = (path: string) => {
    let load = false;
    update((s) => {
      const expanded = new Set(s.expanded);
      if (expanded.has(path)) {
        expanded.delete(path);
      } else {
        expanded.add(path);
        load = !s.dirs.has(path);
      }
      return { ...s, expanded };
    });
    if (load) {
      void loadDir(path);
    }
  };

  const setMode = (m: ViewMode) => {
    const s = stRef.current;
    if (isMarkdown(s.file) && (m === 'preview' || m === 'source')) {
      writeText(KEYS.wsMdMode, m);
    }
    update((x) => ({ ...x, mode: m, diff: m === 'diff' ? null : x.diff }));
    if (m === 'diff') {
      void loadDiff();
    } else if (m === 'turn' && s.tdiff === null) {
      void loadTurnDiff();
    }
  };

  /** 펼친 폴더(읽은 것)를 다시 읽는다 */
  const reloadDirs = () => {
    const s = stRef.current;
    [...s.expanded].filter((d) => d === '' || s.dirs.has(d)).forEach((d) => void loadDir(d));
  };

  const reload = () => {
    if (wsRef.current === null) {
      return;
    }
    reloadDirs();
    if (stRef.current.file !== null) {
      void loadFile(true);
    }
  };

  const toggleTree = (on?: boolean) => {
    update((s) => {
      if (s.treePin) {
        if (on === true) {
          return s;
        }
        writeText(KEYS.wsTree, null);
        return { ...s, treePin: false, treeOpen: false };
      }
      return { ...s, treeOpen: on ?? !s.treeOpen };
    });
  };

  const togglePin = () => {
    update((s) => {
      const pin = !s.treePin;
      writeText(KEYS.wsTree, pin ? 'pin' : null);
      return { ...s, treePin: pin, treeOpen: !pin };
    });
  };

  // 작업 공간이 바뀌면 처음부터(마지막으로 연 파일을 다시 연다). 패널이 열리면 아직 읽지 않은 것을 읽는다
  useEffect(() => {
    const moved = folderMoved(shownWs.current, shownRoot.current, ws, root);
    if (root !== null || shownWs.current !== ws) {
      shownRoot.current = root; // 같은 작업 공간에서 폴더를 잠깐 모를 때(목록 조회 실패)는 앞의 것을 둔다
    }
    if (moved && ws !== null) {
      writeText(KEYS.wsFilePrefix + ws, null);
      writeText(KEYS.wsRecentPrefix + ws, null);
      forgetNames(ws);
    }
    if (shownWs.current !== ws || moved) {
      shownWs.current = ws;
      dirSeq.current = new Map();
      fileSeq.current++;
      fileBusy.current = false;
      update((s) => ({ ...fresh(s.treePin) }));
      if (ws === null) {
        return;
      }
      const last = readText(KEYS.wsFilePrefix + ws);
      if (open) {
        void loadDir('');
        if (last !== null) {
          openFile(last);
        } else {
          update((s) => ({ ...s, treeOpen: true }));
        }
      } else if (last !== null) {
        update((s) => ({ ...s, file: last, mode: initialMode(last, null, null, readText(KEYS.wsMdMode)) }));
      }
      return;
    }
    if (open && ws !== null) {
      const s = stRef.current;
      if (!s.dirs.has('')) {
        void loadDir('');
      }
      if (s.file === null) {
        update((x) => ({ ...x, treeOpen: true }));
      } else if (s.data === null && s.err === null && !fileBusy.current) {
        // 닫혀 있는 동안 고른 파일(마지막으로 연 파일) — 막 연 파일을 읽는 중이면 다시 읽지 않는다
        openFile(s.file, s.mode === 'turn' ? null : s.mode, s.turn);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 작업 공간·폴더·열림이 바뀔 때만
  }, [ws, open, root]);

  // 열어 둔 파일은 3초마다 수정 시각만 확인, 작업 중이면 펼친 폴더도 6초마다(가려지면 쉰다)
  useEvery(
    () => {
      tick.current++;
      const s = stRef.current;
      if (s.file !== null && s.data !== null) {
        void loadFile(false);
      } else if (s.file !== null && s.data === null && s.err === null && !fileBusy.current) {
        void loadFile(true); // 연 파일 읽기가 실패했다(연결 오류) — 「불러오는 중…」에 머물지 않게 다시
      }
      if (liveRef.current && tick.current % 2 === 0) {
        reloadDirs();
      }
    },
    3000,
    open && ws !== null,
  );

  return { st, now: () => stRef.current, openFile, toggleDir, setMode, reload, toggleTree, togglePin };
}
