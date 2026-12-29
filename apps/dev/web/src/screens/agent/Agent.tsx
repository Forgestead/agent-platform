import './agent.css';

import type { IssueSessionView } from '@api/agent.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import type { CSSProperties } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useAsleep } from '../../lib/awake.tsx';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import type { ScreenProps } from '../../shell/screen-views.tsx';
import { shell } from '../../shell/shell.ts';
import { Clock, Plus, Refresh, Search } from '../../ui/icons.tsx';
import { SplitBody } from '../../ui/SplitBody.tsx';
import { toast } from '../../ui/toast.tsx';
import { Detail, type DetailActions, type Tab } from './Detail.tsx';
import { IssueListDialog } from './IssueList.tsx';
import { NewIssueDialog } from './NewIssue.tsx';
import { SessionItem } from './SessionItem.tsx';
import { SCREEN, useAgentSessions } from './use-agent-sessions.ts';
import { filterChoices, FONT_SCALES, fontIndex, repoName, workspaceDraft } from './view.ts';

/**
 * 에이전트 화면(옛 `agent.html`): 왼쪽 이슈 세션 목록(프로젝트 거르기·새 이슈·이슈 목록·가져오기), 오른쪽 고른 세션
 * (단계 막대·설계안이나 변경 내용·확인 카드·기록).
 * 주소 `#s=<세션 id>` 가 고른 세션이고, 알림 링크의 `#ref=<owner/repo#번호>` 는 목록에서 그 이슈의 세션으로 푼다
 * (가진 목록에 없으면 목록을 다시 읽어 한 번 더 찾고, 그래도 없으면 알린다).
 *
 * - 목록 15초마다(가려지면 쉰다). 고른 세션은 목록의 상태·고친 시각이 바뀔 때만 이벤트 증분(`afterId`)으로 다시 읽는다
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
  const { overview, projects, projRef, setProjects, loadProjects, selId, data, detailRef, selectSession, onSelect, loadOverview } =
    useAgentSessions(hash);
  const [projFilter, setProjFilterState] = useState(() => readText(KEYS.agentProjFilter) ?? '');
  /** 고른 기록과 그 세션(세션을 바꾸면 그 세션의 본문부터 보인다) */
  const [picked, setPicked] = useState<{ readonly id: number; readonly tab: Tab } | null>(null);
  const [fz, setFzState] = useState(() => fontIndex(readText(KEYS.agentFontSize)));
  const [focus, setFocusState] = useState(() => readText(KEYS.agentFocus) === '1');
  const focusRef = useRef(focus);
  const [ilOpen, setIlOpen] = useState(false);
  /** 새 이슈 창을 여는 신호(열 때마다 1씩) */
  const [niOpen, setNiOpen] = useState(0);
  const niBusy = useRef(false);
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
  const openNewIssue = async () => {
    if (niBusy.current) {
      return;
    }
    niBusy.current = true;
    try {
      await loadProjects(); // 열 때 먼저 다시 읽는다(실패하면 이전 목록)
    } finally {
      niBusy.current = false;
    }
    if (projRef.current.length === 0) {
      toast('대상 프로젝트가 없습니다. 설정에서 먼저 등록해 주세요.', 'err');
      return;
    }
    setNiOpen((n) => n + 1);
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

  const sessions = overview?.sessions ?? [];
  const filter = filterChoices(projects, sessions, projFilter);
  const shown = filter.value ? sessions.filter((s) => s.projectPath === filter.value) : sessions;
  const ready = data !== null && data.id === selId;
  return (
    <SplitBody storageKey={SCREEN} def={340} className={`scr-agent${focus ? ' focus' : ''}`}>
      <aside className="panel-card sidebar">
        <div className="cmdbtns">
          <button type="button" className="btn sm" id="btnNew" onClick={() => void openNewIssue()} title="GitHub 이슈를 여기서 등록합니다">
            <Plus />새 이슈
          </button>
          <button
            type="button"
            className="btn sm"
            id="btnList"
            onClick={() => setIlOpen(true)}
            title="GitHub에 열려 있는 이슈를 보고 골라서 시작합니다(라벨이 없어도, 중단된 이슈 다시 시작도)"
          >
            <Search />
            이슈 목록
          </button>
          <button
            type="button"
            className="btn sm"
            id="btnScan"
            disabled={scanning}
            onClick={() => void scan()}
            title="라벨 이슈를 지금 바로 가져옵니다(평소에는 2분마다 자동)"
          >
            <Refresh />
            가져오기
          </button>
        </div>
        <div className="sec">
          <span>
            세션
            <span className="n" id="scount">
              {sessions.length}
            </span>
          </span>
          {filter.show ? (
            <select
              className={`in pfsel ${filter.value ? 'on' : ''}`}
              id="pfilter"
              title="프로젝트로 필터"
              value={filter.value}
              onChange={(e) => setProjFilter(e.target.value)}
            >
              {filter.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div className="slist" id="slist">
          {overview === null ? (
            <>
              <div className="skel" />
              <div className="skel" style={{ width: '70%' }} />
              <div className="skel" style={{ width: '85%' }} />
            </>
          ) : sessions.length === 0 ? (
            <div className="md-empty">
              세션이 없습니다.
              <br />
              라벨 <code>ai-fix</code> 이슈가 등록되면 자동으로 나타납니다.
            </div>
          ) : shown.length === 0 ? (
            <div className="md-empty">{repoName(filter.value)} 프로젝트의 세션이 없습니다.</div>
          ) : (
            shown.map((s) => (
              <SessionItem
                key={s.id}
                s={s}
                model={overview.running[String(s.id)]?.model ?? null}
                selected={s.id === selId}
                onSelect={onSelect}
              />
            ))
          )}
        </div>
      </aside>
      <main className="panel-card content" style={{ '--pz': FONT_SCALES[fz] } as CSSProperties}>
        {data === null ? (
          <div className="empty">
            <div className="art">
              <Clock size={30} />
            </div>
            <h3>세션을 선택하세요</h3>
            <p>왼쪽 목록에서 이슈를 선택하면 진행 단계, 실시간 활동, 설계안과 변경 내용을 볼 수 있습니다.</p>
          </div>
        ) : (
          <div className="detail" ref={detailRef}>
            <Detail
              data={data}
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
      <IssueListDialog
        open={ilOpen}
        projects={projects}
        projFilter={filter.value}
        onClose={() => setIlOpen(false)}
        onTargets={setProjects}
        onGoto={(id) => {
          setIlOpen(false);
          selectSession(id);
        }}
        reloadOverview={() => void loadOverview()}
      />
      <NewIssueDialog signal={niOpen} projects={projects} projFilter={filter.value} reloadOverview={() => void loadOverview()} />
    </SplitBody>
  );
}
