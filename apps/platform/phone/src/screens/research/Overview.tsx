import { useEffect, useState } from 'react';

import { HubRequestError } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import {
  jobItem,
  type LabApproval,
  type LabLoop,
  type LabRecap,
  type LabStatus,
  type LabTask,
  type LabTaskDetail,
  loopBadge,
  recapLines,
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
  /** 자동 진행이 없는 옛 연구 플랫폼(0.25.0 보다 앞)이면 null */
  readonly loop: LabLoop | null;
}

/** 끝난 작업을 접지 않고 보이는 수 */
const DONE_SHOWN = 2;

/** 현황: 결정할 일, 자동 진행, 작업, 실행 중인 일, 최근 완료 */
export function Overview({ project, closed }: { readonly project: number; readonly closed: boolean }) {
  const hub = useHub();
  const at = `/api/projects/${project}/harness`;
  const poll = usePoll<OverviewData>(
    `overview:${project}`,
    async () => {
      const [status, jobs] = await Promise.all([
        hub.get<LabStatus>('research', at),
        hub.get<readonly ResearchJob[]>('research', `/api/projects/${project}/jobs?limit=40`),
      ]);
      const [tasks, approvals, loop] = status.enabled
        ? await Promise.all([
            hub.get<readonly LabTask[]>('research', `${at}/tasks`),
            hub.get<readonly LabApproval[]>('research', `${at}/approvals`),
            hub.get<LabLoop>('research', `${at}/loop`).catch((e: unknown) => {
              if (e instanceof HubRequestError && e.status === 404) {
                return null;
              }
              throw e;
            }),
          ])
        : [[], [], null];
      return { status, tasks, approvals, jobs, loop };
    },
    (d) => (d?.status.managerBusy === true || d?.tasks.some((t) => taskLive(t.state)) === true ? 4000 : 8000),
  );
  return (
    <main>
      <Loaded from={poll}>
        {({ status, tasks, approvals, jobs, loop }) => {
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
              {closed && <Note>닫은 연구입니다. 기록을 읽을 수만 있습니다. 다시 열기는 PC에서 할 수 있습니다.</Note>}
              {!closed && pending.length > 0 && (
                <Section title="결정할 일" count={pending.length}>
                  {pending.map((a) => (
                    <ApprovalCard key={a.id} a={a} path={`${at}/approvals/${a.id}`} reload={poll.reload} />
                  ))}
                </Section>
              )}
              {!closed && <Recap path={`${at}/visit`} />}
              {!status.enabled && status.reason !== null && <Note>{status.reason}</Note>}
              {!closed && loop !== null && <LoopCard loop={loop} project={project} path={`${at}/loop`} reload={poll.reload} />}
              {shown.length > 0 && (
                <Section title="작업">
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
                <Blank icon="list">「대화」에서 요청하거나 에이전트가 진행하는 일이 여기에 나옵니다.</Blank>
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
  const [choice, setChoice] = useState<number | null>(null);
  const options = a.options ?? [];
  const decide = async (approved: boolean): Promise<string> => {
    await hub.act('research', 'POST', path, {
      approved,
      comment: comment.trim() === '' ? null : comment.trim(),
      ...(approved && choice !== null ? { choice } : {}),
    });
    await reload();
    return approved ? (options.length > 0 ? '저장했습니다.' : '승인했습니다.') : '거절했습니다.';
  };
  return (
    <div className="card wait">
      <p className="card-title">
        {a.title} <Badge tone="wait">{a.kindLabel}</Badge>
      </p>
      <p>{a.reason}</p>
      <Proposal text={a.proposal} />
      <Brief a={a} />
      {options.map((o, i) => (
        <label className="check" key={o.label}>
          <input type="radio" name={`a${a.id}`} checked={choice === i} onChange={() => setChoice(i)} />
          <span>
            <b>{o.label}</b>
            <br />
            <span className="muted">{o.effect}</span>
          </span>
        </label>
      ))}
      <label className="field">
        의견(선택)
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="actions">
        <Act
          kind="main"
          disabled={options.length > 0 && choice === null}
          ask={options.length > 0 ? '이대로 결정할까요?' : '이 제안을 승인할까요?'}
          run={() => decide(true)}
        >
          {options.length > 0 ? '결정' : '승인'}
        </Act>
        {options.length === 0 && (
          <Act kind="danger" ask="이 제안을 거절할까요?" run={() => decide(false)}>
            거절
          </Act>
        )}
      </div>
    </div>
  );
}

/** 정하기 전에 볼 자료. 그림과 원본 파일은 PC 에서 본다 */
function Brief({ a }: { readonly a: LabApproval }) {
  if (a.briefState === 'WRITING') {
    return <p className="muted">확인 자료를 준비하고 있습니다.</p>;
  }
  const b = a.brief;
  return b == null ? null : (
    <details>
      <summary>확인 자료 보기</summary>
      <p>
        <b>무엇을 정하나요</b>
        <br />
        {b.plain}
      </p>
      <p>
        <b>왜 지금 정하나요</b>
        <br />
        {b.why}
      </p>
      <p>
        <b>가장 약한 점</b>
        <br />
        {b.weakest}
      </p>
      <b>심사자가 물을 만한 것</b>
      <ul>
        {b.questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ul>
    </details>
  );
}

/** 지난번 이후: 마지막으로 본 뒤에 바뀐 것. 읽지 못하거나 최근에 본인 확인을 하지 않았거나 옛 연구 플랫폼이면 보이지 않는다 */
function Recap({ path }: { readonly path: string }) {
  const hub = useHub();
  const [recap, setRecap] = useState<LabRecap | null>(null);
  useEffect(() => {
    let live = true;
    hub.ask<{ readonly recap: LabRecap | null }>('research', path).then(
      (v) => (live ? setRecap(v.recap) : undefined),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [hub, path]);
  if (recap === null) {
    return null;
  }
  const done = async (): Promise<void> => {
    await hub.act('research', 'POST', `${path}/done`, {});
    setRecap(null);
  };
  return (
    <Section title="지난번 이후" aside={<Act run={done}>확인했습니다</Act>}>
      <div className="card">
        <ul>
          {recapLines(recap).map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

/** 자동 진행: 지금 하는 일, 다음 할 일, 시작과 일시정지. 한도와 시간대는 PC 의 프로젝트 설정에서 바꾼다 */
function LoopCard({
  loop,
  project,
  path,
  reload,
}: {
  readonly loop: LabLoop;
  readonly project: number;
  readonly path: string;
  readonly reload: () => Promise<void>;
}) {
  const hub = useHub();
  const badge = loopBadge(loop);
  const act = async (what: string, body: unknown, done: string): Promise<string> => {
    await hub.act('research', 'POST', `${path}/${what}`, body);
    await reload();
    return done;
  };
  const now = loop.current;
  return (
    <Section title="자동 진행">
      <div className="card">
        <p className="card-title">
          오늘 {loop.usedToday}/{loop.dailyRounds}회 <Badge tone={badge.tone}>{badge.label}</Badge>
        </p>
        {now?.state === 'CHOOSING' && <p className="working">다음 할 일을 정하는 중</p>}
        {now?.tasks.map((t) => (
          <p key={t.id}>
            <a href={href('research', project, 'task', t.id)}>{t.title}</a>
          </p>
        ))}
        {now !== null && now.reason !== '' && <p className="muted">{now.reason}</p>}
        {loop.hold !== null && <p className="muted">{loop.hold.text}</p>}
        {loop.next.length > 0 && <p className="muted">다음 할 일: {loop.next.join(', ')}</p>}
        <div className="actions">
          {loop.mode === 'ON' ? (
            <Act
              ask={
                loop.activeRuns > 0
                  ? `새 작업을 시작하지 않게 할까요? 실행 중인 실험 ${loop.activeRuns}개는 끝까지 실행합니다.`
                  : '새 작업을 시작하지 않게 할까요?'
              }
              run={() => act('pause', { stopRuns: false }, '일시정지했습니다.')}
            >
              일시정지
            </Act>
          ) : (
            <Act kind="main" run={() => act('start', {}, '자동 진행을 시작했습니다.')}>
              {loop.mode === 'OFF' ? '시작' : '재개'}
            </Act>
          )}
        </div>
      </div>
    </Section>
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
      <Head title={task === null ? '작업' : `작업(${roleName(task.role)})`} back={href('research', project)}>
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
