import { TERMINAL_TASK_STATES } from '@api/harness.ts';
import type { OverviewView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { SendButton } from '@forgestead/ui/send/SendButton.tsx';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { loopBadge } from '../../lib/loop.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf, queryId, setQuery, useRoute } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { openDialog } from '../../shell/dialogs.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { Doc, Download, Refresh, Video, Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { GitNotice } from '../literature/GitNotice.tsx';
import { SetupBand } from '../start/SetupBand.tsx';
import { studyView } from '../study/study.ts';
import { Study } from '../study/Study.tsx';
import { StudyNav } from '../study/StudyNav.tsx';
import { CheckButton } from './CheckButton.tsx';
import { claimTiles } from './claim-tiles.ts';
import { boardRows } from './claims-board.ts';
import { ClaimTiles } from './ClaimTiles.tsx';
import { Decide, DecisionList } from './Decide.tsx';
import { claimsToDecide, countByStage, decisionsOf, oldProposals } from './decisions.ts';
import { LoopCard, useLoop } from './LoopCard.tsx';
import { RecentCard } from './RecentCard.tsx';
import { resultsDraft } from './results-draft.ts';
import { needsPaper, stageNumbers } from './stage-numbers.ts';
import { StageBar } from './StageBar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { TasksCard } from './TasksCard.tsx';
import { TodosCard } from './Todos.tsx';
import { useApprovals, useClaimCheck } from './use-claims.ts';
import { useOverview } from './use-overview.ts';
import { waitingItems } from './waiting.ts';

/**
 * ① 현황: 하위 메뉴(요약, 연구 지도, 일지, 시도, 원고, 투고) 아래에 네 가지만 보인다. 결정할 것, 연구 과정과 지금 단계의 숫자,
 * 주장 한눈에 보기, 최근 달라진 것. 연구 질문과 도구, 할 일, 작업, 자동 진행은 누르면 펴진다.
 * `/?decide=` 는 결정 하나, `/?task=3` 은 작업 하나의 상세, `/?show=todos` 는 할 일을 편 요약, `/?view=map` 은 연구 지도(일지 `journal`, 시도 `attempts`, 원고 `paper`, 투고 `submit`)다.
 */
export function Overview({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const here = route.tab === 'overview';
  const taskId = here ? queryId(route.query, 'task') : null;
  const view = here ? studyView(route.query) : null;
  const deciding = here ? route.query.get('decide') : null;
  if (taskId !== null) {
    return <TaskDetail key={taskId} projectId={projectId} taskId={taskId} />;
  }
  if (view !== null) {
    return <Study key={projectId} projectId={projectId} view={view} month={route.query.get('month')} claim={route.query.get('claim')} />;
  }
  return deciding === null ? (
    <Summary projectId={projectId} panel={PANELS.find((p) => here && p === route.query.get('show')) ?? null} />
  ) : (
    <Decide projectId={projectId} id={deciding} />
  );
}

const PANELS = ['todos', 'tasks', 'loop'] as const;
type Panel = (typeof PANELS)[number];

function Summary({ projectId, panel }: { readonly projectId: number; readonly panel: Panel | null }) {
  const ov = useOverview(projectId);
  const check = useClaimCheck(projectId);
  const approvals = useApprovals(projectId);
  const tasks = useResource(`h-tasks:${projectId}`, (signal) => api.harness.tasks(projectId, signal), { projectId, kinds: ['h-task'] });
  const runs = useResource(`h-runs:${projectId}`, (signal) => api.harness.runs(projectId, signal), { projectId, kinds: ['h-run'] });
  const agents = useResource(`h-status:${projectId}`, (signal) => api.harness.status(projectId, signal), {
    projectId,
    kinds: ['h-project', 'setup'],
  });
  const claims = useResource(`h-claims:${projectId}`, (signal) => api.harness.claims(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'h-run', 'experiment', 'setup'],
    delay: 400,
  });
  const loop = useLoop(projectId);
  const stage = ov.data?.project.stage ?? null;
  const writing = stage !== null && needsPaper(stage);
  const paper = useResource(writing ? `h-paper:${projectId}` : null, (signal) => api.paper.view(projectId, signal), {
    projectId,
    kinds: ['h-paper', 'h-task', 'h-approval', 'setup'],
    delay: 400,
  });
  const board = useResource(writing ? `h-submission:${projectId}` : null, (signal) => api.submission.board(projectId, signal), {
    projectId,
    kinds: ['h-submission'],
  });

  if (ov.data === null) {
    return (
      <div className="wrap">
        <StudyNav current={null} />
        {ov.error === null ? (
          <div className="card">
            <Skeleton lines={4} />
          </div>
        ) : (
          <div className="callout err" role="alert">
            <span className="ic">
              <Warn />
            </span>
            <span>
              현황을 불러오지 못했습니다: {ov.error}{' '}
              <button type="button" className="btn xs" onClick={ov.reload}>
                새로고침
              </button>
            </span>
          </div>
        )}
      </div>
    );
  }

  const d = ov.data;
  const live = d.project.closed === null;
  const decisions = live
    ? decisionsOf({ stage: d.project.stage, asks: check.data?.asks ?? [], approvals: approvals.data ?? [], waiting: d.waiting })
    : [];
  const rows = boardRows(claims.data ?? [], check.data?.items ?? []);
  const tiles = claimTiles(rows, claimsToDecide(decisions));
  const old = live && check.data !== null ? oldProposals(check.data) : 0;
  const numbers = stageNumbers({
    stage: d.project.stage,
    counts: d.counts,
    claims: claims.data ?? [],
    paper: paper.data,
    venues: board.data?.venues.length ?? 0,
  });
  const openTasks = (tasks.data ?? []).filter((t) => !TERMINAL_TASK_STATES.includes(t.state)).length;
  // 위의 칸이 늦게 채워지면 펴 둔 칸이 아래로 밀린다
  const settled = [check, approvals, tasks, agents, claims, loop].every((x) => x.data !== null || x.error !== null);
  const auto = loop.data === null ? null : loopBadge(loop.data);
  const chip = (id: Panel, label: string) => (
    <button
      type="button"
      className={`chip${panel === id ? ' accent' : ''}`}
      aria-expanded={panel === id}
      onClick={() => setQuery({ show: panel === id ? null : id })}
    >
      {label}
    </button>
  );
  return (
    <div className="wrap ov">
      <StudyNav current={null} />
      <SetupBand projectId={projectId} />
      {d.project.missing ? null : <GitNotice projectId={projectId} />}
      <QuestionBar projectId={projectId} project={d.project} />
      {errorsOf([check, approvals, tasks, runs, agents, claims, loop, paper, board]).map((e) => (
        <div key={e} className="callout err" role="alert">
          현황의 일부를 불러오지 못했습니다: {e}
        </div>
      ))}
      <section className={`card ov-dec${decisions.length + old === 0 ? ' none' : ''}`} aria-labelledby="ov-dec-h">
        <h2 id="ov-dec-h">{decisions.length === 0 ? '지금 결정할 것이 없습니다' : `결정할 것 ${decisions.length}`}</h2>
        <DecisionList list={decisions} />
        {old === 0 ? null : (
          <div className="ov-old">
            <p>
              지난 방향 점검의 제안이 {old}개 있습니다. 다시 점검하면 결정할 것을 짧은 질문과 추천으로 정리합니다.{' '}
              <AppLink href="/?view=map">제안 보기</AppLink>
            </p>
            <CheckButton projectId={projectId} again missing={d.project.missing} />
          </div>
        )}
      </section>
      <StageBar project={d.project} waiting={countByStage(decisions)} numbers={numbers} />
      <div className="ov-two">
        {tiles.length > 0 ? (
          <ClaimTiles tiles={tiles} />
        ) : claims.data === null ? null : (
          <section className="card">
            <Empty small title="아직 주장이 없습니다">
              <p>핵심 주장, 범위, 판정 기준을 정하면 에이전트가 연구를 이어 갑니다.</p>
              <AppLink href={hrefOf('start')} className="btn sm">
                연구 방향 정하기
              </AppLink>
            </Empty>
          </section>
        )}
        <RecentCard projectId={projectId} timeline={d.timeline} />
      </div>
      <div className="ov-more" role="group" aria-label="더 볼 것">
        {chip('todos', `할 일 ${d.todos.filter((t) => !t.done).length}`)}
        {chip('tasks', openTasks === 0 ? `작업 ${tasks.data?.length ?? 0}` : `진행 중인 작업 ${openTasks}`)}
        {live && !d.project.missing && auto !== null ? chip('loop', `자동 진행 ${auto.label}`) : null}
        {live
          ? waitingItems(d.waiting)
              .filter((i) => i.key === 'candidates' || i.key === 'references')
              .map((i) => (
                <AppLink key={i.key} href={i.href} className="chip" title={i.hint}>
                  {i.label}
                </AppLink>
              ))
          : null}
      </div>
      {panel === null ? null : (
        <Shown key={panel} settled={settled}>
          {panel === 'todos' ? <TodosCard projectId={projectId} projectName={d.project.name} todos={d.todos} onChange={ov.mutate} /> : null}
          {panel === 'tasks' ? <TasksCard tasks={tasks.data ?? []} runs={runs.data ?? []} approvals={approvals.data ?? []} /> : null}
          {panel === 'loop' ? <LoopCard projectId={projectId} status={agents.data} /> : null}
        </Shown>
      )}
    </div>
  );
}

/** 펴 둔 칸은 화면 맨 아래에 있다. 링크(`/?show=todos`)로 왔을 때도 보이게 그리로 굴린다. */
function Shown({ settled, children }: { readonly settled: boolean; readonly children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // 새 Chrome 의 scrollIntoView 는 Promise 를 준다. 돌려주면 React 가 정리 함수로 부르다 죽는다
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [settled]);
  return <div ref={box}>{children}</div>;
}

function errorsOf(list: readonly { readonly error: string | null }[]): string[] {
  return [...new Set(list.flatMap((r) => (r.error === null ? [] : [r.error])))];
}

/** 연구 질문 한 줄. 「더 보기」를 누르면 질문 전체와 개요, 보고서, 영상으로 보내기, 현황 정리가 펴진다. */
function QuestionBar({ projectId, project }: { readonly projectId: number; readonly project: OverviewView['project'] }) {
  const statusJobs = useActiveOf(projectId, ['STATUS']);
  const [submitting, setSubmitting] = useState(false);
  const [open, setOpen] = useState(false);
  const flash = useFlash(['research-md', 'project']);
  const busy = statusJobs.length > 0;
  const runStatus = async () => {
    setSubmitting(true);
    try {
      await api.submit.status(projectId);
      void app.loadActive();
      toast('현황 정리를 요청했습니다. Claude가 기록을 검토하고 단계, 할 일, 발견을 정리합니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <section className={`ov-q${open ? ' open' : ''}${flash ? ' flash' : ''}`} aria-label="연구 질문">
      <div className="ov-q-l">
        <b>연구 질문</b>
        <h1>{project.question ?? '아직 연구 질문이 없습니다. 「개요」에서 적거나 Claude에게 초안을 요청하세요.'}</h1>
        {busy ? <span className="spin" role="status" aria-label="현황 정리 중" /> : null}
        <button type="button" className="btn sm ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '접기' : '더 보기'}
        </button>
      </div>
      {open || project.question === null ? (
        <div className="ov-actions">
          <button type="button" className="btn sm" onClick={() => openDialog('research-md')} aria-label="연구 개요(RESEARCH.md) 보기·수정">
            <Doc size={14} /> 개요
          </button>
          <a
            className="btn sm"
            href={appUrl(api.reportUrl(projectId))}
            download
            title="연구 질문, 최근 7일, 실험과 가설 판정, 발견, 참고 문헌, 할 일을 Markdown 파일로 받습니다(Claude를 부르지 않습니다)"
          >
            <Download size={14} /> 보고서
          </a>
          <SendButton
            kind="video"
            label="영상으로 보내기"
            className="btn sm"
            describe="연구 질문, 끝난 실험의 결과와 그림, 핵심 발견으로 영상 프로젝트를 만듭니다"
            draft={() => resultsDraft(projectId)}
          >
            <Video size={14} /> 영상으로 보내기
          </SendButton>
          <button
            type="button"
            className="btn sm"
            onClick={() => void runStatus()}
            disabled={submitting || busy || project.missing || project.closed !== null}
            title={
              project.missing
                ? '프로젝트 폴더를 찾을 수 없어 Claude 작업을 시작하지 않습니다'
                : 'Claude가 지금까지의 기록을 검토하고 단계, 다음 할 일, 발견을 정리합니다'
            }
          >
            {busy || submitting ? <span className="spin" aria-hidden="true" /> : <Refresh size={14} />}
            {busy ? (statusJobs.some((j) => j.status === 'RUNNING') ? '현황 정리 중' : '현황 정리 대기 중') : '현황 정리'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
