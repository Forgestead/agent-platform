import { usePoll } from '../../lib/poll.ts';
import { type LabTaskDetail, roleName, taskBadge, taskLive } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { Block, Fold, Folds, Lead } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { RunRow, TaskSteps } from './team.tsx';

/** 에이전트의 작업 하나: 결과와 검증을 먼저, 목표와 기준은 접어서 */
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
      <Head title="작업" back={href('research', project)}>
        {task !== null && <Badge tone={taskBadge(task)}>{task.stateLabel}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {({ task: t, reports, runs }) => (
            <>
              <Lead tag={roleName(t.role)} title={t.title}>
                <TaskSteps t={t} />
                {t.note !== undefined && <p className="lead-note">{t.note}</p>}
              </Lead>
              {t.error !== null && <Note tone="fail">{t.error}</Note>}
              {t.prUrl !== null && (
                <p className="links">
                  <a href={t.prUrl} target="_blank" rel="noreferrer">
                    PR 보기
                  </a>
                </p>
              )}
              {t.submission !== null && (
                <Block title={t.iteration > 1 ? `결과(${t.iteration}회차)` : '결과'}>
                  <Md text={t.submission.summary} />
                </Block>
              )}
              {reports.length > 0 && (
                <Block title="검증">
                  {[...reports].reverse().map((r, i) => (
                    <Folds key={r.id}>
                      <Fold title={`${r.iteration}회차: ${r.verdict === 'pass' ? '통과' : '수정 필요'}`} open={i === 0}>
                        <Md text={r.summary} />
                        {r.issues.map((x) => (
                          <div className="finding" key={x.id}>
                            <b>{x.observed}</b>
                            <p>{x.request}</p>
                            <small>
                              {x.id}, {x.file}
                            </small>
                          </div>
                        ))}
                      </Fold>
                    </Folds>
                  ))}
                </Block>
              )}
              {runs.length > 0 && (
                <Section title="이 작업의 실험">
                  {runs.map((r) => (
                    <RunRow key={r.id} r={r} path={`${at}/runs/${r.id}`} reload={poll.reload} />
                  ))}
                </Section>
              )}
              <Folds>
                <Fold title="목표" open={t.submission === null}>
                  <Md text={t.goal} />
                </Fold>
                <Fold title="끝났다고 볼 기준">
                  <Md text={t.acceptance} />
                </Fold>
              </Folds>
              {t.submission !== null && (t.submission.notes.trim() !== '' || t.submission.files.length > 0) && (
                <Folds>
                  <Fold title="참고와 파일">
                    <Md text={t.submission.notes} />
                    {t.submission.files.length > 0 && <p className="muted">파일: {t.submission.files.join(', ')}</p>}
                  </Fold>
                </Folds>
              )}
              {taskLive(t.state) && (
                <div className="actions end">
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
                </div>
              )}
            </>
          )}
        </Loaded>
      </main>
    </>
  );
}
