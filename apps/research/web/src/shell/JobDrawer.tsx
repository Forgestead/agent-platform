import { JOB_KINDS, jobKindLabel } from '@api/research.ts';
import type { JobView } from '@api/views.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText } from '../lib/api.ts';
import { ago, clock, fullTime, span, stripKind } from '../lib/format.ts';
import { useNow, useResource, VisibleContext } from '../lib/resource.ts';
import { app, useApp } from '../lib/store.ts';
import { ActivityLog } from '../ui/ActivityLog.tsx';
import { JobBadge } from '../ui/bits.tsx';
import { Clock, Stop, Warn, X } from '../ui/icons.tsx';
import { toast } from '../ui/toast.tsx';

/**
 * 작업 줄 서랍(오른쪽): 도는 작업과 그 실시간 활동, 줄 선 작업, 각 작업 중단, 최근 끝난 작업(지금 프로젝트)과 실패 이유.
 * 사용량 한도로 줄이 멈췄으면 언제까지인지 보인다. 모달 dialog 라 Esc 로 닫히고 초점이 갇힌다.
 */
export function JobDrawer() {
  const open = useApp((s) => s.drawerOpen);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d === null) {
      return;
    }
    if (open && !d.open) {
      d.showModal();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label="작업 큐"
      onCancel={(e) => {
        e.preventDefault();
        app.setDrawer(false);
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) {
          const r = ref.current.getBoundingClientRect();
          if (e.clientX < r.left) {
            app.setDrawer(false);
          }
        }
      }}
    >
      {open ? (
        <VisibleContext.Provider value={true}>
          <DrawerBody />
        </VisibleContext.Provider>
      ) : null}
    </dialog>
  );
}

/** 한도가 안내받은 시각보다 먼저 초기화됐을 때 기다리지 않고 다시 시작한다. */
function ResumeNow() {
  const [busy, setBusy] = useState(false);
  const resume = async () => {
    setBusy(true);
    try {
      await api.jobs.resume();
      void app.loadActive();
      toast('작업 큐를 다시 시작했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="dr-resume">
      <button type="button" className="btn sm" disabled={busy} onClick={() => void resume()}>
        지금 다시 시작
      </button>
      <span className="hint">한도가 먼저 초기화됐을 때 누르세요. 아직 한도에 걸려 있으면 다시 멈춥니다.</span>
    </span>
  );
}

function DrawerBody() {
  const jobs = useApp((s) => s.activeJobs);
  const queue = useApp((s) => s.queue);
  const projects = useApp((s) => s.projects);
  const projectId = useApp((s) => s.projectId);
  const now = useNow(1000);
  const running = jobs.filter((j) => j.status === 'RUNNING');
  const queued = jobs.filter((j) => j.status === 'QUEUED');
  const paused = queue.pausedUntil !== null && queue.pausedUntil > now;
  const projectName = (id: number | null) => projects?.find((p) => p.id === id)?.name ?? null;

  const recent = useResource(
    projectId === null ? null : `recent:${projectId}`,
    (signal) => api.jobs.ofProject(projectId ?? 0, [], 30, signal),
    { projectId, jobKinds: JOB_KINDS },
  );
  const finished = (recent.data ?? []).filter((j) => j.status === 'DONE' || j.status === 'FAILED' || j.status === 'ABORTED').slice(0, 15);

  useEffect(() => {
    void app.loadActive();
  }, []);

  return (
    <>
      <div className="dr-h">
        <h2>작업 큐</h2>
        <span className="hint">작업은 한 번에 하나씩, 대화와 Manager는 따로 실행됩니다.</span>
        <button type="button" className="icon-btn bare sm" aria-label="작업 큐 닫기" onClick={() => app.setDrawer(false)} data-autofocus>
          <X />
        </button>
      </div>
      <div className="dr-b">
        {paused ? (
          <div className="callout warn" role="status">
            <span className="ic">
              <Warn />
            </span>
            <span>
              <b>사용량 한도로 작업 큐가 멈췄습니다.</b> {clock(queue.pausedUntil ?? now)} 쯤 다시 시작됩니다(약{' '}
              {span(now, queue.pausedUntil)} 뒤). 대기 중인 작업은 그대로 기다립니다.
              {queue.pauseReason === null ? null : <span className="dr-reason">{queue.pauseReason}</span>}
              <ResumeNow />
            </span>
          </div>
        ) : null}

        <section className="dr-sec" aria-labelledby="dr-run">
          <h3 id="dr-run">
            실행 중인 작업 <span className="n">{running.length}</span>
          </h3>
          {running.length === 0 ? <div className="dr-empty">지금 실행 중인 작업이 없습니다.</div> : null}
          {running.map((j) => (
            <JobRow key={j.id} job={j} now={now} projectName={j.projectId === projectId ? null : projectName(j.projectId)} live />
          ))}
        </section>

        <section className="dr-sec" aria-labelledby="dr-queue">
          <h3 id="dr-queue">
            대기 중인 작업 <span className="n">{queued.length}</span>
          </h3>
          {queued.length === 0 ? <div className="dr-empty">기다리는 작업이 없습니다.</div> : null}
          {queued.map((j, i) => (
            <JobRow key={j.id} job={j} now={now} order={i + 1} projectName={j.projectId === projectId ? null : projectName(j.projectId)} />
          ))}
        </section>

        <section className="dr-sec" aria-labelledby="dr-done">
          <h3 id="dr-done">
            최근 끝난 작업 <span className="sub">{projectName(projectId) ?? ''}</span>
          </h3>
          {recent.loading ? <div className="dr-empty">불러오는 중…</div> : null}
          {!recent.loading && finished.length === 0 ? <div className="dr-empty">이 프로젝트에서 끝난 작업이 아직 없습니다.</div> : null}
          {finished.map((j) => (
            <JobRow key={j.id} job={j} now={now} projectName={null} />
          ))}
        </section>
      </div>
    </>
  );
}

function JobRow({
  job,
  now,
  projectName,
  live = false,
  order,
}: {
  readonly job: JobView;
  readonly now: number;
  readonly projectName: string | null;
  readonly live?: boolean;
  readonly order?: number;
}) {
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(live);
  const label = jobKindLabel(job.kind);
  const active = job.status === 'RUNNING' || job.status === 'QUEUED';
  const abort = async () => {
    setBusy(true);
    try {
      const r = await api.jobs.abort(job.id);
      toast(r.aborted ? `「${stripKind(job.title, label)}」 작업을 중단했습니다.` : '이미 끝난 작업입니다.', r.aborted ? 'ok' : 'info');
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`jrow ${job.status.toLowerCase()}`}>
      <div className="jr-top">
        {order === undefined ? null : (
          <span className="jr-ord" aria-label={`${order}번째`}>
            {order}
          </span>
        )}
        <span className="chip sm">{label}</span>
        <JobBadge status={job.status} />
        <span className="sp" />
        {active ? (
          <button
            type="button"
            className="btn xs danger"
            disabled={busy}
            onClick={() => void abort()}
            aria-label={`${stripKind(job.title, label)} 작업 중단`}
          >
            <Stop size={11} /> 중단
          </button>
        ) : null}
      </div>
      <div className="jr-title" title={job.title}>
        {stripKind(job.title, label)}
      </div>
      <div className="jr-meta">
        {projectName === null ? null : <span className="chip sm">{projectName}</span>}
        <span title={fullTime(job.createdAt)}>
          <Clock size={12} /> {job.status === 'QUEUED' ? `${ago(job.createdAt, now)} 접수` : ago(job.startedAt ?? job.createdAt, now)}
        </span>
        {job.startedAt === null ? null : (
          <span>{job.status === 'RUNNING' ? `${span(job.startedAt, null, now)}째` : span(job.startedAt, job.finishedAt, now)}</span>
        )}
        {job.costUsd === null || job.costUsd === 0 ? null : <span>${job.costUsd.toFixed(2)}</span>}
      </div>
      {job.status === 'FAILED' || (job.status === 'ABORTED' && job.error !== null) ? (
        <details className="fold jr-err">
          <summary>{job.status === 'FAILED' ? '실패 이유' : '중단 이유'}</summary>
          <div className="fold-body pre-wrap">{job.error ?? '이유가 남지 않았습니다.'}</div>
        </details>
      ) : null}
      {job.status === 'RUNNING' ? (
        <div className="jr-log">
          <button type="button" className="more-btn" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>
            {showLog ? '실시간 활동 접기' : '실시간 활동 보기'}
          </button>
          {showLog ? <ActivityLog jobId={job.id} maxHeight={240} /> : null}
        </div>
      ) : null}
    </div>
  );
}
