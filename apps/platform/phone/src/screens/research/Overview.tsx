import { useState } from 'react';

import { usePoll } from '../../lib/poll.ts';
import {
  jobItem,
  type LabApproval,
  type LabStatus,
  type LabTask,
  type LabTaskDetail,
  type ResearchJob,
  roleName,
  taskBadge,
  taskLive,
} from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { LongMd, Md, Proposal } from '../../ui/Md.tsx';
import { Act, Badge, Blank, Head, Loaded, Note, Row, Section } from '../../ui/parts.tsx';
import { RunRow, TaskCard, TaskSteps } from './team.tsx';

interface OverviewData {
  readonly status: LabStatus;
  readonly tasks: readonly LabTask[];
  readonly approvals: readonly LabApproval[];
  readonly jobs: readonly ResearchJob[];
}

/** 끝난 작업을 접지 않고 보이는 수 */
const DONE_SHOWN = 2;

/** 현황: 승인할 일, 맡긴 작업, 실행 중인 일, 최근 완료 */
export function Overview({ project }: { readonly project: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}/harness`;
  const poll = usePoll<OverviewData>(
    `overview:${project}`,
    async () => {
      const [status, jobs] = await Promise.all([
        hub.get<LabStatus>('research', at),
        hub.get<readonly ResearchJob[]>('research', `/api/projects/${project}/jobs?limit=40`),
      ]);
      const [tasks, approvals] = status.enabled
        ? await Promise.all([
            hub.get<readonly LabTask[]>('research', `${at}/tasks`),
            hub.get<readonly LabApproval[]>('research', `${at}/approvals`),
          ])
        : [[], []];
      return { status, tasks, approvals, jobs };
    },
    (d) => (d?.status.managerBusy === true || d?.tasks.some((t) => taskLive(t.state)) === true ? 4000 : 8000),
  );
  return (
    <main>
      <Loaded from={poll}>
        {({ status, tasks, approvals, jobs }) => {
          const pending = approvals.filter((a) => a.state === 'PENDING');
          const ended = tasks.filter((t) => !taskLive(t.state));
          const shown = [...tasks.filter((t) => taskLive(t.state)), ...ended.slice(0, DONE_SHOWN)];
          const items = jobs.map((j) => jobItem(j, ''));
          const live = items.filter((i) => i.tone === 'run');
          const rest = items.filter((i) => i.tone !== 'run');
          const row = (i: (typeof items)[number]) => (
            <Row key={i.key} href={i.href} title={i.title} meta={i.meta} label={i.label} tone={i.tone} at={i.at} />
          );
          const card = (t: LabTask) => <TaskCard key={t.id} project={project} t={t} />;
          return (
            <>
              {pending.length > 0 && (
                <Section title="승인할 일" count={pending.length}>
                  {pending.map((a) => (
                    <ApprovalCard key={a.id} a={a} path={`${at}/approvals/${a.id}`} reload={poll.reload} />
                  ))}
                </Section>
              )}
              {!status.enabled && status.reason !== null && <Note>연구팀에 맡길 수 없습니다. {status.reason}</Note>}
              {shown.length > 0 && (
                <Section title="맡긴 작업">
                  {shown.map(card)}
                  {ended.length > DONE_SHOWN && (
                    <details>
                      <summary>끝난 작업 {ended.length - DONE_SHOWN}건 더 보기</summary>
                      {ended.slice(DONE_SHOWN).map(card)}
                    </details>
                  )}
                </Section>
              )}
              {live.length > 0 && (
                <Section title="실행 중" count={live.length}>
                  {live.map(row)}
                </Section>
              )}
              {rest.length > 0 && <Section title="최근 완료">{rest.map(row)}</Section>}
              {jobs.length === 0 && tasks.length === 0 && pending.length === 0 && (
                <Blank icon="list">「대화」에서 요청하거나 연구팀에 맡긴 일이 여기에 나옵니다.</Blank>
              )}
            </>
          );
        }}
      </Loaded>
    </main>
  );
}

function ApprovalCard({ a, path, reload }: { readonly a: LabApproval; readonly path: string; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [comment, setComment] = useState('');
  const decide = async (approved: boolean): Promise<string> => {
    await hub.act('research', 'POST', path, { approved, comment: comment.trim() === '' ? null : comment.trim() });
    await reload();
    return approved ? '승인했습니다.' : '거절했습니다.';
  };
  return (
    <div className="card wait">
      <p className="card-title">
        {a.title} <Badge tone="wait">{a.kindLabel}</Badge>
      </p>
      <p>{a.reason}</p>
      <Proposal text={a.proposal} />
      <label className="field">
        의견(선택)
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="actions">
        <Act kind="main" ask="이 제안을 승인할까요?" run={() => decide(true)}>
          승인
        </Act>
        <Act kind="danger" ask="이 제안을 거절할까요?" run={() => decide(false)}>
          거절
        </Act>
      </div>
    </div>
  );
}

export function LabTaskScreen({ project, id }: { readonly project: number; readonly id: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}/harness`;
  const poll = usePoll<LabTaskDetail>(
    `task:${project}:${id}`,
    () => hub.get('research', `${at}/tasks/${id}`),
    (d) => (d === null || taskLive(d.task.state) ? 4000 : null),
  );
  const task = poll.data?.task ?? null;
  return (
    <>
      <Head title={task === null ? '맡긴 작업' : `맡긴 작업(${roleName(task.role)})`} back={href('research', project)}>
        {task !== null && <Badge tone={taskBadge(task)}>{task.stateLabel}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {({ task: t, reports, runs }) => (
            <>
              <h2 className="title">{t.title}</h2>
              <TaskSteps t={t} />
              {t.note !== undefined && <p className="muted">{t.note}</p>}
              {t.error !== null && <Note tone="fail">{t.error}</Note>}
              {t.prUrl !== null && (
                <p className="links">
                  <a href={t.prUrl} target="_blank" rel="noreferrer">
                    PR 보기
                  </a>
                </p>
              )}
              <Section title="목표">
                <Md text={t.goal} />
                <p className="muted">끝났다고 볼 기준: {t.acceptance}</p>
              </Section>
              {t.submission !== null && (
                <Section title={`제출(${t.iteration}회차)`}>
                  <LongMd text={[t.submission.summary, t.submission.notes].filter((x) => x.trim() !== '').join('\n\n')} open={2500} />
                  {t.submission.files.length > 0 && <p className="muted">파일: {t.submission.files.join(', ')}</p>}
                </Section>
              )}
              {runs.length > 0 && (
                <Section title="이 작업의 실험">
                  {runs.map((r) => (
                    <RunRow key={r.id} r={r} path={`${at}/runs/${r.id}`} reload={poll.reload} />
                  ))}
                </Section>
              )}
              {reports.length > 0 && (
                <Section title="검증">
                  {[...reports].reverse().map((r) => (
                    <div className="card" key={r.id}>
                      <p className="card-title">
                        {r.iteration}회차{' '}
                        <Badge tone={r.verdict === 'pass' ? 'done' : 'fail'}>{r.verdict === 'pass' ? '통과' : '수정 필요'}</Badge>
                      </p>
                      <Md text={r.summary} />
                      {r.issues.map((i) => (
                        <p key={i.id}>
                          <b>{i.id}</b> {i.file}: {i.observed} {i.request}
                        </p>
                      ))}
                    </div>
                  ))}
                </Section>
              )}
              {taskLive(t.state) && (
                <Act
                  kind="danger"
                  ask="이 작업을 취소할까요?"
                  run={async () => {
                    await hub.act('research', 'POST', `${at}/tasks/${id}/cancel`);
                    await poll.reload();
                    return '작업을 취소했습니다.';
                  }}
                >
                  작업 취소
                </Act>
              )}
            </>
          )}
        </Loaded>
      </main>
    </>
  );
}
