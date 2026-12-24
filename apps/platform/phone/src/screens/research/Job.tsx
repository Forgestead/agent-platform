import { isLive, jobStatus } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { jobTitle, type ResearchJob, researchJobKind } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import type { RawEvent } from '../../lib/timeline.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { LongMd } from '../../ui/Md.tsx';
import { Act, Badge, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';

const CHATS = new Set(['CHAT', 'CHAT_RUN', 'H_MANAGER']);
const TEAM = new Set(['H_WORK', 'H_VERIFY']);

export function ResearchJobScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`rjob:${id}`);
  const poll = usePoll<ResearchJob>(
    `rjob:${id}`,
    async () => {
      const [job, fresh] = await Promise.all([
        hub.get<ResearchJob>('research', `/api/jobs/${id}`),
        hub.get<readonly RawEvent[]>('research', `/api/jobs/${id}/events?after=${events.last()}`),
      ]);
      events.take(fresh);
      return job;
    },
    (j) => (j === null || isLive(j.status) ? 2500 : null),
  );
  const job = poll.data;
  const project = job?.projectId ?? null;
  const st = job === null ? null : jobStatus(job.status);
  return (
    <>
      <Head title={job === null ? '작업' : researchJobKind(job.kind)} back={project === null ? '#/research' : href('research', project)}>
        {st !== null && <Badge tone={st.tone}>{st.label}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {(j) => (
            <>
              <h2 className="title">{jobTitle(j)}</h2>
              {j.error !== null && <Note tone="fail">{j.error}</Note>}
              {project !== null && (CHATS.has(j.kind) || TEAM.has(j.kind)) && (
                <div className="actions">
                  <a className="btn main" href={CHATS.has(j.kind) ? href('research', project, 'chat') : href('research', project)}>
                    {CHATS.has(j.kind) ? '대화로 가기' : '맡긴 작업 보기'}
                  </a>
                </div>
              )}
              {j.answer !== null && (
                <Section title="답">
                  <LongMd text={j.answer} open={3000} />
                </Section>
              )}
              <Section
                title="진행 기록"
                aside={
                  isLive(j.status) && (
                    <Act
                      kind="danger"
                      ask="이 작업을 중단할까요?"
                      run={async () => {
                        const res = await hub.act<{ aborted: boolean }>('research', 'POST', `/api/jobs/${id}/abort`);
                        await poll.reload();
                        return res.aborted ? '작업을 중단했습니다.' : '이미 끝난 작업입니다.';
                      }}
                    >
                      중단
                    </Act>
                  )
                }
              >
                <Timeline lines={events.lines} live={isLive(j.status)} />
              </Section>
            </>
          )}
        </Loaded>
      </main>
    </>
  );
}
