import { useState } from 'react';

import {
  confirmOf,
  type DevSessionDetail,
  openReview,
  replyDelivered,
  type SessionChat,
  sessionRef,
  stateName,
  stateTone,
} from '../../lib/dev.ts';
import { clock } from '../../lib/format.ts';
import { HubRequestError, okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { Composer } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { DiffText, LongMd, Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';
import { useDevDetail } from './detail.ts';

/** 이슈 하나: 확인 대기에 답하고, 한 일을 보고, 멈춘다 */
export function SessionScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`session:${id}`);
  const detail = useDevDetail();
  const poll = usePoll<DevSessionDetail>(
    `session:${id}`,
    async () => {
      const d = await hub.get<DevSessionDetail>('dev', `/api/agent/sessions/${id}?afterId=${events.last()}&limit=500`);
      events.take(d.events);
      return d;
    },
    // 기록이 많이 밀렸으면(한 번에 500줄) 바로 이어 읽는다
    (d) => ((d?.events.length ?? 0) >= 500 ? 50 : d?.busy === true ? 2500 : 8000),
  );
  // 작업 중 대화(dev 3.10.0 부터). 앞 판에는 그 주소가 없어 404 다: 그때는 확인 대기의 답만 보낸다
  const chat = usePoll<SessionChat | null>(
    `chat:${id}`,
    () =>
      hub.get<SessionChat | null>('dev', `/api/agent/sessions/${id}/chat`).catch((e: unknown) => {
        if (e instanceof HubRequestError && e.status === 404) {
          return null;
        }
        throw e;
      }),
    (c) => (c === null || c.delivery === null ? 15_000 : 4000),
  );
  const say = async (text: string): Promise<string> => {
    const res = okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', `/api/agent/sessions/${id}/message`, { text }));
    await Promise.all([chat.reload(), poll.reload()]);
    return res.result;
  };
  const reply = async (text: string, note?: string): Promise<string> => {
    const res = replyDelivered(await hub.form('dev', '/api/issues-reply', { text, sessionId: id, note }));
    await poll.reload();
    if (!res.ok) {
      throw new HubRequestError(200, res.message);
    }
    return res.message;
  };
  const s = poll.data?.session ?? null;
  const confirm = s === null ? null : confirmOf(s);
  const open = s === null ? null : openReview(s, poll.data?.reviews);
  const busy = poll.data?.busy === true;
  return (
    <>
      <Head title={s === null ? '이슈' : sessionRef(s)} back="#/dev">
        {s !== null && <Badge tone={stateTone(s.state)}>{stateName(s.state)}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {(d) =>
            d.session === null ? (
              <Empty>없는 작업입니다.</Empty>
            ) : (
              <>
                <h2 className="title">{d.session.issueTitle ?? '(제목 없음)'}</h2>
                <p className="links">
                  {d.session.issueUrl !== null && (
                    <a href={d.session.issueUrl} target="_blank" rel="noreferrer">
                      이슈
                    </a>
                  )}
                  {d.session.prUrl !== null && (
                    <a href={d.session.prUrl} target="_blank" rel="noreferrer">
                      PR
                    </a>
                  )}
                </p>
                {d.session.lastError !== null && <Note tone="fail">{d.session.lastError}</Note>}
                {confirm !== null && (
                  <Section title={stateName(d.session.state)}>
                    {confirm.text !== null && <LongMd text={confirm.text} open={2500} />}
                    {open !== null && (
                      <Note tone="fail">
                        {open.title}
                        <ul>
                          {open.findings.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </Note>
                    )}
                    <div className="actions">
                      {confirm.action === 'merge' && (
                        <Act
                          kind={open === null ? 'main' : 'danger'}
                          ask={open === null ? '이 PR을 병합할까요?' : `${open.title} 그래도 병합할까요?`}
                          disabled={busy}
                          run={async () => {
                            const res = okOrThrow(
                              await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-merge', {
                                sessionId: id,
                                sha: d.session!.headSha,
                              }),
                            );
                            await poll.reload();
                            return res.result;
                          }}
                        >
                          병합
                        </Act>
                      )}
                      {confirm.action === 'proceed' && (
                        <Act kind="main" disabled={busy} run={() => reply('진행')}>
                          진행
                        </Act>
                      )}
                      {d.session.state === 'REVIEW_WAIT' && (
                        <Act disabled={busy} ask="코드는 그대로 두고 검증만 다시 할까요?" run={() => reply('검증')}>
                          검증만 다시
                        </Act>
                      )}
                    </div>
                    {d.session.state === 'REVIEW_WAIT' && <Diff id={id} />}
                  </Section>
                )}
                <Section
                  title="진행 기록"
                  aside={
                    d.session.active && (
                      <Act
                        kind="danger"
                        ask="이 작업을 중단할까요?"
                        run={async () => {
                          const res = await hub.form<{ result: string }>('dev', `/api/agent/sessions/${id}/abort`, {});
                          await poll.reload();
                          return res.result;
                        }}
                      >
                        중단
                      </Act>
                    )
                  }
                >
                  <Timeline lines={events.lines} live={busy} detail={detail} />
                </Section>
                {chat.data !== null && chat.data.items.length > 0 && (
                  <Section title="대화">
                    {chat.data.items.map((m) => (
                      <div className={`bubble ${m.from === 'user' ? 'mine' : 'theirs'}`} key={m.id}>
                        {m.from === 'user' ? <p>{m.text}</p> : <Md text={m.text} />}
                        <time>
                          {clock(m.at)}
                          {m.status === 'waiting' ? ', 전달 대기' : m.status === 'dropped' ? ', 전달하지 못함' : ''}
                        </time>
                      </div>
                    ))}
                  </Section>
                )}
              </>
            )
          }
        </Loaded>
      </main>
      {s?.active === true &&
        (chat.data !== null ? (
          <Composer placeholder="에이전트에게 말하기" blocked={chat.data.delivery === null ? chat.data.hint : null} send={say}>
            {/* 지금 보내면 어떻게 전해지는지(서버가 준 글) */}
            {chat.data.delivery !== null && <p className="blocked">{chat.data.hint}</p>}
          </Composer>
        ) : (
          <Composer
            placeholder={confirm === null ? '확인할 일이 생기면 답변할 수 있습니다' : '수정할 점을 입력해 보내기'}
            blocked={
              confirm === null ? '에이전트가 확인을 기다릴 때 메시지를 보낼 수 있습니다.' : busy ? '이전 답변을 처리하고 있습니다.' : null
            }
            send={(text) => reply(text)}
          />
        ))}
    </>
  );
}

/** 바뀐 코드(누를 때 읽는다) */
function Diff({ id }: { readonly id: number }) {
  const hub = useHub();
  const [diff, setDiff] = useState<string | null>(null);
  if (diff !== null) {
    return diff === '' ? <Empty>바뀐 코드가 없습니다.</Empty> : <DiffText text={diff} />;
  }
  return (
    <Act
      run={async () => {
        const d = await hub.get<{ available: boolean; diff: string }>('dev', `/api/agent/sessions/${id}/diff`);
        setDiff(d.diff.length > 60_000 ? `${d.diff.slice(0, 60_000)}\n(뒤는 PC 화면에서 보세요)` : d.diff);
      }}
    >
      바뀐 코드 보기
    </Act>
  );
}
