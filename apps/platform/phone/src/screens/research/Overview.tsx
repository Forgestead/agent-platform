import { useEffect, useState } from 'react';

import { clip, isLive } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import {
  type Claim,
  type ClaimCheck,
  claimLines,
  decisionsOf,
  jobRow,
  type LabApproval,
  type LabLoop,
  type LabRecap,
  type LabStatus,
  type LabTask,
  loopBadge,
  progressNumbers,
  recapLines,
  type ResearchJob,
  type ResearchOverview,
  STAGES,
  taskBadge,
  taskLive,
} from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { Fold, Folds, Steps } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Icon } from '../../ui/icons.tsx';
import { Act, Badge, Loaded, Note, Row, Section } from '../../ui/parts.tsx';

interface OverviewData {
  readonly ov: ResearchOverview;
  readonly status: LabStatus;
  readonly jobs: readonly ResearchJob[];
  readonly tasks: readonly LabTask[];
  readonly approvals: readonly LabApproval[];
  /** 아래는 옛 연구 플랫폼이나 기준 문서가 없는 연구에 없을 수 있다 */
  readonly loop: LabLoop | null;
  readonly claims: readonly Claim[];
  readonly check: ClaimCheck | null;
}

/** 현황: 정할 것, 어디까지 왔는지, 주장마다 어떤 상태인지, 지금 하는 일. 끝난 일은 접는다 */
export function Overview({ project, closed }: { readonly project: number; readonly closed: boolean }) {
  const hub = useHub();
  const base = `/api/projects/${project}`;
  const at = `${base}/harness`;
  const poll = usePoll<OverviewData>(
    `overview:${project}`,
    async () => {
      const get = <T,>(path: string): Promise<T> => hub.get<T>('research', path);
      const or = <T,>(path: string, none: T): Promise<T> => get<T>(path).catch(() => none);
      const [ov, status, jobs, check] = await Promise.all([
        get<ResearchOverview>(`${base}/overview`),
        get<LabStatus>(at),
        get<readonly ResearchJob[]>(`${base}/jobs?limit=20`),
        or<ClaimCheck | null>(`${base}/claim-check`, null),
      ]);
      const [tasks, approvals, loop, claims] = status.enabled
        ? await Promise.all([
            get<readonly LabTask[]>(`${at}/tasks`),
            get<readonly LabApproval[]>(`${at}/approvals`),
            or<LabLoop | null>(`${at}/loop`, null),
            or<readonly Claim[]>(`${at}/claims`, []),
          ])
        : [[], [], null, []];
      return { ov, status, jobs, tasks, approvals, loop, claims, check };
    },
    (d) => (d?.status.managerBusy === true || d?.tasks.some((t) => taskLive(t.state)) === true ? 6000 : 12_000),
  );
  return (
    <main>
      <Loaded from={poll}>
        {({ ov, status, jobs, tasks, approvals, loop, claims, check }) => {
          const { stage, question } = ov.project;
          const decisions = closed ? [] : decisionsOf(project, stage, { asks: check?.asks ?? [], approvals, waiting: ov.waiting });
          const step = STAGES.findIndex(([id]) => id === stage);
          const lines = claimLines(claims, check);
          const ended = tasks.filter((t) => !taskLive(t.state));
          const past = jobs.filter((j) => !isLive(j.status));
          const task = (t: LabTask) => (
            <Row
              key={`t${t.id}`}
              href={href('research', project, 'task', t.id)}
              title={t.title}
              label={t.stateLabel}
              tone={taskBadge(t)}
              at={t.updatedAt}
            />
          );
          return (
            <>
              {closed && <Note>닫은 연구입니다. 기록을 읽을 수만 있습니다. 다시 열기는 PC에서 할 수 있습니다.</Note>}
              {!closed && (
                <Section title={decisions.length === 0 ? '지금 결정할 것이 없습니다' : `결정할 것 ${decisions.length}`}>
                  {decisions.map((d, i) => (
                    <a key={d.href} className={i === 0 ? 'todo-first' : 'row'} href={d.href}>
                      <span className="row-main">
                        <span className="todo-ask">{d.tag}</span>
                        <strong className="row-title">{d.question}</strong>
                        <small className="row-meta two">{d.note}</small>
                      </span>
                      {i === 0 ? <span className="btn main">판단하기</span> : <Icon name="chevron" className="chevron" />}
                    </a>
                  ))}
                </Section>
              )}
              <Section title="연구 과정" aside={<span className="muted">{`${STAGES.length}단계 중 ${step + 1}단계`}</span>}>
                <div className="card">
                  <p className="stage-now">{STAGES[step]?.[1] ?? stage}</p>
                  <Steps steps={STAGES.map(([, label]) => label)} step={step} />
                  <ul className="numbers">
                    {progressNumbers(ov.counts, claims).map((n) => (
                      <li key={n.label}>
                        <b>
                          {n.value}
                          <small>{n.of}</small>
                        </b>
                        {n.label}
                      </li>
                    ))}
                  </ul>
                  {question !== null && <p className="card-note">{clip(question, 120)}</p>}
                </div>
              </Section>
              {lines.length > 0 && (
                <Section title="주장 한눈에 보기">
                  <ul className="claims">
                    {lines.map((c) => (
                      <li key={c.id}>
                        <span>
                          <b>{c.name}</b>
                          {c.meaning !== '' && <small>{c.meaning}</small>}
                        </span>
                        <Badge tone={c.tone}>{c.label}</Badge>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {!status.enabled && status.reason !== null && <Note>{status.reason}</Note>}
              {!closed && (loop !== null || jobs.length > past.length || ended.length < tasks.length) && (
                <Section title="지금 하는 일">
                  {tasks.filter((t) => taskLive(t.state)).map(task)}
                  {jobs
                    .filter((j) => isLive(j.status) && !j.kind.startsWith('H_'))
                    .map((j) => (
                      <Row key={`j${j.id}`} {...jobRow(j)} />
                    ))}
                  {loop !== null && <Loop loop={loop} path={`${at}/loop`} reload={poll.reload} />}
                </Section>
              )}
              {!closed && <Recap path={`${at}/visit`} />}
              <Folds>
                {ov.findings.length > 0 && (
                  <Fold title={`발견 ${ov.findings.length}개`}>
                    <ul>
                      {ov.findings.slice(0, 20).map((f) => (
                        <li key={f.id}>{f.text}</li>
                      ))}
                    </ul>
                  </Fold>
                )}
                {ended.length > 0 && <Fold title={`완료한 작업 ${ended.length}건`}>{ended.map(task)}</Fold>}
                {past.length > 0 && (
                  <Fold title="최근 기록">
                    {past.map((j) => (
                      <Row key={j.id} {...jobRow(j)} />
                    ))}
                  </Fold>
                )}
              </Folds>
            </>
          );
        }}
      </Loaded>
    </main>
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
        <ul className="plain">
          {recapLines(recap).map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

/** 자동 진행 한 묶음: 상태, 이유나 다음 할 일 한 줄, 시작과 일시정지. 한도와 시간대는 PC 의 프로젝트 설정에서 바꾼다 */
function Loop({ loop, path, reload }: { readonly loop: LabLoop; readonly path: string; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const badge = loopBadge(loop);
  const act = async (what: string, body: unknown, done: string): Promise<string> => {
    await hub.act('research', 'POST', `${path}/${what}`, body);
    await reload();
    return done;
  };
  const line =
    loop.current?.state === 'CHOOSING'
      ? '다음 할 일을 정하는 중입니다.'
      : (loop.hold?.text ?? (loop.next.length > 0 ? `다음: ${loop.next.join(', ')}` : (loop.current?.reason ?? '')));
  return (
    <div className="card">
      <p className="card-title">
        자동 진행 <Badge tone={badge.tone}>{badge.label}</Badge>
      </p>
      <p className="muted">
        오늘 {loop.usedToday}/{loop.dailyRounds}회. {line}
      </p>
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
        <Act run={() => act('start', {}, '자동 진행을 시작했습니다.')}>{loop.mode === 'OFF' ? '시작' : '재개'}</Act>
      )}
    </div>
  );
}
