import { useState } from 'react';

import { askState, type WorkspaceList, type WorkspaceThread, type WorkspaceThreadRow } from '../../lib/dev.ts';
import { clip } from '../../lib/format.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { photoPaths } from '../../lib/photos.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { Composer, Turn, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Blank, Empty, Head, Loaded, Note, Row } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';
import { useDevDetail } from './detail.ts';

type Asked = { readonly ok: true; readonly id: number; readonly threadId: number } | { readonly ok: false; readonly result: string };

const SPACES_PATH = '/api/workspaces';

export function Spaces() {
  const hub = useHub();
  const list = usePoll<WorkspaceList>('spaces', () => hub.get('dev', SPACES_PATH), 8000);
  return (
    <Loaded from={list}>
      {(d) =>
        !d.enabled ? (
          <Note tone="wait">{d.reason}</Note>
        ) : d.workspaces.length === 0 ? (
          <Blank icon="folder">등록한 작업 공간이 없습니다. 폴더 등록은 PC에서 합니다.</Blank>
        ) : (
          d.workspaces.map((w) => (
            <Row
              key={w.id}
              href={w.waiting > 0 && w.runningThread !== null ? href('dev', 'space', w.id, w.runningThread) : href('dev', 'space', w.id)}
              title={w.name}
              meta={w.path}
              {...(w.waiting > 0
                ? { label: `실행 확인 ${w.waiting}건`, tone: 'wait' as const }
                : w.runningThread !== null
                  ? { label: '답하는 중', tone: 'run' as const }
                  : w.exists
                    ? {}
                    : { label: '폴더 없음', tone: 'fail' as const })}
            />
          ))
        )
      }
    </Loaded>
  );
}

export function SpaceScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const list = usePoll<WorkspaceList>('spaces', () => hub.get('dev', SPACES_PATH), null);
  const threads = usePoll<readonly WorkspaceThreadRow[]>(`space:${id}`, () => hub.get('dev', `/api/workspaces/${id}/threads`), 8000);
  const name = list.data?.enabled === true ? list.data.workspaces.find((w) => w.id === id)?.name : undefined;
  return (
    <>
      <Head title={name ?? '작업 공간'} back="#/dev/spaces" />
      <main>
        <div className="actions top">
          <a className="btn main" href={href('dev', 'space', id, 'new')}>
            새 대화
          </a>
        </div>
        <Loaded from={threads}>
          {(d) =>
            d.length === 0 ? (
              <Blank icon="chat">아직 대화가 없습니다.</Blank>
            ) : (
              d.map((t) => (
                <Row
                  key={t.id}
                  href={href('dev', 'space', id, t.id)}
                  title={clip(t.title, 100)}
                  meta={`${t.turns}번 주고받음`}
                  {...askState(t.state)}
                  at={t.updatedAt}
                />
              ))
            )
          }
        </Loaded>
      </main>
    </>
  );
}

/** 작업 공간의 대화. `threadId` 가 null 이면 새 대화다 */
export function SpaceThread({ id, threadId }: { readonly id: number; readonly threadId: number | null }) {
  const hub = useHub();
  const ask = async (question: string, attachments: string | null): Promise<number> => {
    const res = await hub.form<Asked>('dev', `/api/workspaces/${id}/ask`, { question, threadId, attachments });
    okOrThrow(res);
    return res.ok ? res.threadId : 0;
  };
  if (threadId === null) {
    return (
      <>
        <Head title="새 대화" back={href('dev', 'space', id)} />
        <main>
          <Empty>PC의 이 폴더에서 Claude에게 시킬 일을 입력하세요. 확인이 필요한 명령은 여기서 허용하거나 거부합니다.</Empty>
        </main>
        <Composer
          placeholder="시킬 일이나 물을 것"
          photosTo="workspaces"
          send={async (q, photos) => go(href('dev', 'space', id, await ask(q, photos)))}
        />
      </>
    );
  }
  return <SpaceTalk id={id} threadId={threadId} ask={ask} />;
}

function SpaceTalk({
  id,
  threadId,
  ask,
}: {
  readonly id: number;
  readonly threadId: number;
  readonly ask: (q: string, attachments: string | null) => Promise<number>;
}) {
  const hub = useHub();
  const events = useEvents(`thread:${threadId}`);
  const detail = useDevDetail();
  const poll = usePoll<WorkspaceThread>(
    `thread:${threadId}`,
    async () => {
      const t = await hub.get<WorkspaceThread>('dev', `/api/workspaces/threads/${threadId}?afterId=${events.last()}`);
      events.take(t.events);
      return t;
    },
    (t) => (t === null || t.turns.some((x) => x.active) ? 2000 : 15_000),
  );
  const turns = poll.data?.turns ?? [];
  const last = turns.at(-1);
  const pending = poll.data?.pending ?? [];
  useStickToEnd(last === undefined ? null : `${last.id}:${last.state}:${pending.length}`);
  const liveGroup = events.lines.at(-1)?.group;
  const decide = async (approval: number, allow: boolean, message: string | null): Promise<string> => {
    const res = okOrThrow(
      await hub.form<{ ok: boolean; result: string }>('dev', `/api/workspaces/approvals/${approval}`, { allow, message }),
    );
    await poll.reload();
    return res.result;
  };
  return (
    <>
      <Head title={clip(turns[0]?.question ?? '대화', 30)} back={href('dev', 'space', id)} />
      <main>
        <Loaded from={poll}>
          {() => (
            <>
              {turns.map((t) => (
                <Turn
                  key={t.id}
                  mine={t.question}
                  photos={photoPaths(`/api/workspaces/turns/${t.id}`, t.attachments)}
                  at={t.createdAt}
                  answer={t.answerMd}
                  error={t.lastError}
                  status={t.active || t.answerMd !== null ? null : askState(t.state)}
                >
                  {t.active && (
                    <>
                      <Timeline lines={events.lines.filter((l) => l.group === liveGroup)} live={pending.length === 0} detail={detail} />
                      <Act
                        kind="danger"
                        ask="답변을 중단할까요?"
                        run={async () => (await hub.form<{ result: string }>('dev', `/api/workspaces/turns/${t.id}/abort`, {})).result}
                      >
                        중단
                      </Act>
                    </>
                  )}
                </Turn>
              ))}
              {pending.map((p) => (
                <Pending key={p.id} p={p} decide={(allow, message) => decide(p.id, allow, message)} />
              ))}
            </>
          )}
        </Loaded>
      </main>
      <Composer
        placeholder="이어서 시키기"
        blocked={last?.active === true ? '답이 끝난 뒤에 이어서 보낼 수 있습니다.' : null}
        photosTo="workspaces"
        send={async (q, photos) => {
          await ask(q, photos);
          await poll.reload();
        }}
      />
    </>
  );
}

/** 실행 전 확인 하나. 거부할 때 적은 이유는 Claude 에게 전해진다 */
function Pending({
  p,
  decide,
}: {
  readonly p: WorkspaceThread['pending'][number];
  readonly decide: (allow: boolean, message: string | null) => Promise<string>;
}) {
  const [why, setWhy] = useState('');
  return (
    <div className="card wait">
      <p className="card-title">실행해도 될까요? {p.tool}</p>
      <p>{p.summary}</p>
      {p.detail.trim() !== '' && p.detail !== p.summary && <pre>{p.detail}</pre>}
      <label className="field">
        거부하는 이유(선택)
        <input value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} />
      </label>
      <div className="actions">
        <Act kind="main" run={() => decide(true, null)}>
          허용
        </Act>
        <Act kind="danger" run={() => decide(false, why.trim() === '' ? null : why.trim())}>
          거부
        </Act>
      </div>
    </div>
  );
}
