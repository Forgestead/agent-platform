import type { AgentOverview, IssueSessionView } from '@api/agent.ts';
import { useMemo, useState } from 'react';

import { Warn } from '../../ui/icons.tsx';
import { ActivityLog } from '../research/ActivityLog.tsx';
import { type LogFilter, logVisible } from '../research/view.ts';
import { ActionCard } from './ActionCard.tsx';
import { ChatPane } from './Chat.tsx';
import { DiffPane } from './Diff.tsx';
import { Flow } from './Flow.tsx';
import { Hero } from './Hero.tsx';
import { mdCached, verifyMdCached } from './md.ts';
import { PrPane } from './PrPane.tsx';
import { Subagents, Timeline } from './Timeline.tsx';
import { FONT_SCALES, HIDDEN_TL, ICON, type SessionData, subagentList } from './view.ts';

/**
 * 오른쪽 본문: 고른 세션의 머리(프로젝트·상태·제목·링크·합계) · 진행 단계(스테퍼 + 모델 아바타) · 확인 카드(진행·피드백·중단) ·
 * 탭(활동 로그·대화·설계안·변경 요약·검증·PR(CI·리뷰 기록)·Diff·서브 에이전트·타임라인)과 보기 도구(글자 크기·집중 보기).
 * 고른 탭·로그 거르기는 세션을 바꿔도 그대로 둔다(옛 화면과 같다). 확인 카드의 입력칸은 세션마다 새로.
 * 「PR」 탭은 PR 뒤 자동화 세션(`prAutomation`)에만 있다 — 그 탭을 고른 채 다른 세션으로 옮기면 활동 로그를 보인다.
 */
export type Tab = 'log' | 'chat' | 'design' | 'summary' | 'verify' | 'pr' | 'diff' | 'sub' | 'tl';

export interface DetailActions {
  /** 목록을 다시 읽는다(답변·중단 뒤) */
  readonly reloadOverview: () => Promise<void>;
  readonly onWorkspace: (s: IssueSessionView) => void;
}

export function Detail({
  data,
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
  /** 보이는 것이 고른 세션인가(다른 세션으로 바꾸는 중이면 false — 버튼이 옛 세션에 닿지 않게) */
  readonly ready: boolean;
  readonly overview: AgentOverview | null;
  readonly tab: Tab;
  readonly setTab: (t: Tab) => void;
  readonly fz: number;
  readonly setFz: (i: number) => void;
  readonly focus: boolean;
  readonly toggleFocus: () => void;
  readonly actions: DetailActions;
}) {
  const [filter, setFilter] = useState<LogFilter>({ tool: true, result: true, text: true });
  const [follow, setFollow] = useState(true);
  const s = data.session;
  const events = data.events;
  const running = overview?.running[String(s.id)] ?? null;
  const alive = overview?.busyIds.includes(s.id) ?? false;
  const logCount = useMemo(() => events.filter((e) => logVisible(e, filter)).length, [events, filter]);
  const tlCount = useMemo(() => events.filter((e) => !HIDDEN_TL.has(e.kind)).length, [events]);
  const subCount = useMemo(() => subagentList(events, alive, 0).length, [events, alive]);
  const pct = `${Math.round((FONT_SCALES[fz] ?? 1) * 100)}%`;
  // 고른 탭은 Agent.tsx 가 세션과 따로 들고 있다 — PR 탭이 없는 세션에서는 활동 로그를(빈 칸이 보이지 않게)
  const shown: Tab = tab === 'pr' && !s.prAutomation ? 'log' : tab;
  // PR 탭의 수: 자동 PR 수정 전체(CI 수정 + 리뷰 지적 반영) — 스테퍼 CI 칸의 「n회차」와 같은 수
  const prFixes = s.ciFixRounds + (s.reviewFixRounds ?? 0);

  const tabBtn = (t: Tab, label: string, cnt?: { readonly id: string; readonly n: string | number | null }) => (
    <button type="button" className={`tab ${shown === t ? 'sel' : ''}`} data-p={t} onClick={() => setTab(t)}>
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
      <Hero s={s} events={events} onWorkspace={actions.onWorkspace} />
      <Flow s={s} events={events} running={running} reviews={data.reviews} />
      {s.lastError && (s.state === 'FAILED' || s.state === 'ABORTED') ? (
        <div className="callout err errbox" id="dErr">
          <span className="ic">
            <Warn />
          </span>
          <span>{s.lastError}</span>
        </div>
      ) : null}
      <ActionCard
        key={s.id}
        s={s}
        overview={overview}
        reviews={data.reviews}
        ready={ready}
        actions={actions}
        onTalk={() => setTab('chat')}
      />
      <div className="tabrow">
        <div className="seg tabs" role="tablist">
          {tabBtn('log', '활동 로그', { id: 'cntLog', n: logCount })}
          {tabBtn('chat', '대화')}
          {tabBtn('design', '설계안')}
          {tabBtn('summary', '변경 요약')}
          {tabBtn('verify', '검증', { id: 'cntVerify', n: s.verifyRounds ? `${s.verifyRounds}회` : null })}
          {s.prAutomation ? tabBtn('pr', 'PR', { id: 'cntPr', n: prFixes ? `${prFixes}회` : null }) : null}
          {tabBtn('diff', 'Diff')}
          {tabBtn('sub', '서브 에이전트', { id: 'cntSub', n: subCount || null })}
          {tabBtn('tl', '타임라인', { id: 'cntTl', n: tlCount })}
        </div>
        <span className="sp" />
        <div className="seg vtools">
          <button
            type="button"
            className="tab"
            id="fzDown"
            disabled={fz === 0}
            title={`글자 작게 (지금 ${pct})`}
            onClick={() => setFz(fz - 1)}
          >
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
            title={focus ? '기본 보기로 돌아갑니다 (Alt+W)' : '집중 보기: 세션 목록·진행 단계를 접고 본문만 넓게 (Alt+W)'}
            onClick={toggleFocus}
          >
            {focus ? <NarrowIcon /> : <WideIcon />}
          </button>
        </div>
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
      <div className={`pane ${shown === 'design' ? 'sel' : ''}`} data-pane="design">
        <Doc
          id="design"
          html={s.designText ? mdCached(s.designText) : null}
          empty="아직 설계안이 없습니다. 분석이 끝나면 여기에 표시됩니다."
        />
      </div>
      <div className={`pane ${shown === 'summary' ? 'sel' : ''}`} data-pane="summary">
        <Doc
          id="summary"
          html={s.changeSummary ? mdCached(s.changeSummary) : null}
          empty="아직 변경 요약이 없습니다. 코드 수정이 끝나면 표시됩니다."
        />
      </div>
      <div className={`pane ${shown === 'verify' ? 'sel' : ''}`} data-pane="verify">
        <Doc
          id="verify"
          html={s.verifyResult ? verifyMdCached(s.verifyResult) : null}
          empty={
            s.state === 'VERIFYING'
              ? '검증 중입니다 — 봇이 빌드·정적검사를 실행하고 독립 리뷰어가 확인합니다. 활동 로그에서 진행을 볼 수 있습니다.'
              : '아직 검증 결과가 없습니다. 코드 수정이 끝나면 봇 검사(빌드·JS/JSP 문법)와 독립 리뷰어 판정이 여기 표시됩니다.'
          }
        />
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
    </>
  );
}

/** 보고서 한 장(서버의 글에 화면에서만 절 카드·배지를 입힌다 — `md.ts`, 모든 글을 이스케이프한다) */
function Doc({ id, html, empty }: { readonly id: string; readonly html: string | null; readonly empty: string }) {
  return html === null ? (
    <div className="md" id={id}>
      <div className="md-empty">{empty}</div>
    </div>
  ) : (
    <div className="md" id={id} dangerouslySetInnerHTML={{ __html: html }} />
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
