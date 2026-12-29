import type { AgentOverview, IssueSessionView } from '@api/agent.ts';
import type { PlanView } from '@api/plan.ts';
import { answersText } from '@forgestead/ui/design/brief.ts';
import { useMemo, useRef, useState } from 'react';

import { Warn } from '../../ui/icons.tsx';
import { ActivityLog } from '../research/ActivityLog.tsx';
import { type LogFilter, logVisible } from '../research/view.ts';
import { AbortButton, ActionCard } from './ActionCard.tsx';
import { DesignBody, type Picks, ResultBody } from './Body.tsx';
import { ChatPane } from './Chat.tsx';
import { CodeThreads, useCodeThreads } from './CodeThreads.tsx';
import { DiffPane } from './Diff.tsx';
import { Flow, Steps, useSteps } from './Flow.tsx';
import { Hero, Links, Stats } from './Hero.tsx';
import { PlanStrip } from './PlanStrip.tsx';
import { PrPane } from './PrPane.tsx';
import { Subagents, Timeline } from './Timeline.tsx';
import { bodyOf, designView, FONT_SCALES, goesToMerge, HIDDEN_TL, ICON, type SessionData, subagentList } from './view.ts';

/**
 * 오른쪽 본문: 고른 세션의 머리(프로젝트·상태·제목·보기 설정·중단) · 단계 막대(설계, 개발, 검증, 병합과 모델 아바타) · 두 칸.
 * - 왼쪽 칸은 읽을 것이다. 고른 기록이 없으면 단계에 맞는 본문을 보인다(`bodyOf`): 개발까지는 설계안, 그 뒤는 변경 내용,
 *   읽을 문서가 아직 없으면 활동 로그. 단계가 바뀌면 본문도 따라 바뀐다.
 * - 오른쪽 칸은 확인 카드(승인·수정 요청·병합)와 기록 목록(대화·활동 로그·Diff·PR과 CI·타임라인·서브 에이전트·실행 정보·코드 대화), 브랜치와 PR 링크다.
 * 세션을 바꾸면 고른 기록을 버리고 그 세션의 본문부터 보인다. 확인 카드의 입력칸은 세션마다 새로.
 */
export type Tab = 'main' | 'log' | 'chat' | 'pr' | 'diff' | 'sub' | 'tl' | 'info' | 'code';

export interface DetailActions {
  /** 목록을 다시 읽는다(답변·중단 뒤) */
  readonly reloadOverview: () => Promise<void>;
  readonly onWorkspace: (s: IssueSessionView) => void;
}

export function Detail({
  data,
  plan,
  onSession,
  ready,
  overview,
  tab,
  setTab,
  fz,
  setFz,
  focus,
  toggleFocus,
  actions,
}: {
  readonly data: SessionData;
  /** 이 이슈를 등록한 계획. 계획에서 온 것이 아니면 null */
  readonly plan: PlanView | null;
  /** 같은 계획의 다른 이슈로 */
  readonly onSession: (id: number) => void;
  /** 보이는 것이 고른 세션인가(다른 세션으로 바꾸는 중이면 false — 버튼이 옛 세션에 닿지 않게) */
  readonly ready: boolean;
  readonly overview: AgentOverview | null;
  /** 고른 기록. null 이면 단계에 맞는 본문 */
  readonly tab: Tab | null;
  readonly setTab: (t: Tab | null) => void;
  readonly fz: number;
  readonly setFz: (i: number) => void;
  readonly focus: boolean;
  readonly toggleFocus: () => void;
  readonly actions: DetailActions;
}) {
  const [filter, setFilter] = useState<LogFilter>({ tool: true, result: true, text: true });
  const [follow, setFollow] = useState(true);
  const readingRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const s = data.session;
  const events = data.events;
  const running = overview?.running[String(s.id)] ?? null;
  const alive = overview?.busyIds.includes(s.id) ?? false;
  const logCount = useMemo(() => events.filter((e) => logVisible(e, filter)).length, [events, filter]);
  const tlCount = useMemo(() => events.filter((e) => !HIDDEN_TL.has(e.kind)).length, [events]);
  const subCount = useMemo(() => subagentList(events, alive, 0).length, [events, alive]);
  const { steps, progress } = useSteps(s, events, data.reviews);
  const design = useMemo(() => designView(s.designText ?? ''), [s.designText]);
  // 고른 답은 그 설계안의 것이다. 설계를 다시 받으면 버린다
  const [picked, setPicked] = useState<{ readonly of: string; readonly at: Picks }>({ of: '', at: {} });
  const of = `${s.id}:${s.designText ?? ''}`;
  const picks = picked.of === of ? picked.at : {};
  const answers = design.choices === null ? '' : answersText(design.choices, picks);
  const body = bodyOf(s);
  const code = useCodeThreads(s.id);
  const main: Tab = body === 'log' ? 'log' : 'main';
  // PR 기록이 없는 세션이나 읽을 본문이 없는 세션에서는 단계에 맞는 본문을(빈 칸이 보이지 않게)
  const shown: Tab =
    tab === null || tab === 'main' || (tab === 'pr' && !s.prAutomation) || (tab === 'code' && code.length === 0) ? main : tab;
  // PR 탭의 수: 자동 PR 수정 전체(CI 수정 + 리뷰 지적 반영) — 스테퍼 CI 칸의 「n회차」와 같은 수
  const prFixes = s.ciFixRounds + (s.reviewFixRounds ?? 0);

  /** 한 칸으로 쌓이는 폭에서는 기록 목록이 본문 아래에 있다. 고른 기록이 보이게 본문으로 올린다 */
  const showReading = () => {
    const el = readingRef.current;
    if (el !== null && el.getBoundingClientRect().bottom <= (railRef.current?.getBoundingClientRect().top ?? 0)) {
      el.scrollIntoView({ block: 'start' });
    }
  };

  const tabBtn = (t: Tab, label: string, cnt?: { readonly id: string; readonly n: string | number | null }) => (
    <button
      type="button"
      className={`tab ${shown === t ? 'sel' : ''}`}
      data-p={t}
      aria-current={shown === t ? 'true' : undefined}
      onClick={() => {
        setTab(t === 'main' ? null : t);
        showReading();
      }}
    >
      {label}
      {cnt !== undefined ? (
        <>
          {' '}
          <span className="cnt" id={cnt.id} style={cnt.n === null ? { display: 'none' } : undefined}>
            {cnt.n ?? ''}
          </span>
        </>
      ) : null}
    </button>
  );

  return (
    <>
      <Hero s={s} plan={plan} onWorkspace={actions.onWorkspace}>
        <ViewTools fz={fz} setFz={setFz} focus={focus} toggleFocus={toggleFocus} />
        <AbortButton key={s.id} s={s} ready={ready} actions={actions} />
      </Hero>
      {plan !== null ? <PlanStrip plan={plan} sessionId={s.id} onSession={onSession} /> : null}
      <Flow s={s} events={events} running={running} steps={steps} merges={goesToMerge(s, overview?.prAutomation ?? false)} />
      {s.lastError && (s.state === 'FAILED' || s.state === 'ABORTED') ? (
        <div className="callout err errbox" id="dErr">
          <span className="ic">
            <Warn />
          </span>
          <span>{s.lastError}</span>
        </div>
      ) : null}
      <div className="cols">
        <div className="reading" ref={readingRef}>
          {/* 본문이 활동 로그인 세션(아직 설계안이 없다)은 아래의 활동 로그 칸이 본문을 대신한다 */}
          <div className={`pane ${shown === 'main' ? 'sel' : ''}`} data-pane="main">
            {body === 'design' ? (
              <DesignBody key={s.id} s={s} picks={picks} onPick={(q, o) => setPicked({ of, at: { ...picks, [q]: o } })} />
            ) : null}
            {body === 'result' ? <ResultBody key={s.id} s={s} onDiff={() => setTab('diff')} /> : null}
          </div>
          <div className={`pane ${shown === 'log' ? 'sel' : ''}`} data-pane="log">
            <LogBar filter={filter} setFilter={setFilter} follow={follow} setFollow={setFollow} />
            <ActivityLog
              events={events}
              filter={filter}
              follow={follow}
              shown={shown === 'log'}
              icons={ICON}
              emptyText="아직 활동이 없습니다. 에이전트가 움직이면 여기에 실시간으로 표시됩니다."
              scrollKey={`${focus}:${fz}`}
            />
          </div>
          <div className={`pane ${shown === 'chat' ? 'sel' : ''}`} data-pane="chat">
            <ChatPane key={s.id} s={s} events={events} shown={shown === 'chat'} ready={ready} />
          </div>
          <div className={`pane ${shown === 'pr' ? 'sel' : ''}`} data-pane="pr">
            {s.prAutomation ? <PrPane s={s} reviews={data.reviews} /> : null}
          </div>
          <div className={`pane ${shown === 'diff' ? 'sel' : ''}`} data-pane="diff">
            <DiffPane sessionId={s.id} version={s.updatedAt} shown={shown === 'diff'} session={s} />
          </div>
          <div className={`pane ${shown === 'sub' ? 'sel' : ''}`} data-pane="sub">
            <Subagents events={events} alive={alive} />
          </div>
          <div className={`pane ${shown === 'tl' ? 'sel' : ''}`} data-pane="tl">
            <Timeline events={events} />
          </div>
          <div className={`pane ${shown === 'code' ? 'sel' : ''}`} data-pane="code">
            <CodeThreads list={code} />
          </div>
          <div className={`pane ${shown === 'info' ? 'sel' : ''}`} data-pane="info">
            <Stats s={s} events={events} />
            <Steps steps={steps} progress={progress} />
          </div>
        </div>
        <aside className="rail" ref={railRef}>
          <ActionCard
            key={s.id}
            s={s}
            overview={overview}
            reviews={data.reviews}
            ready={ready}
            questions={design.choices === null ? design.questions : ''}
            answers={answers}
            actions={actions}
            onTalk={() => setTab('chat')}
          />
          <nav className="tabs" aria-label="작업 내용과 기록">
            {body !== 'log' ? tabBtn('main', body === 'design' ? '설계안' : '변경 내용') : null}
            <h2>기록</h2>
            {tabBtn('chat', '대화')}
            {tabBtn('log', '활동 로그', { id: 'cntLog', n: logCount })}
            {tabBtn('diff', 'Diff')}
            {s.prAutomation ? tabBtn('pr', 'PR과 CI', { id: 'cntPr', n: prFixes ? `${prFixes}회` : null }) : null}
            {tabBtn('tl', '타임라인', { id: 'cntTl', n: tlCount })}
            {tabBtn('sub', '서브 에이전트', { id: 'cntSub', n: subCount || null })}
            {tabBtn('info', '실행 정보')}
            {code.length > 0 ? tabBtn('code', '코드 대화', { id: 'cntCode', n: code.length }) : null}
          </nav>
          <Links s={s} />
        </aside>
      </div>
    </>
  );
}

/** 보기 설정: 글자 크기, 집중 보기 */
function ViewTools({
  fz,
  setFz,
  focus,
  toggleFocus,
}: {
  readonly fz: number;
  readonly setFz: (i: number) => void;
  readonly focus: boolean;
  readonly toggleFocus: () => void;
}) {
  const pct = `${Math.round((FONT_SCALES[fz] ?? 1) * 100)}%`;
  return (
    <div className="seg vtools">
      <button type="button" className="tab" id="fzDown" disabled={fz === 0} title={`글자 작게 (지금 ${pct})`} onClick={() => setFz(fz - 1)}>
        A−
      </button>
      <button
        type="button"
        className="tab"
        id="fzUp"
        disabled={fz === FONT_SCALES.length - 1}
        title={`글자 크게 (지금 ${pct})`}
        onClick={() => setFz(fz + 1)}
      >
        A+
      </button>
      <span className="vsep" />
      <button
        type="button"
        className={`tab ${focus ? 'on' : ''}`}
        id="btnFocus"
        title={focus ? '기본 보기로 돌아갑니다 (Alt+W)' : '집중 보기: 작업 목록·진행 단계를 접고 본문만 넓게 (Alt+W)'}
        onClick={toggleFocus}
      >
        {focus ? <NarrowIcon /> : <WideIcon />}
      </button>
    </div>
  );
}

function LogBar({
  filter,
  setFilter,
  follow,
  setFollow,
}: {
  readonly filter: LogFilter;
  readonly setFilter: (f: LogFilter) => void;
  readonly follow: boolean;
  readonly setFollow: (on: boolean) => void;
}) {
  return (
    <div className="logbar">
      <label>
        <input type="checkbox" checked={filter.tool} onChange={(e) => setFilter({ ...filter, tool: e.target.checked })} /> 도구 호출
      </label>
      <label>
        <input type="checkbox" checked={filter.text} onChange={(e) => setFilter({ ...filter, text: e.target.checked })} /> 중간 텍스트
      </label>
      <label>
        <input type="checkbox" checked={filter.result} onChange={(e) => setFilter({ ...filter, result: e.target.checked })} /> 도구 결과
      </label>
      <span className="sp" />
      <label>
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> 자동 스크롤
      </label>
      <span>줄을 클릭하면 상세를 펼칩니다</span>
    </div>
  );
}

function WideIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

function NarrowIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" y1="10" x2="21" y2="3" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}
