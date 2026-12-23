import type { WorkspaceOverview, WorkspaceRow, WorkspaceThreadRow } from '@api/lists.ts';
import type { WorkspaceThread } from '@api/workspace.ts';
import { type RefObject, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { shell } from '../../shell/shell.ts';
import { toast } from '../../ui/toast.tsx';
import type { FilePanelApi } from './use-file-panel.ts';
import type { InputText } from './use-input-text.ts';
import type { WorkspaceLayout } from './use-layout.ts';
import { type Conv, cut, emptyConv, hashOf, isLiveTurn, mergeConv, parseHash, pickWorkspace } from './view.ts';

export const SCREEN = 'workspace';

type Enabled = Extract<WorkspaceOverview, { enabled: true }>;
export const enabledOf = (o: WorkspaceOverview | null): Enabled | null => (o !== null && o.enabled ? o : null);

interface ConversationDeps {
  readonly hash: string;
  readonly input: InputText;
  readonly layout: WorkspaceLayout;
  /** 지금 그린 파일 패널. 고른 작업 공간을 정해야 패널을 만들 수 있어 ref 로 받는다. */
  readonly panelRef: RefObject<FilePanelApi | null>;
}

/** 작업 공간 목록, 고른 대화, 대상 프로젝트의 상태와 조회. 늦게 온 옛 응답은 순번으로 버린다. */
export function useConversation({ hash, input, layout, panelRef }: ConversationDeps) {
  const { inputRef, modelRef, setModel } = input;
  const { setSidePop, scrollBottom } = layout;
  const [ov, setOvState] = useState<WorkspaceOverview | null>(null);
  const ovRef = useRef<WorkspaceOverview | null>(null);
  const ovSeq = useRef(0);
  const [sel, setSelState] = useState<number | null>(null);
  const selRef = useRef<number | null>(null);
  const [threads, setThreadsState] = useState<readonly WorkspaceThreadRow[]>([]);
  const thSeq = useRef(0);
  const [conv, setConvState] = useState<Conv>(() => emptyConv(null));
  const convRef = useRef(conv);
  const convSeq = useRef(0);
  const convApplied = useRef(0);
  /** 처음부터 읽는 중인 대화 조회의 순번(그동안 증분 조회는 보내지도 받지도 않는다) */
  const fullPending = useRef<number | null>(null);
  /** 알린 확인·답한 확인(id) */
  const asked = useRef(new Set<number>());
  const decided = useRef(new Set<number>());
  const [busyTurns, setBusyTurns] = useState<ReadonlySet<number>>(new Set());
  const busyRef = useRef(new Set<number>());
  const [projects, setProjects] = useState<readonly string[]>([]);
  const projSeq = useRef(0);
  /** 첫 목록을 받아 처음 고를 것까지 골랐다(그 전에는 주소 변경·넘겨받은 글을 미룬다) */
  const firstLoaded = useRef(false);
  /** 첫 목록 조회가 끝났을 때 풀리는 약속 — 처음 그릴 때의 조회와 주기 조회가 겹쳐 앞 것이 버려져도 실제로 반영된 조회를 기다린다 */
  const ready = useRef<{ readonly promise: Promise<void>; readonly resolve: () => void } | null>(null);
  if (ready.current === null) {
    let resolve = () => {};
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    ready.current = { promise, resolve };
  }
  const toldMissing = useRef<number | null>(null);
  const hashRef = useRef(hash);
  hashRef.current = hash;
  /** 이 화면이 마지막으로 주소에 쓴 #(아래 「처음 읽는 동안 바뀐 주소」에서 자기가 쓴 것을 빼려고) */
  const ownHash = useRef<string | null>(null);
  /** 처음 읽는 동안 밖에서 바뀐 주소(알림 링크 등) — 처음 읽기가 끝나면 그것으로 옮긴다 */
  const pendingHash = useRef<string | null>(null);
  const mountHash = useRef(hash);
  const setOwnHash = (h: string) => {
    ownHash.current = h;
    shell.setHash(SCREEN, h);
  };

  const info = enabledOf(ov);
  const list = info?.workspaces ?? [];
  const cur: WorkspaceRow | null = list.find((w) => w.id === sel) ?? null;
  const live = isLiveTurn(conv.turns.at(-1));

  const putConv = (c: Conv) => {
    convRef.current = c;
    setConvState(c);
  };
  const putSel = (id: number | null) => {
    selRef.current = id;
    setSelState(id);
  };
  const markBusy = (id: number, on: boolean) => {
    if (on) {
      busyRef.current.add(id);
    } else {
      busyRef.current.delete(id);
    }
    setBusyTurns(new Set(busyRef.current));
  };

  // ── 조회 ─────────────────────────────

  const loadThreads = async (): Promise<readonly WorkspaceThreadRow[] | null> => {
    const id = selRef.current;
    if (id === null) {
      return null;
    }
    const my = ++thSeq.current;
    let d: WorkspaceThreadRow[];
    try {
      d = await api.workspace.threads(id);
    } catch {
      return null;
    }
    if (id !== selRef.current) {
      return null;
    }
    if (my === thSeq.current) {
      setThreadsState(d);
    }
    return d;
  };

  /**
   * 고른 대화를 읽는다. 처음부터(`inc=false`)면 활동 로그를 새로, 아니면 조회 커서 뒤의 것만. 없는 대화(지워졌거나 다른 작업 공간의 것)면
   * 알리고 새 대화로 둔다.
   */
  const loadThread = async (inc: boolean): Promise<void> => {
    const id = convRef.current.thread;
    const ws = selRef.current;
    if (id === null || ws === null || (inc && fullPending.current !== null)) {
      return;
    }
    const my = ++convSeq.current;
    if (!inc) {
      fullPending.current = my;
    }
    let d: WorkspaceThread | null | undefined;
    try {
      d = await api.workspace.thread(id, inc ? convRef.current.lastEv : 0);
    } catch {
      d = undefined; // 연결 실패 — 다음 주기에
    }
    if (!inc && fullPending.current === my) {
      fullPending.current = null;
    }
    if (
      id !== convRef.current.thread ||
      ws !== selRef.current ||
      my < convApplied.current ||
      (inc && fullPending.current !== null) ||
      d === undefined
    ) {
      return; // 그 사이 다른 대화로 옮겼거나, 나중에 보낸 조회가 먼저 반영됐거나, 처음부터 읽는 중이다
    }
    if (d === null || d.workspaceId !== ws) {
      toast(`대화 #${id} 를 찾을 수 없습니다 — 새 대화로 엽니다.`, 'err');
      selectThread(null);
      return;
    }
    convApplied.current = my;
    const was = isLiveTurn(convRef.current.turns.at(-1));
    const next = mergeConv(convRef.current, d, inc, decided.current);
    putConv(next);
    let fresh = false;
    for (const p of next.pending) {
      if (!asked.current.has(p.id)) {
        asked.current.add(p.id);
        fresh = true;
        toast(`확인이 필요합니다 — ${p.tool}${p.summary ? `: ${cut(p.summary, 60)}` : ''}`, 'warn');
      }
    }
    if (fresh) {
      void loadOverview(); // 왼쪽 목록의 「확인 대기」 점을 바로 켠다
    }
    if (was && !isLiveTurn(next.turns.at(-1))) {
      // 방금 끝났다: 목록의 상태·파일 패널 갱신
      void loadOverview();
      void loadThreads();
      panelRef.current?.reload();
    }
  };

  const selectThread = (id: number | null) => {
    putConv(emptyConv(id));
    const ws = selRef.current;
    if (ws !== null) {
      writeText(KEYS.wsThreadPrefix + ws, id === null ? null : String(id));
    }
    setOwnHash(hashOf(ws, id));
    if (id !== null) {
      void loadThread(false).then(scrollBottom);
    }
    inputRef.current?.focus();
  };

  /** 작업 공간 선택. `threadId` 를 주지 않으면 실행 중인 대화 → 마지막으로 보던 대화 → 가장 최근 대화 순으로 연다. */
  const selectWs = async (id: number, threadId?: number | null): Promise<void> => {
    if (selRef.current !== id) {
      putSel(id);
      setThreadsState([]);
      putConv(emptyConv(null));
      setSidePop(false);
    }
    writeText(KEYS.wsSel, String(id));
    const rows = await loadThreads();
    if (id !== selRef.current) {
      return;
    }
    if (threadId !== undefined) {
      // 주소가 가리킨 대화: 최근 목록에 없어도 열어 본다(없으면 loadThread 가 알린다)
      if (threadId !== convRef.current.thread || !convRef.current.loaded) {
        selectThread(threadId);
      }
      return;
    }
    const w = enabledOf(ovRef.current)?.workspaces.find((x) => x.id === id);
    const t = w?.runningThread || Number(readText(KEYS.wsThreadPrefix + id)) || rows?.[0]?.id || null;
    selectThread(t !== null && (rows ?? []).some((x) => x.id === t) ? t : null);
  };

  const loadOverview = async (): Promise<void> => {
    const my = ++ovSeq.current;
    let d: WorkspaceOverview;
    try {
      d = await api.workspaces();
    } catch {
      return;
    }
    if (my !== ovSeq.current) {
      return;
    }
    ovRef.current = d;
    setOvState(d);
    if (!d.enabled) {
      ready.current?.resolve();
      return;
    }
    const all = d.workspaces;
    if (modelRef.current !== '' && !d.models.includes(modelRef.current)) {
      setModel(''); // 고를 수 없게 된 모델(저장해 둔 옛 값)
    }
    if (selRef.current !== null && !all.some((w) => w.id === selRef.current)) {
      // 고른 작업 공간이 사라졌다(다른 창에서 해제)
      putSel(null);
      setThreadsState([]);
      putConv(emptyConv(null));
      setOwnHash('');
      hashRef.current = ''; // 아래에서 옛 주소(#w=그 작업 공간)를 보고 「찾을 수 없습니다」를 띄우지 않게(다음 그리기 전이다)
    }
    if (selRef.current === null && all.length > 0) {
      const h = parseHash(hashRef.current);
      const pick = pickWorkspace(all, h.w, Number(readText(KEYS.wsSel)) || null);
      if (pick.missing !== null && toldMissing.current !== pick.missing) {
        toldMissing.current = pick.missing;
        toast(`작업 공간 #${pick.missing} 을(를) 찾을 수 없습니다.`, 'err');
      }
      if (pick.id !== null) {
        await selectWs(pick.id, pick.id === h.w && h.t !== null ? h.t : undefined);
      }
    }
    ready.current?.resolve();
  };

  /** 등록을 해제한 작업 공간을 잊는다. */
  const forget = (id: number) => {
    writeText(KEYS.wsThreadPrefix + id, null);
    if (selRef.current === id) {
      putSel(null);
      setThreadsState([]);
      putConv(emptyConv(null));
      setOwnHash('');
    }
    void loadOverview();
  };

  const loadProjects = async () => {
    const seq = ++projSeq.current;
    try {
      const d = await api.projects.list();
      if (seq === projSeq.current && Array.isArray(d?.projects)) {
        setProjects(d.projects.map((p) => p.path));
      }
    } catch {
      // 이전 목록 그대로(대상 프로젝트가 없으면 「이슈로 등록」이 숨을 뿐)
    }
  };

  return {
    ov,
    ovRef,
    info,
    list,
    cur,
    sel,
    selRef,
    threads,
    conv,
    convRef,
    live,
    projects,
    busyTurns,
    busyRef,
    decided,
    fullPending,
    firstLoaded,
    ready,
    toldMissing,
    ownHash,
    pendingHash,
    mountHash,
    putConv,
    markBusy,
    setOwnHash,
    loadThreads,
    loadThread,
    selectThread,
    selectWs,
    loadOverview,
    loadProjects,
    forget,
  };
}
export type Conversation = ReturnType<typeof useConversation>;
