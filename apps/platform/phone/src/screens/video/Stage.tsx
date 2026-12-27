import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { type StageName, STAGES, type StageView, VERSION_STATUS, viewOfStage } from '../../lib/video.ts';
import { Callout, Foot } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Head, Loaded, Row, Tabs } from '../../ui/parts.tsx';
import { Write } from '../../ui/Sheet.tsx';
import { Check } from './Check.tsx';

/** 기획, 대본, 장면 가운데 하나: 답할 질문, 검증, 글을 차례로 보고 아래 단추로 승인하거나 고치게 한다 */
export function StageScreen({ project, stage }: { readonly project: number; readonly stage: StageName }) {
  const hub = useHub();
  const at = `/api/projects/${project}/stages/${viewOfStage(stage)}`;
  const poll = usePoll<StageView>(
    `stage:${project}:${stage}`,
    () => hub.get('video', at),
    (s) => (s?.activeJob === null ? 12_000 : 5000),
  );
  const s = poll.data;
  const current = s?.versions.find((v) => v.id === s.currentId) ?? null;
  const doc = usePoll<string | null>(
    `doc:${current?.id ?? 0}`,
    () => (current === null ? Promise.resolve(null) : hub.getText('video', `${at}/versions/${current.id}/export?format=md`)),
    null,
  );
  const send = async (path: string, body: unknown, done: string): Promise<string> => {
    await hub.act('video', 'POST', path, body);
    await poll.reload();
    return done;
  };
  const label = STAGES.find((x) => x.name === stage)!.label;
  const link = (name: StageName): string => href('video', project, viewOfStage(name));
  const status = current === null ? null : (VERSION_STATUS[current.status] ?? { label: current.status, tone: 'muted' as const });
  const version = `${at}/versions/${current?.id ?? 0}`;
  const can = { run: s?.actions.run === null, approve: current !== null && s?.actions.approve === null };
  const feedback = current !== null && s?.actions.feedback === null;
  return (
    <>
      <Head title={current === null ? label : `${label} 버전 ${current.version}`} back={href('video', project)}>
        {status !== null && <Badge tone={status.tone}>{status.label}</Badge>}
      </Head>
      <Tabs items={STAGES.map((x) => ({ href: link(x.name), label: x.label }))} current={link(stage)} />
      <main>
        <Loaded from={poll}>
          {(d) => (
            <>
              {d.activeJob !== null && (
                <Row
                  href={href('video', 'job', d.activeJob.id)}
                  title={d.activeJob.title}
                  meta="눌러서 진행 보기"
                  label="실행 중"
                  tone="run"
                />
              )}
              {d.questions
                .filter((q) => q.status === 'OPEN')
                .map((q) => (
                  <Callout key={q.id} kind="wait" title={q.text}>
                    <p>{q.why}</p>
                    <Write
                      label="답하기"
                      title={q.text}
                      sends={[
                        {
                          label: '답 보내기',
                          run: (answer) => send(`/api/projects/${project}/questions/${q.id}/answer`, { answer }, '답을 남겼습니다.'),
                        },
                      ]}
                    />
                  </Callout>
                ))}
              {current === null ? (
                <Empty>아직 만든 버전이 없습니다.</Empty>
              ) : (
                <>
                  {current.check != null && (
                    <Check
                      check={current.check}
                      fix={feedback ? (findings) => send(`${version}/fix`, { findings }, '지적을 반영해 다시 만들기 시작했습니다.') : null}
                    />
                  )}
                  <div className="card">
                    <Loaded from={doc}>{(md) => <Md text={md ?? ''} />}</Loaded>
                  </div>
                </>
              )}
            </>
          )}
        </Loaded>
      </main>
      {(can.run || can.approve || feedback) && (
        <Foot>
          {feedback && (
            <Write
              label="수정 요청"
              title="무엇을 고칠까요?"
              sends={[
                {
                  label: '수정해서 다시 만들기',
                  run: (text) => send(`${version}/feedback`, { text, comments: [] }, '수정한 버전을 만들기 시작했습니다.'),
                },
              ]}
            />
          )}
          {can.run && (
            <Act kind={can.approve ? 'plain' : 'main'} run={() => send(`${at}/run`, undefined, '작업을 시작했습니다.')}>
              {current === null ? '만들기' : '다시 만들기'}
            </Act>
          )}
          {can.approve && (
            <Act kind="main" run={() => send(`${version}/approve`, undefined, '승인했습니다.')}>
              승인
            </Act>
          )}
        </Foot>
      )}
    </>
  );
}
