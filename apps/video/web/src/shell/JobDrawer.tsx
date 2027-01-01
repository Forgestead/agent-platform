import { JOB_KIND_LABELS } from '@api/stage-data.ts';
import type { JobEventView, JobView } from '@api/types.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { useServerEvents } from '../lib/events.ts';
import { ago, clock, elapsed, JOB_STATUS_CLASS, JOB_STATUS_LABELS, tokens } from '../lib/format.ts';
import { mergeEvents } from '../lib/job-events.ts';
import { useLoad } from '../lib/use-load.ts';
import { Close } from '../ui/icons.tsx';
import { toast, toastError } from '../ui/toast.tsx';
import { drawerJobs, runningJobFor } from './drawer-jobs.ts';
import { drawer, useDrawer } from './drawer-store.ts';

/** 도구 이름 -> 사람이 읽는 이름. 맞춤 도구는 「기록」, 나머지는 읽기·찾기·웹. */
const TOOL_LABELS: Readonly<Record<string, string>> = {
  mcp__video__save_material_notes: '기록: 자료 분석',
  mcp__video__save_plan: '기록: 기획',
  mcp__video__save_script: '기록: 대본',
  mcp__video__save_scenes: '기록: 장면',
  mcp__video__ask_question: '기록: 확인할 것',
  mcp__chat__read_stage: '기록 읽기',
  mcp__chat__read_episode: '편 읽기',
  mcp__chat__edit_plan: '수정: 기획',
  mcp__chat__edit_script: '수정: 대본',
  mcp__chat__edit_scenes: '수정: 장면',
  mcp__chat__edit_episode: '수정: 강의 영상',
  mcp__chat__continue_after_job: '작업 뒤로 미루기',
  mcp__check__save_check: '기록: 내용 검증',
  mcp__ideas__save_ideas: '기록: 주제 후보',
  Read: '읽기',
  Glob: '파일 검색',
  Grep: '텍스트 검색',
  WebSearch: '웹 검색',
  WebFetch: '웹 읽기',
  ToolSearch: '도구 찾기',
};

/** 활동 한 줄의 모양: 도구는 이름을 앞에, 맞춤 도구의 긴 입력(JSON)은 접는다. */
export function describeEvent(e: JobEventView): { readonly tool: string | null; readonly text: string } {
  if (e.kind !== 'TOOL') {
    return { tool: null, text: e.message };
  }
  const space = e.message.indexOf(' ');
  const name = space < 0 ? e.message : e.message.slice(0, space);
  const rest = space < 0 ? '' : e.message.slice(space + 1);
  const label = TOOL_LABELS[name] ?? name;
  return { tool: label, text: name.startsWith('mcp__') ? '' : rest };
}

/**
 * 실시간 활동 서랍: 위는 작업 목록, 아래는 고른 작업의 활동 로그. 상단 작업 줄 단추가 모든 프로젝트를 세므로
 * 목록도 늘 모든 프로젝트를 보이고, 지금 프로젝트의 작업을 위로 올린다. 줄과 로그 머리에 프로젝트 이름을 단다.
 * 활동은 실시간 이벤트로 이어 붙이고, 도는 작업은 중단할 수 있다.
 */
export function JobDrawer({ projectId }: { readonly projectId: number | null }) {
  const d = useDrawer();
  // 모든 프로젝트의 최근 작업과(프로젝트 안이면) 이 프로젝트의 작업을 합친다 — 이 프로젝트의 옛 작업도 빠지지 않게
  const jobs = useLoad(
    `drawer-jobs:${projectId ?? 'all'}`,
    () => Promise.all([api.jobs({ limit: 50 }), projectId === null ? [] : api.jobs({ projectId, limit: 30 })]),
    (e) => e.type === 'job',
  );
  const names = useLoad(
    'project-names',
    () => api.projects(),
    (e) => e.type === 'record' && e.change.what === 'project',
  );
  const nameOf = (id: number) => names.data?.find((p) => p.id === id)?.name ?? (id === 0 ? '프로젝트 목록' : `프로젝트 ${id}`);
  const list = drawerJobs(jobs.data ?? [], projectId);
  // 고른 작업이 없으면 도는 것(이 프로젝트 먼저), 없으면 맨 위 것
  const selectedId = d.jobId ?? runningJobFor(list, projectId)?.id ?? list[0]?.id ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && drawer.close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!d.open) {
    return null;
  }
  return (
    <>
      <div className="backdrop" onClick={() => drawer.close()} />
      <aside className="drawer" aria-label="작업과 실시간 활동">
        <div className="dh">
          <b>작업과 활동</b>
          <span className="hint">{projectId === null ? '모든 프로젝트' : '모든 프로젝트, 이 프로젝트 먼저'}</span>
          <span className="sp" />
          <button className="icon-btn" onClick={() => drawer.close()} aria-label="닫기">
            <Close />
          </button>
        </div>
        <div className="dlist">
          {list.length === 0 && (
            <div className="nempty hint" style={{ padding: 20, textAlign: 'center' }}>
              아직 작업이 없습니다.
            </div>
          )}
          {list.map((j) => (
            <button
              key={j.id}
              type="button"
              className={`jrow ${j.id === selectedId ? 'sel' : ''}`}
              onClick={() => drawer.select(j.id)}
              aria-pressed={j.id === selectedId}
            >
              <span className={`badge ${JOB_STATUS_CLASS[j.status]}`}>
                {j.status === 'RUNNING' && <span className="spin" />}
                {JOB_STATUS_LABELS[j.status]}
              </span>
              <span className="jt" title={`${j.title} (${nameOf(j.projectId)})`}>
                <span className="jtt">{j.title}</span>
                <span className={`jp${j.projectId === projectId ? ' here' : ''}`}>{nameOf(j.projectId)}</span>
              </span>
              <span className="jm">{ago(j.createdAt)}</span>
            </button>
          ))}
        </div>
        {selectedId !== null && (
          <JobLog key={selectedId} jobId={selectedId} job={list.find((j) => j.id === selectedId) ?? null} nameOf={nameOf} />
        )}
      </aside>
    </>
  );
}

function JobLog({
  jobId,
  job: listed,
  nameOf,
}: {
  readonly jobId: number;
  readonly job: JobView | null;
  readonly nameOf: (projectId: number) => string;
}) {
  const [events, setEvents] = useState<readonly JobEventView[]>([]);
  const [job, setJob] = useState<JobView | null>(listed);
  const [now, setNow] = useState(Date.now());
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    api.job(jobId).then(
      (detail) => {
        if (!alive) {
          return;
        }
        setJob(detail.job);
        // 응답을 기다리는 동안 실시간으로 받은 활동을 지우지 않게 합친다
        setEvents((live) => mergeEvents(live, detail.events));
      },
      (e: unknown) => alive && toastError(e),
    );
    return () => {
      alive = false;
    };
  }, [jobId]);

  useEffect(() => {
    if (listed !== null) {
      setJob(listed);
    }
  }, [listed]);

  useServerEvents((e) => {
    if (e.type === 'activity' && e.event.jobId === jobId) {
      setEvents((list) => mergeEvents(list, [e.event]));
    } else if (e.type === 'job' && e.job.id === jobId) {
      setJob(e.job);
    }
  });

  useEffect(() => {
    if (job?.status !== 'RUNNING') {
      return;
    }
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [job?.status]);

  useEffect(() => {
    const el = logRef.current;
    if (el !== null && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [events]);

  const active = job?.status === 'RUNNING' || job?.status === 'QUEUED';
  const abort = async () => {
    try {
      const r = await api.abortJob(jobId);
      toast(r.aborted ? '작업을 중단했습니다.' : '이미 끝난 작업입니다.', r.aborted ? 'ok' : '');
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <div className="jd">
      {job !== null && (
        <div className="jdh">
          <div className="jdp">{nameOf(job.projectId)}</div>
          <div className="row">
            <b style={{ fontSize: 13.5 }}>{job.title}</b>
            <span className="badge gray">{JOB_KIND_LABELS[job.kind]}</span>
            <span className="sp" style={{ flex: 1 }} />
            {active && (
              <button className="btn sm danger" onClick={abort}>
                중단
              </button>
            )}
          </div>
          <div className="hint num">
            #{job.id} · {JOB_STATUS_LABELS[job.status]}
            {job.startedAt !== null && ` · ${elapsed(job.startedAt, job.finishedAt ?? now)}`}
            {` · 토큰 입력 ${tokens(job.tokens.input + job.tokens.cacheRead + job.tokens.cacheCreate)} / 출력 ${tokens(job.tokens.output)}`}
            {job.costUsd !== null && ` · $${job.costUsd.toFixed(4)}`}
          </div>
          {job.error !== null && (
            <div className="callout err" style={{ padding: '6px 10px' }}>
              {job.error}
            </div>
          )}
        </div>
      )}
      <div
        className="dlog"
        ref={logRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {events.length === 0 && <div className="hint">{active ? '활동을 기다리는 중…' : '남은 활동이 없습니다.'}</div>}
        {events.map((e) => {
          const { tool, text } = describeEvent(e);
          return (
            <div key={e.id} className={`ln ${e.kind}`}>
              <span className="tm">{clock(e.at)}</span>
              <span className="tx" title={e.message}>
                {tool !== null && <b>{tool}</b>} {text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
