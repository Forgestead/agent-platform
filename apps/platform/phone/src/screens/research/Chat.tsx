import { useState } from 'react';

import { isLive, jobStatus } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import type { ChatMode, ChatTurn } from '../../lib/research.ts';
import type { RawEvent } from '../../lib/timeline.ts';
import { Composer, Turn, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Loaded } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';

/** 프로젝트 대화. 도는 중에 보낸 글은 줄을 선다 */
export function ResearchChat({ project }: { readonly project: number }) {
  const hub = useHub();
  const [mode, setMode] = useState<ChatMode>('RUN');
  const poll = usePoll<readonly ChatTurn[]>(
    `chat:${project}`,
    () => hub.get('research', `/api/projects/${project}/chat`),
    (t) => (t === null || t.some((x) => isLive(x.status)) ? 3000 : 12_000),
  );
  const last = poll.data?.at(-1);
  useStickToEnd(last === undefined ? null : `${last.jobId}:${last.status}`);
  return (
    <>
      <main>
        <Loaded from={poll}>
          {(turns) => (
            <>
              {turns.length === 0 && <Empty>이 연구에 대해 묻거나 시키세요. Claude가 프로젝트 폴더를 읽고 답합니다.</Empty>}
              {turns.map((t) => (
                <Turn
                  key={t.jobId}
                  mine={t.message}
                  at={t.createdAt}
                  answer={t.answer}
                  error={t.error}
                  status={t.answer !== null && t.status === 'DONE' ? null : jobStatus(t.status)}
                >
                  {t.status === 'RUNNING' && <LiveJob id={t.jobId} />}
                  {isLive(t.status) && (
                    <Act
                      kind="danger"
                      ask="이 답을 멈출까요?"
                      run={async () => {
                        await hub.act('research', 'POST', `/api/jobs/${t.jobId}/abort`);
                        await poll.reload();
                      }}
                    >
                      멈추기
                    </Act>
                  )}
                </Turn>
              ))}
              {turns.length > 0 && !turns.some((t) => isLive(t.status)) && (
                <div className="actions end">
                  <Act
                    ask="지금까지의 대화를 잊고 새로 시작할까요? 이전 메시지는 남습니다."
                    run={async () => {
                      await hub.act('research', 'POST', `/api/projects/${project}/chat/reset`);
                      return '다음 메시지부터 새 대화입니다.';
                    }}
                  >
                    새 대화 시작
                  </Act>
                </div>
              )}
            </>
          )}
        </Loaded>
      </main>
      <Composer
        placeholder="연구에 대해 묻거나 시키기"
        send={async (message) => {
          await hub.act('research', 'POST', `/api/projects/${project}/chat`, { message, mode });
          await poll.reload();
        }}
      >
        <div className="segments" role="radiogroup" aria-label="대화 방식">
          {(
            [
              ['RUN', '실행'],
              ['WEB', '웹 검색'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}>
              {label}
            </button>
          ))}
        </div>
      </Composer>
    </>
  );
}

/** 도는 작업 하나의 기록 */
export function LiveJob({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`live:${id}`);
  usePoll(
    `live:${id}`,
    async () => {
      events.take(await hub.get<readonly RawEvent[]>('research', `/api/jobs/${id}/events?after=${events.last()}`));
      return true;
    },
    2500,
  );
  return <Timeline lines={events.lines} live />;
}
