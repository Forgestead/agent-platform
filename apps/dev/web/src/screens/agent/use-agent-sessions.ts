import type { AgentOverview, AgentSessionDetail } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';
import type { PlanList } from '@api/plan.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { useRefresh } from '../../lib/changes.ts';
import { useAgentStream } from '../../lib/stream.ts';
import { shell } from '../../shell/shell.ts';
import { toast } from '../../ui/toast.tsx';
import {
  addLiveEvent,
  buildTasks,
  hashSession,
  incrementalVerdict,
  ISSUE_EVENT_MAX,
  mergeSession,
  parseHash,
  refSession,
  reloadNeed,
  repoName,
  type SessionData,
  stateName,
} from './view.ts';

export const SCREEN = 'agent';
const OVERVIEW_LIMIT = 80;
/** 한 번에 읽는 이벤트 수(서버 상한과 같다). 가득 차면 이어서 읽는다 */
const EVENT_LIMIT = 2000;
/** 한 번 고를 때 이어서 읽는 쪽 수의 상한(세션 하나에 이벤트 2만 개까지) */
const MAX_PAGES = 10;
/** 상태 이벤트 뒤 다시 읽기까지(서버가 기록을 마칠 틈) */
const RELOAD_DELAY_MS = 500;

/** 알림 링크(`#ref=`)의 이슈가 목록에 없다 — 아무 일도 없는 것처럼 보이지 않게 알린다(목록은 최근 세션만 받는다). */
function refMissing(ref: string): void {
  toast(`${ref}의 세션이 최근 ${OVERVIEW_LIMIT}개 목록에 없습니다.`, 'err');
}

/**
 * 세션 목록과 고른 세션의 상태, 조회, 실시간 이벤트(규칙은 `Agent.tsx` 의 설명).
 * 늦게 온 옛 응답은 순번으로 버린다.
 */
export function useAgentSessions(hash: string, projFilter: string) {
  const [overview, setOverview] = useState<AgentOverview | null>(null);
  const ovRef = useRef<AgentOverview | null>(null);
  const [plans, setPlans] = useState<PlanList | null>(null);
  const plansRef = useRef<PlanList | null>(null);
  const filterRef = useRef(projFilter);
  filterRef.current = projFilter;
  const ovSeq = useRef(0);
  const ovApplied = useRef(0);
  const [projects, setProjectsState] = useState<readonly string[]>([]);
  const projSeq = useRef(0);
  const [selId, setSelId] = useState<number | null>(null);
  const selRef = useRef<number | null>(null);
  const [data, setDataState] = useState<SessionData | null>(null);
  const dataRef = useRef<SessionData | null>(null);
  const hashRef = useRef(hash);
  hashRef.current = hash;
  /** 세션 조회 순번: 겹친 조회 중 늦게 온 옛 응답이 새 응답을 덮지 않게 */
  const loadSeq = useRef(0);
  const appliedSeq = useRef(0);
  /**
   * 처음부터 읽는 중인 조회(세션·순번). 그동안은 같은 세션의 증분 조회를 보내지 않고 받은 증분 응답도 버린다 — 처음부터 읽은 결과가
   * 늦게 오면 순번 확인에 걸려 버려지므로. 순번으로 표시해 두어 앞서 보낸 조회가 끝나도 뒤에 보낸 조회의 표시를 지우지 않는다.
   */
  const fullLoading = useRef<{ readonly id: number; readonly seq: number } | null>(null);
  /** 주소의 `#ref=` 가 그때 가진 목록에 없던 이슈(다음 목록 조회 — 순번 `seq` 이후 — 에서 한 번 더 찾는다) */
  const pendingRef = useRef<{ readonly ref: string; readonly seq: number } | null>(null);
  /** 못 읽어 알린 세션(같은 세션을 다시 시도할 때마다 알리지 않게) */
  const failedId = useRef<number | null>(null);
  // 세션 바꿔 끼우기: 옛 내용을 둔 채 흐리게(swap-out), 새 내용이 오면 목록에서 움직인 방향으로 밀어 넣는다(swap-in)
  const detailRef = useRef<HTMLDivElement>(null);
  const swapDir = useRef(0);
  const [swapN, setSwapN] = useState(0);
  const connected = useRef(false);
  const otherTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const putData = (d: SessionData | null) => {
    dataRef.current = d;
    setDataState(d);
  };
  const setProjects = (p: readonly string[]) => {
    setProjectsState(p);
  };

  /** 대상 프로젝트를 다시 읽는다. 실패하면 이전 목록을 그대로 둔다(빈 목록으로 바꾸면 「대상 프로젝트가 없습니다」가 잘못 뜬다). */
  const loadProjects = async (): Promise<boolean> => {
    const seq = ++projSeq.current;
    try {
      const d = await api.projects.list();
      if (seq !== projSeq.current || !Array.isArray(d?.projects)) {
        return false;
      }
      setProjects(d.projects.map((p) => p.path));
      return true;
    } catch {
      return false;
    }
  };

  /**
   * 고른 세션을 읽는다. `full` 이거나 처음 읽는 세션이면 처음부터, 아니면 조회 커서 뒤의 이벤트만.
   * 처음부터 읽은 뒤에는 그동안 생긴 이벤트를 한 번 더 증분으로 메운다(`catchUp` — 그 조회는 다시 메우지 않는다).
   * 한 번에 받은 이벤트가 상한만큼이면 다음 쪽을 이어서 읽는다(`page` — 커서가 나아갈 때만, `MAX_PAGES` 까지).
   */
  const loadDetail = async (full: boolean, catchUp = true, page = 0): Promise<void> => {
    const id = selRef.current;
    if (id === null) {
      return;
    }
    if (!full && fullLoading.current?.id === id) {
      return; // 처음부터 읽는 중이다 — 그 조회가 끝나면 스스로 메운다(연결 직후·상태 이벤트 뒤의 증분 요청이 그 결과를 밀어내지 않게)
    }
    const my = ++loadSeq.current;
    const prev = dataRef.current;
    const fresh = full || prev === null || prev.id !== id;
    const after = fresh ? 0 : prev.lastEventId;
    if (fresh) {
      fullLoading.current = { id, seq: my };
    }
    let d: AgentSessionDetail | null;
    try {
      d = await api.agent.session(id, after, EVENT_LIMIT);
    } catch {
      d = null;
    }
    if (fresh && fullLoading.current?.seq === my) {
      fullLoading.current = null;
    }
    if (id !== selRef.current || my < appliedSeq.current) {
      return; // 그 사이 다른 세션으로 옮겼거나, 나중에 보낸 조회가 먼저 반영됐다
    }
    const shown = dataRef.current;
    if (!fresh && d !== null && d.session !== null && shown !== null && shown.id === id) {
      const v = incrementalVerdict(shown.session, d.session, fullLoading.current?.id === id);
      if (v === 'drop') {
        return;
      }
      if (v === 'full') {
        void loadDetail(true); // 끝난 세션이 다시 시작됐다 — 앞 회차의 이벤트와 합치지 않는다
        return;
      }
    }
    if (d === null) {
      detailRef.current?.classList.remove('swap-out');
      if (dataRef.current?.id !== id && failedId.current !== id) {
        // 고른 세션을 못 읽었다 — 앞 세션이 남아 있으면 조작이 모두 막히므로 알린다(목록 조회가 다시 시도한다)
        failedId.current = id;
        toast(`세션 #${id}를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다.`, 'err');
      }
      return;
    }
    appliedSeq.current = my;
    failedId.current = null;
    if (d.session === null) {
      // 없는 세션(주소가 가리킨 세션이 지워졌다): 대표 세션이나 맨 위로
      detailRef.current?.classList.remove('swap-out');
      selRef.current = null;
      setSelId(null);
      putData(null);
      if (!elsewhere()) {
        shell.setHash(SCREEN, '');
        openFirst(id);
      }
      return;
    }
    const merged = mergeSession(dataRef.current, id, d.session, d.events, fresh, d.reviews);
    putData(merged);
    if (swapDir.current !== 0) {
      setSwapN((n) => n + 1);
    }
    if (d.events.length >= EVENT_LIMIT && merged.lastEventId > after && page + 1 < MAX_PAGES) {
      void loadDetail(false, false, page + 1);
    } else if (fresh && catchUp) {
      // 처음부터 읽는 동안 생긴 이벤트(아직 이 세션으로 알아보지 못해 실시간으로 받지 못한 것)를 한 번 메운다
      void loadDetail(false, false);
    }
  };

  /** 세션이 아닌 것(계획, 새 작업)을 보고 있다. 이때는 세션을 스스로 고르지 않는다 */
  const elsewhere = (): boolean => {
    const kind = parseHash(hashRef.current)?.kind;
    return kind === 'plan' || kind === 'new';
  };
  /** 주소가 가리키는 것이 없을 때 여는 작업: 고른 프로젝트의 맨 위(확인할 일이 먼저). `gone` 은 열어 보니 없던 세션 */
  const openFirst = (gone: number | null) => {
    const ov = ovRef.current;
    if (ov === null) {
      return;
    }
    const all = buildTasks(ov, plansRef.current?.plans ?? []).filter((t) => t.sessionId === null || t.sessionId !== gone);
    const first = all.find((t) => t.project === filterRef.current) ?? all[0];
    if (first?.open.kind === 'session') {
      selectSession(first.open.id);
    } else if (first !== undefined) {
      shell.setHash(SCREEN, `#p=${first.open.id}`);
    }
  };

  const selectSession = (id: number) => {
    if (selRef.current !== id) {
      const list = ovRef.current?.sessions ?? [];
      const from = list.findIndex((s) => s.id === selRef.current);
      const to = list.findIndex((s) => s.id === id);
      swapDir.current = from >= 0 && to >= 0 && to < from ? -1 : 1;
      const el = detailRef.current;
      if (selRef.current !== null && el !== null) {
        el.classList.remove('swap-in');
        el.classList.add('swap-out');
      }
      selRef.current = id;
      setSelId(id);
    }
    // 같은 세션이어도 계획이나 새 작업을 보다가 돌아왔을 수 있다
    shell.setHash(SCREEN, `#s=${id}`);
    void loadDetail(true);
  };

  // 목록 줄에는 한 번 만든 함수를 넘긴다(바뀐 줄만 다시 그리게)
  const selectRef = useRef(selectSession);
  selectRef.current = selectSession;
  const onSelect = useCallback((id: number) => selectRef.current(id), []);

  useLayoutEffect(() => {
    const el = detailRef.current;
    if (swapN === 0 || el === null) {
      return;
    }
    el.classList.remove('swap-out', 'swap-in');
    el.style.setProperty('--dy', swapDir.current < 0 ? '-12px' : '12px');
    void el.offsetWidth; // 같은 애니메이션을 다시 시작시키기 위한 강제 재계산
    el.classList.add('swap-in');
    swapDir.current = 0;
  }, [swapN]);

  const loadOverview = async () => {
    const my = ++ovSeq.current;
    // 계획을 읽지 못하면 앞의 것을 그대로 둔다
    const [ov, pl] = await Promise.allSettled([api.agentOverview(OVERVIEW_LIMIT), api.plans.list()]);
    if (ov.status === 'rejected') {
      return;
    }
    const d = ov.value;
    if (my < ovApplied.current) {
      return; // 나중에 보낸 조회가 먼저 반영됐다
    }
    ovApplied.current = my;
    ovRef.current = d;
    setOverview(d);
    if (pl.status === 'fulfilled') {
      plansRef.current = pl.value;
      setPlans(pl.value);
    }
    const sel = selRef.current;
    const target = parseHash(hashRef.current);
    if (sel === null) {
      pendingRef.current = null;
      if (target?.kind === 'ref' && refSession(target.ref, d.sessions) === null) {
        refMissing(target.ref);
      }
      if (elsewhere()) {
        return;
      }
      const pick = hashSession(hashRef.current, d.sessions);
      if (pick !== null) {
        selectSession(pick);
      } else {
        openFirst(null);
      }
      return;
    }
    const pend = pendingRef.current;
    if (pend !== null && my >= pend.seq) {
      // 알림 링크가 가리킨 이슈를 그때는 목록에서 찾지 못했다 — 새로 받은 목록에서 한 번 더
      pendingRef.current = null;
      const found = target?.kind === 'ref' && target.ref === pend.ref ? refSession(pend.ref, d.sessions) : null;
      if (found !== null && found !== sel) {
        selectSession(found);
        return;
      }
      if (found === null && target?.kind === 'ref' && target.ref === pend.ref) {
        refMissing(pend.ref);
      }
    }
    const cur = dataRef.current;
    if (cur?.id !== sel) {
      // 고른 세션을 아직 못 읽었다(앞 조회 실패) — 읽는 중이 아니면 다시
      if (fullLoading.current?.id !== sel) {
        void loadDetail(true);
      }
      return;
    }
    const row = d.sessions.find((s) => s.id === sel);
    const need = row === undefined ? 'none' : reloadNeed(cur.session, row);
    if (need !== 'none') {
      void loadDetail(need === 'full');
    }
  };

  useEffect(() => {
    void loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 한 번
  }, []);
  // 다른 탭에서 대상 프로젝트를 바꿨을 수 있다(T-034): 다시 보일 때·변경 신호를 받을 때 다시 읽는다
  useRefresh(['projects'], loadProjects);
  useEvery(loadOverview, 15_000);

  // 주소의 # 가 바뀌면(알림 링크·뒤로 가기·홈의 링크) 그 세션으로. 처음에는 목록을 받은 뒤 고른다(loadOverview)
  useEffect(() => {
    const ov = ovRef.current;
    if (ov === null) {
      return;
    }
    const h = hashSession(hash, ov.sessions);
    if (h !== null) {
      pendingRef.current = null;
      if (h !== selRef.current) {
        selectSession(h);
      }
      return;
    }
    const t = parseHash(hash);
    if (t?.kind === 'ref') {
      // 가진 목록에 없다(목록을 받은 뒤 생긴 세션일 수 있다) — 지금 목록을 다시 읽어 한 번 더 찾는다
      pendingRef.current = { ref: t.ref, seq: ovSeq.current + 1 };
      void loadOverview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소가 바뀔 때만
  }, [hash]);

  const onEvent = (e: IssueEventView) => {
    if (e.sessionId >= ISSUE_EVENT_MAX) {
      return; // 리서치·플랫폼 관리·작업 공간의 이벤트
    }
    if (e.sessionId === selRef.current) {
      const cur = dataRef.current;
      if (cur !== null && cur.id === e.sessionId) {
        const next = addLiveEvent(cur, e);
        if (next !== cur) {
          putData(next);
        }
      }
      if (e.kind === 'STATE' || e.kind === 'ERROR' || e.kind === 'REPLY') {
        setTimeout(() => {
          void loadOverview();
          void loadDetail(false);
        }, RELOAD_DELAY_MS);
      }
      if (e.kind === 'STATE') {
        const s = cur?.id === e.sessionId ? cur.session : null;
        const ref = s !== null ? `${repoName(s.projectPath)}#${s.issueNumber} · ` : '';
        toast(
          `${ref}${e.detail ? stateName(e.detail) : (e.message ?? '')}`,
          e.detail === 'FAILED' ? 'err' : e.detail === 'DONE' ? 'ok' : '',
        );
      }
    } else if ((e.kind === 'STATE' || e.kind === 'INFO') && otherTimer.current === null) {
      // 다른 이슈 세션의 변화: 목록만(몰려와도 한 번)
      otherTimer.current = setTimeout(() => {
        otherTimer.current = null;
        void loadOverview();
      }, RELOAD_DELAY_MS);
    }
  };
  // 연결되면(다시 보일 때 포함) 끊긴 동안·연결 전에 놓친 이벤트를 읽는다(증분 — 조회 커서부터). 목록은 다시 연결될 때만
  const onOpen = () => {
    if (connected.current) {
      void loadOverview();
    }
    void loadDetail(false);
    connected.current = true;
  };
  useAgentStream(SCREEN, onEvent, onOpen);

  return { overview, plans, ovRef, projects, setProjects, loadProjects, selId, data, detailRef, selectSession, onSelect, loadOverview };
}
