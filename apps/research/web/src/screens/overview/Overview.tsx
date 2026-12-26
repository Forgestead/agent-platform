import { JOB_KINDS } from '@api/research.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { SendButton } from '@forgestead/ui/send/SendButton.tsx';
import { useState } from 'react';

import { MetricPanel } from '../../charts/MetricPanel.tsx';
import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { type RecordKind, useResource } from '../../lib/resource.ts';
import { navigate, queryId, useRoute } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { openDialog } from '../../shell/dialogs.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Chart, Doc, Download, Refresh, Target, Video, Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { GitNotice } from '../literature/GitNotice.tsx';
import { SetupBand } from '../start/SetupBand.tsx';
import { studyView } from '../study/study.ts';
import { Study } from '../study/Study.tsx';
import { StudyNav } from '../study/StudyNav.tsx';
import { ClaimCheckCard } from './ClaimCheck.tsx';
import { DirectionCard } from './Direction.tsx';
import { FindingsCard } from './Findings.tsx';
import { LoopCard } from './LoopCard.tsx';
import { RecapCard } from './RecapCard.tsx';
import { resultsDraft } from './results-draft.ts';
import { StageBar } from './StageBar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { TasksCard } from './TasksCard.tsx';
import { Tiles } from './Tiles.tsx';
import { TimelineCard } from './Timeline.tsx';
import { TodosCard } from './Todos.tsx';
import { WaitingCard } from './WaitingCard.tsx';

const ALL_RECORDS: readonly RecordKind[] = [
  'project',
  'research-md',
  'stage',
  'positioning',
  'reference',
  'candidate',
  'comparison',
  'experiment',
  'finding',
  'todo',
];

/**
 * ① 현황: 하위 메뉴(요약, 연구 지도, 일지, 시도, 원고, 투고), 「확인할 일」(승인 요청, 승인 대기 실험, 대기 후보, 분석 실패가 있을 때만),
 * 지난번 이후, 연구 질문 한 줄과 「개요」, 자동 진행, 단계 진행 바, 숫자 타일, 작업, 방향 점검, 연구 방향, 핵심 발견, 다음 할 일, 실험 지표 차트, 최근 활동, 「현황 정리」.
 * 기록이나 작업이 바뀌면(실시간 알림) 한 장을 다시 읽는다. `/?task=3` 은 작업 하나의 상세, `/?view=map` 은 연구 지도(일지 `journal`, 시도 `attempts`, 원고 `paper`, 투고 `submit`)다.
 */
export function Overview({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const taskId = route.tab === 'overview' ? queryId(route.query, 'task') : null;
  const view = route.tab === 'overview' ? studyView(route.query) : null;
  if (taskId === null && view !== null) {
    return <Study key={projectId} projectId={projectId} view={view} month={route.query.get('month')} />;
  }
  return taskId === null ? <Summary projectId={projectId} /> : <TaskDetail key={taskId} projectId={projectId} taskId={taskId} />;
}

function Summary({ projectId }: { readonly projectId: number }) {
  const ov = useResource(`overview:${projectId}`, (signal) => api.projects.overview(projectId, signal), {
    projectId,
    kinds: ALL_RECORDS,
    jobKinds: JOB_KINDS,
    delay: 400,
  });
  const tasks = useResource(`h-tasks:${projectId}`, (signal) => api.harness.tasks(projectId, signal), { projectId, kinds: ['h-task'] });
  const runs = useResource(`h-runs:${projectId}`, (signal) => api.harness.runs(projectId, signal), { projectId, kinds: ['h-run'] });
  const approvals = useResource(`h-approvals:${projectId}`, (signal) => api.harness.approvals(projectId, signal), {
    projectId,
    kinds: ['h-approval'],
  });
  const agents = useResource(`h-status:${projectId}`, (signal) => api.harness.status(projectId, signal), {
    projectId,
    kinds: ['h-project', 'setup'],
  });
  const statusJobs = useActiveOf(projectId, ['STATUS']);
  const [submitting, setSubmitting] = useState(false);
  const headFlash = useFlash(['research-md', 'project']);
  const chartFlash = useFlash(['experiment']);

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
  const statusBusy = statusJobs.length > 0;
  return (
    <div className="wrap ov">
      <StudyNav current={null} />
      <SetupBand projectId={projectId} />
      {d.project.missing ? null : <GitNotice projectId={projectId} />}
      {d.project.closed === null ? (
        <>
          <WaitingCard projectId={projectId} waiting={d.waiting} approvals={approvals.data ?? []} onDecided={approvals.reload} />
          <RecapCard projectId={projectId} />
        </>
      ) : null}
      <section className={`card ov-head${headFlash ? ' flash' : ''}`} aria-label="연구 질문">
        <div className="ov-q">
          <div className="ov-ql">
            <Target size={13} /> 연구 질문
          </div>
          {d.project.question === null ? (
            <p className="ov-noq">
              아직 연구 질문이 없습니다. 「개요」에서 RESEARCH.md에 <b>## 연구 질문</b> 절을 적거나 Claude에게 초안을 요청하세요.
            </p>
          ) : (
            <h1 className="ov-question">{d.project.question}</h1>
          )}
        </div>
        <div className="ov-actions">
          <button type="button" className="btn" onClick={() => openDialog('research-md')} aria-label="연구 개요(RESEARCH.md) 보기·수정">
            <Doc size={14} /> 개요
          </button>
          <a
            className="btn"
            href={appUrl(api.reportUrl(projectId))}
            download
            title="연구 질문, 최근 7일, 실험과 가설 판정, 발견, 참고 문헌, 할 일을 Markdown 파일로 받습니다(Claude를 부르지 않습니다)"
          >
            <Download size={14} /> 보고서
          </a>
          <SendButton
            kind="video"
            label="영상으로 보내기"
            className="btn"
            describe="연구 질문, 끝난 실험의 결과와 그림, 핵심 발견으로 영상 프로젝트를 만듭니다"
            draft={() => resultsDraft(projectId)}
          >
            <Video size={14} /> 영상으로 보내기
          </SendButton>
          <button
            type="button"
            className="btn primary"
            onClick={() => void runStatus()}
            disabled={submitting || statusBusy || d.project.missing || d.project.closed !== null}
            title={
              d.project.missing
                ? '프로젝트 폴더를 찾을 수 없어 Claude 작업을 시작하지 않습니다'
                : 'Claude가 지금까지의 기록을 검토하고 단계, 다음 할 일, 발견을 정리합니다'
            }
          >
            {statusBusy || submitting ? <span className="spin" aria-hidden="true" /> : <Refresh size={14} />}
            {statusBusy ? (statusJobs.some((j) => j.status === 'RUNNING') ? '현황 정리 중…' : '현황 정리 대기 중') : '현황 정리'}
          </button>
        </div>
      </section>

      {d.project.missing || d.project.closed !== null ? null : <LoopCard projectId={projectId} status={agents.data} />}
      <StageBar project={d.project} />
      <Tiles counts={d.counts} />

      <div className="ov-grid">
        <div className="col">
          {tasks.data === null ? (
            tasks.error === null ? null : (
              <div className="callout err">작업을 불러오지 못했습니다: {tasks.error}</div>
            )
          ) : (
            <TasksCard tasks={tasks.data} runs={runs.data ?? []} approvals={approvals.data ?? []} />
          )}
          <ClaimCheckCard projectId={projectId} missing={d.project.missing} />
          <FindingsCard projectId={projectId} findings={d.findings} total={d.counts.findings} />
          <section className={`card${chartFlash ? ' flash' : ''}`} aria-labelledby="ov-metric-h">
            <h2 className="card-h" id="ov-metric-h">
              <span className="ic">
                <Chart size={14} />
              </span>
              실험 지표
              <span className="sp" />
              <button type="button" className="btn xs ghost" onClick={() => navigate('/experiments')}>
                실험 보기
              </button>
            </h2>
            <MetricPanel
              projectId={projectId}
              experiments={d.metrics.experiments}
              names={d.metrics.names}
              onPick={(id) => navigate(`/experiments?id=${id}`)}
              emptyHint="「실험」 탭에서 새 실험을 계획하고 승인해 실행하면, 기록된 지표를 실험별로 비교해 보여 줍니다."
            />
          </section>
        </div>
        <div className="col">
          <DirectionCard projectId={projectId} question={d.project.question} />
          <TodosCard projectId={projectId} projectName={d.project.name} todos={d.todos} onChange={ov.mutate} />
          <TimelineCard timeline={d.timeline} />
        </div>
      </div>
    </div>
  );
}
