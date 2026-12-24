import { useState } from 'react';

import { clip, clock, isLive, jobStatus } from '../../lib/format.ts';
import { HubRequestError } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { type ChatTurn, type Flow, type FlowItem, type LabStatus, turnsAsFlow } from '../../lib/research.ts';
import type { RawEvent } from '../../lib/timeline.ts';
import { Composer, Turn, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Loaded, Note } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';
import { HandoffCard, TaskCard } from './team.tsx';

/** 누구에게 보내는가: 대화의 Claude(실행, 웹 검색) 또는 연구팀 */
type To = 'RUN' | 'WEB' | 'TEAM';
interface ChatData {
  readonly flow: Flow;
  /** 연구팀에 맡길 수 있는가. 옛 연구 플랫폼에는 맡기는 길이 없다. */
  readonly team: boolean;
  readonly busy: boolean;
}

/** 프로젝트 대화: 대화 차례와 연구팀의 글, 맡긴 작업을 한 줄로 보인다. 도는 중에 보낸 글은 줄을 선다 */
export function ResearchChat({ project }: { readonly project: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}`;
  const [to, setTo] = useState<To>('RUN');
  /** 답하는 연구팀 글. 있으면 맡기기가 아니라 바로 말한다 */
  const [reply, setReply] = useState<string | null>(null);
  const poll = usePoll<ChatData>(
    `chat:${project}`,
    async () => {
      try {
        const [flow, status] = await Promise.all([
          hub.get<Flow>('research', `${at}/flow`),
          hub.get<LabStatus>('research', `${at}/harness`),
        ]);
        return { flow, team: status.enabled, busy: status.managerBusy };
      } catch (e) {
        // 흐름이 없는 옛 연구 플랫폼(0.20.0 보다 앞): 대화만 보인다
        if (e instanceof HubRequestError && e.status === 404) {
          return { flow: turnsAsFlow(await hub.get<readonly ChatTurn[]>('research', `${at}/chat`)), team: false, busy: false };
        }
        throw e;
      }
    },
    (d) => (d === null || d.busy || d.flow.items.some((i) => i.turn !== undefined && isLive(i.turn.status)) ? 3000 : 10_000),
  );
  const last = poll.data?.flow.items.at(-1);
  useStickToEnd(last === undefined ? null : `${last.key}:${last.turn?.status ?? ''}`);
  const choose = (next: To): void => {
    setTo(next);
    setReply(null);
  };
  const item = (i: FlowItem) => {
    if (i.turn !== undefined) {
      const t = i.turn;
      return (
        <div key={i.key}>
          <Turn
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
                ask="답변을 중단할까요?"
                run={async () => {
                  await hub.act('research', 'POST', `/api/jobs/${t.jobId}/abort`);
                  await poll.reload();
                }}
              >
                중단
              </Act>
            )}
          </Turn>
          {i.handoff != null && (
            <HandoffCard h={i.handoff} path={`${at}/harness/handoffs`} enabled={poll.data?.team === true} reload={poll.reload} />
          )}
        </div>
      );
    }
    if (i.task !== undefined) {
      return <TaskCard key={i.key} project={project} t={i.task} />;
    }
    if (i.notes !== undefined) {
      return (
        <details className="section" key={i.key}>
          <summary>진행 알림 {i.notes.length}건</summary>
          {i.notes.map((n) => (
            <p className="muted" key={n.id}>
              {clock(n.createdAt)} {n.text}
            </p>
          ))}
        </details>
      );
    }
    if (i.message !== undefined) {
      const m = i.message;
      if (i.type === 'alert') {
        return (
          <Note key={i.key} tone="wait">
            {m.text}
          </Note>
        );
      }
      return i.type === 'say' ? (
        <div className="bubble mine" key={i.key}>
          <p>{m.text}</p>
          <time>연구팀에게, {clock(m.createdAt)}</time>
        </div>
      ) : (
        <div className="bubble theirs" key={i.key}>
          <Badge tone="run">연구팀</Badge>
          <Md text={m.text} />
          <time>{clock(m.createdAt)}</time>
          {poll.data?.team === true && (
            <button
              type="button"
              className="btn plain"
              onClick={() => {
                setTo('TEAM');
                setReply(m.text);
              }}
            >
              답하기
            </button>
          )}
        </div>
      );
    }
    return i.type === 'new' ? (
      <p className="system" key={i.key}>
        새 대화
      </p>
    ) : null;
  };
  return (
    <>
      <main>
        <Loaded from={poll}>
          {({ flow: { items }, busy }) => (
            <>
              {items.length === 0 && <Empty>이 연구에 대해 묻거나 요청하세요. Claude가 프로젝트 폴더를 읽고 답합니다.</Empty>}
              {items.map(item)}
              {busy && <p className="working">연구팀이 답을 쓰는 중</p>}
              {items.length > 0 && items.at(-1)?.type !== 'new' && !items.some((i) => i.turn !== undefined && isLive(i.turn.status)) && (
                <div className="actions end">
                  <Act
                    ask="지금까지의 대화를 잊고 새로 시작할까요? 이전 메시지는 남습니다."
                    run={async () => {
                      await hub.act('research', 'POST', `${at}/chat/reset`);
                      await poll.reload();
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
        placeholder={to === 'TEAM' ? (reply === null ? '연구팀에 맡길 내용' : '연구팀에 답하기') : '연구에 대해 묻거나 요청하기'}
        send={async (message) => {
          if (to !== 'TEAM') {
            await hub.act('research', 'POST', `${at}/chat`, { message, mode: to });
          } else if (reply === null) {
            await hub.act('research', 'POST', `${at}/harness/handoffs`, { text: message });
          } else {
            await hub.act('research', 'POST', `${at}/harness/messages`, { text: message });
          }
          if (to === 'TEAM') {
            choose('RUN');
          }
          await poll.reload();
          return to === 'TEAM' ? '연구팀에 보냈습니다.' : undefined;
        }}
      >
        {to === 'TEAM' && (
          <p className="muted">
            {reply === null ? '이 대화의 내용도 함께 전달합니다.' : `답할 메시지: ${clip(reply.replaceAll('**', ''), 60)}`}
          </p>
        )}
        <div className="segments" role="radiogroup" aria-label="보낼 곳">
          {(
            [['RUN', '실행'], ['WEB', '웹 검색'], ...(poll.data?.team === true ? ([['TEAM', '연구팀에 맡기기']] as const) : [])] as const
          ).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={to === value} onClick={() => choose(value)}>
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
