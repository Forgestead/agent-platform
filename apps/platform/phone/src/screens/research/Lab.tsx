import { useState } from 'react';

import { clock } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import {
  type LabApproval,
  type LabMessage,
  type LabRun,
  type LabStatus,
  type LabTask,
  type LabTaskDetail,
  roleName,
  taskLive,
  taskTone,
} from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { Composer, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { LongMd, Md, Proposal } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Head, Loaded, Note, Row, Section } from '../../ui/parts.tsx';

interface LabData {
  readonly status: LabStatus;
  readonly messages: readonly LabMessage[];
  readonly tasks: readonly LabTask[];
  readonly approvals: readonly LabApproval[];
}

/** 연구실: 승인할 것, 맡긴 작업, Manager 와의 대화 */
export function Lab({ project }: { readonly project: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}/harness`;
  const poll = usePoll<LabData>(
    `lab:${project}`,
    async () => {
      const status = await hub.get<LabStatus>('research', at);
      if (!status.enabled) {
        return { status, messages: [], tasks: [], approvals: [] };
      }
      const [messages, tasks, approvals] = await Promise.all([
        hub.get<readonly LabMessage[]>('research', `${at}/messages`),
        hub.get<readonly LabTask[]>('research', `${at}/tasks`),
        hub.get<readonly LabApproval[]>('research', `${at}/approvals`),
      ]);
      return { status, messages, tasks, approvals };
    },
    (d) => (d?.status.managerBusy === true || d?.tasks.some((t) => taskLive(t.state)) === true ? 4000 : 12_000),
  );
  const d = poll.data;
  const pending = d?.approvals.filter((a) => a.state === 'PENDING') ?? [];
  // 승인할 것이 있으면 위에서 열어 그것부터 보인다
  useStickToEnd(d === null ? null : `${d.messages.at(-1)?.id ?? 0}`, pending.length === 0);
  const live = d?.tasks.filter((t) => taskLive(t.state)) ?? [];
  const ended = d?.tasks.filter((t) => !taskLive(t.state)) ?? [];
  const taskRow = (t: LabTask) => (
    <Row
      key={t.id}
      href={href('research', project, 'task', t.id)}
      title={t.title}
      meta={roleName(t.role)}
      label={t.stateLabel}
      tone={taskTone(t.state)}
      at={t.updatedAt}
    />
  );
  return (
    <>
      <main>
        <Loaded from={poll}>
          {({ status, messages }) =>
            !status.enabled ? (
              <Note tone="wait">{status.reason ?? '이 프로젝트에서는 연구실을 쓸 수 없습니다.'}</Note>
            ) : (
              <>
                {pending.map((a) => (
                  <ApprovalCard key={a.id} a={a} path={`${at}/approvals/${a.id}`} reload={poll.reload} />
                ))}
                {live.length > 0 && <Section title="진행 중인 작업">{live.map(taskRow)}</Section>}
                {ended.length > 0 && (
                  <details className="section">
                    <summary>끝난 작업 {ended.length}건</summary>
                    {ended.map(taskRow)}
                  </details>
                )}
                <Section title="Manager">
                  {messages.length === 0 && <Empty>Manager 에게 목표를 말하면 작업으로 나눠 맡기고 검증까지 이끕니다.</Empty>}
                  {messages.map((m) =>
                    m.author === 'system' ? (
                      <p className="system" key={m.id}>
                        {m.text}
                      </p>
                    ) : (
                      <div className={`bubble ${m.author === 'user' ? 'mine' : 'theirs'}`} key={m.id}>
                        {m.author === 'user' ? <p>{m.text}</p> : <Md text={m.text} />}
                        <time>{clock(m.createdAt)}</time>
                      </div>
                    ),
                  )}
                  {status.managerBusy && <p className="working">Manager 가 생각하는 중</p>}
                </Section>
              </>
            )
          }
        </Loaded>
      </main>
      {d?.status.enabled === true && (
        <Composer
          placeholder="Manager 에게 말하기"
          send={async (text) => {
            await hub.act('research', 'POST', `${at}/messages`, { text });
            await poll.reload();
          }}
        />
      )}
    </>
  );
}

function ApprovalCard({ a, path, reload }: { readonly a: LabApproval; readonly path: string; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [comment, setComment] = useState('');
  const decide = async (approved: boolean): Promise<string> => {
    await hub.act('research', 'POST', path, { approved, comment: comment.trim() === '' ? null : comment.trim() });
    await reload();
    return approved ? '승인했습니다.' : '거부했습니다.';
  };
  return (
    <div className="card wait">
      <p className="card-title">
        {a.title} <Badge tone="wait">{a.kindLabel}</Badge>
      </p>
      <p>{a.reason}</p>
      <Proposal text={a.proposal} />
      <label className="field">
        덧붙일 말(없어도 됩니다)
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="actions">
        <Act kind="main" ask="이 제안을 승인할까요?" run={() => decide(true)}>
          승인
        </Act>
        <Act kind="danger" ask="이 제안을 거부할까요?" run={() => decide(false)}>
          거부
        </Act>
      </div>
    </div>
  );
}

const runTone = (s: string) => (s === 'DONE' ? 'done' : s === 'FAILED' ? 'fail' : s === 'STOPPED' ? 'muted' : 'run');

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
      <Head title={task === null ? '연구 작업' : `${roleName(task.role)} 작업`} back={href('research', project, 'lab')}>
        {task !== null && <Badge tone={taskTone(task.state)}>{task.stateLabel}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {({ task: t, reports, runs }) => (
            <>
              <h2 className="title">{t.title}</h2>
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
                <Section title="실험 실행">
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
                        <Badge tone={r.verdict === 'pass' ? 'done' : 'fail'}>{r.verdict === 'pass' ? '통과' : '고칠 것 있음'}</Badge>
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

function RunRow({ r, path, reload }: { readonly r: LabRun; readonly path: string; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const live = r.state === 'STARTING' || r.state === 'RUNNING';
  return (
    <div className="card">
      <p className="card-title">
        {r.profile} <Badge tone={runTone(r.state)}>{r.stateLabel}</Badge>
      </p>
      <p className="muted">{r.total === null ? `${r.done}개 끝남` : `${r.total}개 중 ${r.done}개 끝남`}</p>
      {r.error !== null && <p className="error">{r.error}</p>}
      {live && (
        <Act
          kind="danger"
          ask="이 실험을 멈출까요?"
          run={async () => {
            await hub.act('research', 'POST', `${path}/stop`);
            await reload();
            return '실험을 멈췄습니다.';
          }}
        >
          멈추기
        </Act>
      )}
    </div>
  );
}
