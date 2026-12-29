import './agent.css';
import './plan.css';

import type { IssueSessionView } from '@api/agent.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import type { CSSProperties } from 'react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useAsleep } from '../../lib/awake.tsx';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import type { ScreenProps } from '../../shell/screen-views.tsx';
import { shell } from '../../shell/shell.ts';
import { ListTree, Plus, Refresh } from '../../ui/icons.tsx';
import { SplitBody } from '../../ui/SplitBody.tsx';
import { toast } from '../../ui/toast.tsx';
import { Detail, type DetailActions, type Tab } from './Detail.tsx';
import { EMPTY_DRAFT, NewTask } from './NewTask.tsx';
import { PlanDetail } from './PlanDetail.tsx';
import { ProjectBar } from './ProjectBar.tsx';
import { TaskItem } from './TaskItem.tsx';
import { SCREEN, useAgentSessions } from './use-agent-sessions.ts';
import { usePlan } from './use-plan.ts';
import { buildTasks, FONT_SCALES, fontIndex, parseHash, projectChips, refSession, type Task, workspaceDraft } from './view.ts';

/**
 * 작업 화면: 위쪽 프로젝트 줄, 왼쪽 작업 목록(확인할 일·진행 중·끝난 작업), 오른쪽 고른 것. 작업은 계획이거나 GitHub 이슈 하나다.
 * 오른쪽에 보이는 것은 주소가 정한다.
 * - `#s=<세션 id>`: 이슈 세션(단계 막대·설계안이나 변경 내용·확인 카드·기록). 계획에서 온 이슈면 그 계획의 이슈 카드 줄이 함께 보인다.
 *   알림 링크의 `#ref=<owner/repo#번호>` 는 목록에서 그 이슈의 세션으로 푼다(없으면 목록을 한 번 더 읽고, 그래도 없으면 알린다).
 * - `#p=<계획 id>`: 목표와 계획(이슈 나눈 것의 수정과 승인·일시정지·건너뛰기·닫기). 옛 주소 `/plan#p=…` 도 여기로 온다.
 * - `#new`: 새 작업. 작업이 하나도 없으면 주소 없이도 보인다.
 *
 * 목록은 15초마다 읽는다(가려지면 쉰다).
 * - 고른 세션은 목록의 상태·고친 시각이 바뀔 때만 이벤트 증분(`afterId`)으로 다시 읽는다
 *   (끝난 세션이 다시 시작됐으면 처음부터 — 서버가 앞 회차의 이벤트를 지운다. 목록 조회와 증분 조회 어느 쪽이 먼저 알아채도).
 * - 실시간 이벤트(SSE)는 보이는 동안만: 고른 세션의 것은 로그에 붙이고(상태·오류·답변이면 다시 읽기, 상태면 토스트),
 *   다른 이슈 세션의 상태 변화는 목록만 다시 읽는다. 다시 연결되면(다시 보일 때 포함) 놓친 것을 읽는다.
 * - 대상 프로젝트는 처음 한 번 + 다시 보일 때·변경 신호 때 다시 읽는다(T-034 — 실패하면 이전 목록 유지).
 * - 보기 설정: 글자 크기(본문 `--pz`)·집중 보기(Alt+W — 목록·진행 단계를 접는다), 둘 다 브라우저에 기억한다.
 */
/** 작업 공간 입력칸에 이 세션의 기록을 넘겨준다(작업 공간 화면이 넣고, 보내는 것은 사용자). */
function toWorkspace(s: IssueSessionView): void {
  const d = workspaceDraft(s);
  try {
    localStorage.setItem(KEYS.wsDraft, JSON.stringify({ text: d.text, from: d.from, at: Date.now() }));
  } catch {
    toast('전달할 내용을 저장하지 못했습니다', 'err');
    return;
  }
  shell.go(appUrl('/workspace'));
}

export function Agent({ hash }: ScreenProps) {
  const [projFilter, setProjFilterState] = useState(() => readText(KEYS.agentProjFilter) ?? '');
  const { overview, plans, ovRef, projects, setProjects, loadProjects, selId, data, detailRef, selectSession, onSelect, loadOverview } =
    useAgentSessions(hash, projFilter);
  /** 고른 기록과 그 세션(세션을 바꾸면 그 세션의 본문부터 보인다) */
  const [picked, setPicked] = useState<{ readonly id: number; readonly tab: Tab } | null>(null);
  const [fz, setFzState] = useState(() => fontIndex(readText(KEYS.agentFontSize)));
  const [focus, setFocusState] = useState(() => readText(KEYS.agentFocus) === '1');
  const focusRef = useRef(focus);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [doneOpen, setDoneOpen] = useState(false);
  const [scanning, setScanning] = useState(false);

  // ── 보기 설정 ─────────────────────────────
  const setFz = (i: number) => {
    const v = Math.max(0, Math.min(FONT_SCALES.length - 1, i));
    setFzState(v);
    writeText(KEYS.agentFontSize, String(v));
  };
  const toggleFocus = () => {
    const on = !focusRef.current;
    focusRef.current = on;
    setFocusState(on);
    writeText(KEYS.agentFocus, on ? '1' : '');
  };
  const toggleFocusRef = useRef(toggleFocus);
  toggleFocusRef.current = toggleFocus;
  const asleep = useAsleep();
  useEffect(() => {
    if (asleep) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key.toLowerCase() === 'w' || e.code === 'KeyW')) {
        e.preventDefault();
        toggleFocusRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [asleep]);

  // ── 목록 위 버튼 ─────────────────────────────
  const scan = async () => {
    if (scanning) {
      return;
    }
    setScanning(true);
    try {
      const r = await api.issues.command('스캔');
      toast((r.result || '').split('\n')[0] ?? '', 'ok');
    } catch (e) {
      toast(`이슈를 가져오지 못했습니다: ${errorText(e)}`, 'err');
    }
    setScanning(false);
    void loadOverview();
  };
  const setProjFilter = (p: string) => {
    setProjFilterState(p);
    writeText(KEYS.agentProjFilter, p);
  };

  // 본문의 버튼이 부르는 것: 한 번 만든 함수가 지금의 함수를 부른다
  const actionsRef = useRef({ loadOverview });
  actionsRef.current = { loadOverview };
  const actions: DetailActions = useMemo(
    () => ({
      reloadOverview: () => actionsRef.current.loadOverview(),
      onWorkspace: toWorkspace,
    }),
    [],
  );

  // ── 무엇을 보이나 ─────────────────────────────
  const planRows = useMemo(() => plans?.plans ?? [], [plans]);
  const tasks = useMemo(() => (overview === null ? [] : buildTasks(overview, planRows)), [overview, planRows]);
  const chips = useMemo(() => projectChips(projects, tasks, projFilter), [projects, tasks, projFilter]);
  const shown = chips.value === '' ? tasks : tasks.filter((t) => t.project === chips.value);
  const target = parseHash(hash);
  const view =
    target?.kind === 'plan'
      ? 'plan'
      : target?.kind === 'new' || (overview !== null && tasks.length === 0 && selId === null)
        ? 'new'
        : 'session';
  const planOf = (id: number | null) => (id === null ? undefined : planRows.find((p) => p.sessionIds.includes(id)));
  const planId = target?.kind === 'plan' ? target.id : view === 'session' ? (planOf(selId)?.id ?? null) : null;
  const plan = usePlan(planId, planRows);
  const selKey = view === 'new' ? null : planId !== null && tasks.some((t) => t.key === `p${planId}`) ? `p${planId}` : `s${selId}`;
  const ready = data !== null && data.id === selId;

  // 링크로 다른 프로젝트의 작업을 열었으면 프로젝트 줄도 그리로 옮긴다
  const selProject = tasks.find((t) => t.key === selKey)?.project ?? null;
  useEffect(() => {
    if (selProject !== null && chips.value !== '' && selProject !== chips.value) {
      setProjFilter(selProject);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 보는 작업이 바뀔 때만(프로젝트를 고를 때는 `pickProject` 가 작업을 옮긴다)
  }, [selProject]);

  const openPlan = (id: number) => shell.setHash(SCREEN, `#p=${id}`);
  const openNew = () => shell.setHash(SCREEN, '#new');
  const openTask = useCallback(
    (t: Task) => (t.open.kind === 'session' ? onSelect(t.open.id) : shell.setHash(SCREEN, `#p=${t.open.id}`)),
    [onSelect],
  );
  /** 프로젝트를 고르면 보던 작업이 그 프로젝트의 것이 아닐 때 그 프로젝트의 맨 위 작업을 연다(없으면 새 작업) */
  const pickProject = (p: string) => {
    setProjFilter(p);
    if (p !== '') {
      setDraft((d) => ({ ...d, project: p }));
    }
    if (p === '' || view === 'new' || selProject === p) {
      return;
    }
    const first = tasks.find((t) => t.project === p);
    if (first === undefined) {
      openNew();
    } else {
      openTask(first);
    }
  };
  const onStarted = async (ref: string) => {
    await loadOverview();
    const id = refSession(ref, ovRef.current?.sessions ?? []);
    if (id !== null) {
      selectSession(id);
    }
  };

  const groups = [
    { id: 'ask', name: '확인할 일' },
    { id: 'run', name: '진행 중' },
  ] as const;
  const done = shown.filter((t) => t.group === 'done');
  const failed = done.filter((t) => t.failed).length;
  const rows = (list: readonly Task[]) =>
    list.map((t) => (
      <TaskItem
        key={t.key}
        t={t}
        model={overview?.running[String(t.sessionId)]?.model ?? null}
        selected={t.key === selKey}
        showProject={chips.chips.length > 0 && chips.value === ''}
        onOpen={openTask}
      />
    ));
  const focused = focus && view === 'session';
  return (
    <>
      {focused ? null : <ProjectBar view={chips} onPick={pickProject} />}
      <SplitBody storageKey={SCREEN} def={320} className={`scr-agent${focused ? ' focus' : ''}`}>
        <aside className="panel-card sidebar">
          <div className="cmdbtns">
            <button type="button" className="btn primary" id="btnNew" onClick={openNew}>
              <Plus />새 작업
            </button>
            <button
              type="button"
              className="btn"
              id="btnScan"
              disabled={scanning}
              onClick={() => void scan()}
              title="라벨이 붙은 이슈는 자동으로 가져옵니다. 누르면 지금 바로 확인합니다"
              aria-label="이슈 지금 가져오기"
            >
              <Refresh />
            </button>
          </div>
          <div className="slist" id="slist">
            {overview === null ? (
              <>
                <div className="skel" />
                <div className="skel" style={{ width: '70%' }} />
                <div className="skel" style={{ width: '85%' }} />
              </>
            ) : (
              <>
                {groups.map((g) => {
                  const list = shown.filter((t) => t.group === g.id);
                  return list.length === 0 ? null : (
                    <Fragment key={g.id}>
                      <h2>
                        {g.name} <span id={`n-${g.id}`}>{list.length}</span>
                      </h2>
                      {rows(list)}
                    </Fragment>
                  );
                })}
                {shown.length === done.length ? <div className="md-empty">진행 중인 작업이 없습니다.</div> : null}
                {done.length > 0 ? (
                  <button type="button" className="more" id="btnDone" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
                    끝난 작업 {done.length}개 {doneOpen ? '접기' : '보기'}
                    {failed > 0 ? ` (실패 ${failed}개)` : ''}
                  </button>
                ) : null}
                {doneOpen ? rows(done) : null}
              </>
            )}
            <a className="more" href={appUrl('/research')}>
              조사 기록 보기
            </a>
          </div>
        </aside>
        <main className="panel-card content" style={{ '--pz': FONT_SCALES[fz] } as CSSProperties}>
          {view === 'new' ? (
            <NewTask
              draft={draft}
              setDraft={setDraft}
              enabled={overview === null || overview.enabled || plans?.enabled === true}
              canSplit={plans?.enabled ?? true}
              projects={projects}
              projFilter={chips.value}
              loadProjects={loadProjects}
              onTargets={setProjects}
              reloadOverview={loadOverview}
              onPlan={openPlan}
              onSession={selectSession}
              onStarted={(ref) => void onStarted(ref)}
            />
          ) : view === 'plan' ? (
            plan.data !== null ? (
              <PlanDetail
                key={plan.data.id}
                plan={plan.data}
                reload={async () => {
                  await Promise.all([plan.reload(), loadOverview()]);
                }}
              />
            ) : plan.missing ? (
              <div className="empty">
                <div className="art">
                  <ListTree size={30} />
                </div>
                <h3>계획 #{planId}을 찾을 수 없습니다</h3>
              </div>
            ) : (
              <div className="skel" />
            )
          ) : data === null ? (
            <div className="skel" />
          ) : (
            <div className="detail" ref={detailRef}>
              <Detail
                data={data}
                plan={plan.data !== null && plan.data.issues.some((i) => i.session?.id === data.id) ? plan.data : null}
                onSession={onSelect}
                ready={ready}
                overview={overview}
                tab={picked !== null && picked.id === data.id ? picked.tab : null}
                setTab={(t) => setPicked(t === null ? null : { id: data.id, tab: t })}
                fz={fz}
                setFz={setFz}
                focus={focus}
                toggleFocus={toggleFocus}
                actions={actions}
              />
            </div>
          )}
        </main>
      </SplitBody>
    </>
  );
}
