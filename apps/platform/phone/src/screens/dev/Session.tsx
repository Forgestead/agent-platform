import { answersText } from '@forgestead/ui/design/brief.ts';
import { FilesTable, GlanceBody, GlanceTop, Questions } from '@forgestead/ui/design/DesignGlance.tsx';
import { useState } from 'react';

import {
  askState,
  briefOf,
  type DevSession,
  type DevSessionDetail,
  kindName,
  mergeOf,
  openReview,
  type Part,
  type PlanList,
  type PlanRow,
  replyDelivered,
  type SessionBrief,
  type SessionChat,
  sessionRef,
  type SessionStep,
  stateName,
  stateTone,
  stepOf,
  type WorkspaceThreadRow,
} from '../../lib/dev.ts';
import { clip, clock } from '../../lib/format.ts';
import { HubRequestError, okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { Composer } from '../../ui/Chat.tsx';
import { Block, Callout, Checks, Fold, Folds, Foot, Lead } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Icon } from '../../ui/icons.tsx';
import { DiffText, Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Head, Loaded, Note, Row } from '../../ui/parts.tsx';
import { Write } from '../../ui/Sheet.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';
import { useDevDetail } from './detail.ts';

const TAGS: Readonly<Record<SessionStep, string>> = { design: '설계 확인', review: '변경 확인', merge: '병합 확인' };

/** 「정할 것」에서 고른 답(질문 번호 → 선택지 번호) */
type Picks = Readonly<Record<number, number>>;

/** 이슈 하나: 확인할 차례면 정할 것과 핵심만 먼저 보이고, 아래 단추로 정한다. 근거와 진행 기록은 접어 둔다 */
export function SessionScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`session:${id}`);
  const detail = useDevDetail();
  const [picked, setPicked] = useState<{ readonly of: string; readonly at: Picks }>({ of: '', at: {} });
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
  // 작업 중 대화(dev 3.10.0 부터). 앞 판에는 그 주소가 없어 404 다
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
  // 이 이슈를 만든 계획(dev 3.35.0 부터)과 이 작업에서 시작한 코드 대화(3.36.0 부터). 앞 판이면 보이지 않는다
  const context = usePoll(
    `context:${id}`,
    async () => {
      const [plans, code] = await Promise.all([
        hub.get<PlanList>('dev', '/api/plans').catch(() => null),
        hub.get<readonly WorkspaceThreadRow[]>('dev', `/api/workspaces/of-issue/${id}`).catch(() => []),
      ]);
      return { plan: plans?.plans.find((p) => p.sessionIds?.includes(id) === true) ?? null, code };
    },
    15_000,
  );
  const code = context.data?.code ?? [];
  const say = async (text: string): Promise<void> => {
    okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', `/api/agent/sessions/${id}/message`, { text }));
    await Promise.all([chat.reload(), poll.reload()]);
  };
  const reply = async (done: string, text: string, note?: string): Promise<string> => {
    const res = replyDelivered(await hub.form('dev', '/api/issues-reply', { text, sessionId: id, note }));
    await poll.reload();
    if (!res.ok) {
      throw new HubRequestError(200, res.message);
    }
    return done;
  };
  const merge = async (sha: string | null): Promise<string> => {
    okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-merge', { sessionId: id, sha }));
    await poll.reload();
    return '병합을 시작했습니다.';
  };
  const s = poll.data?.session ?? null;
  const step = s === null ? null : stepOf(s);
  // 고른 답은 그 설계안의 것이다. 설계를 다시 받으면 버린다
  const of = s?.designText ?? '';
  const picks = picked.of === of ? picked.at : {};
  const choices = step === 'design' ? briefOf('design', of).choices : null;
  const answers = choices === null ? '' : answersText(choices, picks);
  const open = s === null ? null : openReview(s, poll.data?.reviews);
  const busy = poll.data?.busy === true;
  const talk = chat.data?.items ?? [];
  return (
    <>
      <Head title={s === null ? '이슈' : sessionRef(s)} back="#/dev">
        {s !== null && step === null && <Badge tone={stateTone(s.state)}>{stateName(s.state)}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {(d) =>
            d.session === null ? (
              <Empty>없는 작업입니다.</Empty>
            ) : (
              <>
                <Lead
                  tag={step === null ? '이슈' : TAGS[step]}
                  place={kindName(d.session.designText)}
                  title={d.session.issueTitle ?? '(제목 없음)'}
                >
                  <Links s={d.session} plan={context.data?.plan ?? null} />
                </Lead>
                {d.session.lastError !== null && <Note tone="fail">{d.session.lastError}</Note>}
                {step === 'design' && (
                  <Design text={d.session.designText} picks={picks} onPick={(q, o) => setPicked({ of, at: { ...picks, [q]: o } })} />
                )}
                {step === 'review' && (
                  <Review s={d.session}>
                    <Act
                      disabled={busy}
                      ask="검증을 다시 실행할까요? 코드는 바꾸지 않습니다."
                      run={() => reply('검증을 다시 시작했습니다.', '검증')}
                    >
                      검증 다시 실행
                    </Act>
                  </Review>
                )}
                {open !== null && (
                  <Callout kind="wait" title={open.title}>
                    <ul>
                      {open.findings.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </Callout>
                )}
                {step === 'merge' && <Merge s={d.session} />}
                {step === null && d.session.changeSummary !== null && <Parts parts={briefOf('review', d.session.changeSummary).main} />}
                <Folds>
                  {step === null && d.session.designText !== null && (
                    <Fold title="설계">
                      <DesignText text={d.session.designText} />
                    </Fold>
                  )}
                  <Fold title="진행 기록" open={step === null && busy}>
                    <Timeline lines={events.lines} live={busy} detail={detail} />
                  </Fold>
                  {talk.length > 0 && (
                    <Fold title={`대화 ${talk.length}건`} open={step === null}>
                      {talk.map((m) => (
                        <div className={`bubble ${m.from === 'user' ? 'mine' : 'theirs'}`} key={m.id}>
                          {m.from === 'user' ? <p>{m.text}</p> : <Md text={m.text} />}
                          <time>
                            {clock(m.at)}
                            {m.status === 'waiting' ? ', 전달 대기' : m.status === 'dropped' ? ', 전달 실패' : ''}
                          </time>
                        </div>
                      ))}
                    </Fold>
                  )}
                  {code.length > 0 && (
                    <Fold title={`코드 대화 ${code.length}건`}>
                      {code.map((t) => (
                        <Row
                          key={t.id}
                          href={href('dev', 'space', t.workspaceId, t.id)}
                          title={clip(t.title, 100)}
                          {...askState(t.state)}
                          at={t.updatedAt}
                        />
                      ))}
                    </Fold>
                  )}
                </Folds>
                {d.session.active && (
                  <div className="actions end">
                    <Act
                      kind="danger"
                      ask="이 작업을 중단할까요?"
                      run={async () => {
                        const res = await hub.form<{ result: string }>('dev', `/api/agent/sessions/${id}/abort`, {});
                        await poll.reload();
                        return res.result;
                      }}
                    >
                      작업 중단
                    </Act>
                  </div>
                )}
              </>
            )
          }
        </Loaded>
      </main>
      {step === 'design' && (
        <Foot>
          <Write
            label="의견 보내기"
            title="의견 보내기"
            placeholder="질문의 답이나 바꿀 점"
            disabled={busy}
            sends={[
              {
                label: '이 의견대로 진행',
                run: (text) => reply('의견을 반영해 진행합니다.', '진행', [answers, text].filter((x) => x !== '').join('\n\n')),
              },
              { label: '설계 다시 요청', run: (text) => reply('설계를 다시 요청했습니다.', text, answers === '' ? undefined : answers) },
            ]}
          />
          <Act kind="main" disabled={busy} run={() => reply('개발을 시작합니다.', '진행', answers === '' ? undefined : answers)}>
            승인하고 개발 시작
          </Act>
        </Foot>
      )}
      {step === 'review' && (
        <Foot>
          <Write
            label="수정 요청"
            title="수정 요청"
            placeholder="수정할 내용"
            disabled={busy}
            sends={[{ label: '보내기', run: (text) => reply('수정을 요청했습니다.', text) }]}
          />
          <Act kind="main" disabled={busy} run={() => reply('승인했습니다. PR을 만듭니다.', '진행')}>
            승인하고 PR 올리기
          </Act>
        </Foot>
      )}
      {step === 'merge' && s !== null && (
        <Foot>
          <Write
            label="수정 요청"
            title="수정 요청"
            placeholder="수정할 내용"
            disabled={busy}
            sends={[{ label: '보내기', run: (text) => reply('수정을 요청했습니다.', text) }]}
          />
          {mergeOf(s).blocked === null ? (
            <Act
              kind={open === null ? 'main' : 'danger'}
              ask={open === null ? '이 PR을 병합할까요?' : `그래도 병합할까요? ${open.title}`}
              disabled={busy}
              run={() => merge(s.headSha)}
            >
              병합
            </Act>
          ) : (
            s.prUrl !== null && (
              <a className="btn main" href={s.prUrl} target="_blank" rel="noreferrer">
                GitHub에서 확인
              </a>
            )
          )}
        </Foot>
      )}
      {step === null && s?.active === true && chat.data !== null && (
        <Composer placeholder="추가로 요청할 내용" blocked={chat.data.delivery === null ? chat.data.hint : null} send={say}>
          {/* 지금 보내면 어떻게 전해지는지(서버가 준 글) */}
          {chat.data.delivery !== null && <p className="blocked">{chat.data.hint}</p>}
        </Composer>
      )}
    </>
  );
}

function Links({ s, plan }: { readonly s: DevSession; readonly plan: PlanRow | null }) {
  const links = [
    ['이슈', s.issueUrl],
    ['PR', s.prUrl],
  ] as const;
  return (
    <p className="links">
      {plan !== null && <a href={href('dev', 'plan', plan.id)}>계획 「{plan.title}」</a>}
      {links.map(
        ([name, url]) =>
          url !== null && (
            <a key={name} href={url} target="_blank" rel="noreferrer">
              {name} 보기
            </a>
          ),
      )}
    </p>
  );
}

const Parts = ({ parts }: { readonly parts: readonly Part[] }) =>
  parts.map((p) =>
    p.title === '' ? (
      <Md key="" text={p.body} />
    ) : (
      <Block key={p.title} title={p.title}>
        <Md text={p.body} />
      </Block>
    ),
  );

const Rest = ({ parts }: { readonly parts: readonly Part[] }) =>
  parts.map((p) => (
    <Fold key={p.title} title={p.title === '' ? '그 밖의 내용' : p.title}>
      <Md text={p.body} />
    </Fold>
  ));

/** 설계안의 표와 그림, 접어 둔 글. 「한눈에」가 없으면 수정 설계와 영향을 글로 보인다 */
function DesignDoc({ b }: { readonly b: SessionBrief }) {
  if (b.glance === null) {
    return (
      <>
        <Parts parts={b.main} />
        <Folds>
          <Rest parts={b.rest} />
        </Folds>
      </>
    );
  }
  const { files, rest } = b.glance;
  return (
    <>
      <GlanceBody g={b.glance} />
      <Parts parts={rest} />
      <Folds>
        {files.length > 0 && (
          <Fold title={`바뀌는 파일 ${files.length}개`}>
            <FilesTable files={files} />
          </Fold>
        )}
        <Rest parts={[...b.main, ...b.rest].map((p) => (p.title === '수정 설계' ? { ...p, title: '단계별 자세한 설계' } : p))} />
      </Folds>
    </>
  );
}

/** 확인이 끝난 설계(접은 자리에서 편다) */
function DesignText({ text }: { readonly text: string }) {
  const b = briefOf('design', text);
  return b.glance === null ? (
    <Md text={text} />
  ) : (
    <>
      <GlanceTop g={b.glance} type={null} />
      <DesignDoc b={b} />
      {b.ask !== null && <Parts parts={[{ title: '확인 필요', body: b.ask }]} />}
    </>
  );
}

function Design({
  text,
  picks,
  onPick,
}: {
  readonly text: string | null;
  readonly picks: Picks;
  readonly onPick: (question: number, option: number) => void;
}) {
  const b = briefOf('design', text);
  const { ask, choices } = b;
  return (
    <>
      {b.glance !== null && <GlanceTop g={b.glance} type={null} />}
      {choices !== null && <Questions list={choices} picks={picks} onPick={onPick} name="ask" />}
      {ask !== null && choices === null && (
        <Callout kind="wait" title="답이 필요합니다">
          <Md text={ask} />
        </Callout>
      )}
      <DesignDoc b={b} />
    </>
  );
}

function Review({ s, children }: { readonly s: DevSession; readonly children: React.ReactNode }) {
  const { ask, main, rest } = briefOf('review', s.changeSummary);
  return (
    <>
      {ask !== null && (
        <Callout kind="wait" title="답이 필요합니다">
          <Md text={ask} />
        </Callout>
      )}
      <Parts parts={main} />
      <div className="actions end">{children}</div>
      <Folds>
        <Diff id={s.id} />
        <Rest parts={rest} />
      </Folds>
    </>
  );
}

function Merge({ s }: { readonly s: DevSession }) {
  const { blocked, checks } = mergeOf(s);
  const { main, rest } = briefOf('review', s.changeSummary);
  return (
    <>
      {blocked !== null && <Note tone="fail">{blocked}</Note>}
      {s.waitReason !== null && <p className="lead-note">{s.waitReason}</p>}
      {checks.length > 0 && (
        <Block title="병합 전 확인">
          <Checks items={checks} />
        </Block>
      )}
      <Folds>
        <Rest parts={[...main, ...rest]} />
        <Diff id={s.id} />
      </Folds>
    </>
  );
}

/** 바뀐 코드(펼 때 읽는다) */
function Diff({ id }: { readonly id: number }) {
  const hub = useHub();
  const [open, setOpen] = useState(false);
  return (
    <details className="fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        바뀐 코드
        <Icon name="chevron" className="chevron" />
      </summary>
      <div className="fold-body">{open && <DiffBody load={() => hub.get('dev', `/api/agent/sessions/${id}/diff`)} id={id} />}</div>
    </details>
  );
}

function DiffBody({ id, load }: { readonly id: number; readonly load: () => Promise<{ readonly diff: string }> }) {
  const poll = usePoll(`diff:${id}`, load, null);
  return (
    <Loaded from={poll}>
      {({ diff }) =>
        diff === '' ? (
          <Empty>바뀐 코드가 없습니다.</Empty>
        ) : (
          <DiffText text={diff.length > 60_000 ? `${diff.slice(0, 60_000)}\n(뒤는 PC 화면에서 보세요)` : diff} />
        )
      }
    </Loaded>
  );
}
