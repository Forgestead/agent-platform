import { isLive, jobStatus } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { videoJobKind, type VideoJobDetail } from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';

export function VideoJobScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`vjob:${id}`);
  const poll = usePoll<VideoJobDetail>(
    `vjob:${id}`,
    async () => {
      const d = await hub.get<VideoJobDetail>('video', `/api/jobs/${id}`);
      events.take(d.events);
      return d;
    },
    (d) => (d === null || isLive(d.job.status) ? 3000 : null),
  );
  const job = poll.data?.job ?? null;
  const st = job === null ? null : jobStatus(job.status);
  return (
    <>
      <Head title={job === null ? '작업' : videoJobKind(job.kind)} back={job === null ? '#/video' : href('video', job.projectId)}>
        {st !== null && <Badge tone={st.tone}>{st.label}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {({ job: j }) => (
            <>
              <h2 className="title">{j.title}</h2>
              {j.error !== null && <Note tone="fail">{j.error}</Note>}
              <Section
                title="한 일"
                aside={
                  isLive(j.status) && (
                    <Act
                      kind="danger"
                      ask="이 작업을 멈출까요?"
                      run={async () => {
                        const res = await hub.act<{ aborted: boolean }>('video', 'POST', `/api/jobs/${id}/abort`);
                        await poll.reload();
                        return res.aborted ? '작업을 멈췄습니다.' : '이미 끝난 작업입니다.';
                      }}
                    >
                      멈추기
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
