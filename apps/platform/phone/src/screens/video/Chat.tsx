import { isLive, jobStatus } from '../../lib/format.ts';
import { HubRequestError } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { changeHref, type VideoChatTurn, type VideoJobDetail, type VideoView } from '../../lib/video.ts';
import { Composer, Turn, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Loaded, Row } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';

/** 프로젝트 채팅: 도는 작업과 결과물을 묻고, 일부만 고치라고 요청한다. 고친 판의 승인은 결과물 화면에서 한다 */
export function VideoChat({ project, seen }: { readonly project: number; readonly seen: VideoView | null }) {
  const hub = useHub();
  const at = `/api/projects/${project}/chat`;
  const poll = usePoll<{ readonly turns: readonly VideoChatTurn[] | null }>(
    `vchat:${project}`,
    async () => {
      try {
        return { turns: await hub.get<readonly VideoChatTurn[]>('video', at) };
      } catch (e) {
        // video 0.16.0 앞 판에는 이 주소가 없다
        if (e instanceof HubRequestError && e.status === 404) {
          return { turns: null };
        }
        throw e;
      }
    },
    (d) => (d === null || d.turns?.some((t) => isLive(t.status) || t.waitingFor !== null) === true ? 3000 : 12_000),
  );
  const turns = poll.data?.turns ?? null;
  const last = turns?.at(-1);
  useStickToEnd(last === undefined ? null : `${last.jobId}:${last.status}`);
  const post = async (path: string, done?: string): Promise<string | void> => {
    await hub.act('video', 'POST', path);
    await poll.reload();
    return done;
  };
  return (
    <>
      <main>
        <Loaded from={poll}>
          {(d) =>
            d.turns === null ? (
              <Empty>채팅은 PC의 영상 플랫폼을 0.16.0 이상으로 업데이트하면 사용할 수 있습니다.</Empty>
            ) : (
              <>
                {d.turns.length === 0 && <Empty>진행을 묻거나 「3번째 장면만 더 쉽게」처럼 일부만 수정해 달라고 요청하세요.</Empty>}
                {d.turns.map((t) => (
                  <div className="turn" key={t.jobId}>
                    {t.resumeOf !== null && <p className="muted">기다리던 작업이 끝나 이어서 진행합니다.</p>}
                    <Turn
                      mine={t.message}
                      at={t.createdAt}
                      answer={t.answer}
                      error={t.error}
                      status={t.answer !== null && t.status === 'DONE' ? null : jobStatus(t.status)}
                    >
                      {t.status === 'RUNNING' && <LiveChat id={t.jobId} />}
                      {isLive(t.status) && (
                        <Act kind="danger" ask="답변을 중단할까요?" run={() => post(`/api/jobs/${t.jobId}/abort`)}>
                          중단
                        </Act>
                      )}
                    </Turn>
                    {t.changes.map((c, i) => (
                      <Row
                        key={i}
                        href={changeHref(project, c.screen)}
                        title={`${c.label} 수정됨`}
                        meta={c.items.join(', ')}
                        label="확인하기"
                        tone="wait"
                      />
                    ))}
                    {t.waitingFor !== null && (
                      <div className="card">
                        <p>「{t.waitingFor.title}」 작업이 끝나면 이어서 진행합니다.</p>
                        <Act run={() => post(`${at}/${t.jobId}/cancel-wait`, '대기를 취소했습니다.')}>대기 취소</Act>
                      </div>
                    )}
                  </div>
                ))}
                {d.turns.length > 0 && !d.turns.some((t) => isLive(t.status)) && (
                  <div className="actions end">
                    <Act
                      ask="새 대화를 시작할까요? 지금까지의 내용은 이어지지 않고, 이전 메시지는 남습니다."
                      run={() => post(`${at}/reset`, '새 대화를 시작했습니다.')}
                    >
                      새 대화 시작
                    </Act>
                  </div>
                )}
              </>
            )
          }
        </Loaded>
      </main>
      {turns !== null && (
        <Composer
          placeholder="영상에 대해 묻거나 요청하기"
          send={async (message) => {
            await hub.act('video', 'POST', at, { message, screen: seen });
            await poll.reload();
          }}
        />
      )}
    </>
  );
}

/** 도는 답의 기록 */
function LiveChat({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`vlive:${id}`);
  usePoll(
    `vlive:${id}`,
    async () => {
      events.take((await hub.get<VideoJobDetail>('video', `/api/jobs/${id}`)).events);
      return true;
    },
    2500,
  );
  return <Timeline lines={events.lines} live />;
}
