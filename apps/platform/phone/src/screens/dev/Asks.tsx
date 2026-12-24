import { useState } from 'react';

import { type AskList, type AskOptions, ASKS_PATH, askState, type AskThread, repoName } from '../../lib/dev.ts';
import { clip } from '../../lib/format.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { photoPaths } from '../../lib/photos.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { Composer, Turn, useStickToEnd } from '../../ui/Chat.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Blank, Head, Loaded, Row } from '../../ui/parts.tsx';
import { Timeline, useEvents } from '../../ui/Timeline.tsx';
import { useDevDetail } from './detail.ts';

type Submitted =
  | { readonly ok: true; readonly id: number; readonly rootId: number; readonly result: string }
  | { readonly ok: false; readonly result: string };

export function Asks() {
  const hub = useHub();
  const list = usePoll<AskList>('asks', () => hub.get('dev', ASKS_PATH), 8000);
  return (
    <>
      <div className="actions top">
        <a className="btn main" href="#/dev/ask/new">
          새 질문
        </a>
      </div>
      <Loaded from={list}>
        {(d) =>
          d.threads.length === 0 ? (
            <Blank icon="chat">아직 질문이 없습니다. 코드에 대해 물으면 Claude가 저장소를 읽고 답합니다.</Blank>
          ) : (
            d.threads.map((t) => (
              <Row
                key={t.id}
                href={href('dev', 'ask', t.id)}
                title={clip(t.question, 100)}
                meta={[t.projects.map(repoName).join(', '), t.followups > 0 ? `이어서 ${t.followups}번` : '']
                  .filter((x) => x !== '')
                  .join(', ')}
                {...askState(t.state)}
                at={t.updatedAt}
              />
            ))
          )
        }
      </Loaded>
    </>
  );
}

export function NewAsk() {
  const hub = useHub();
  const options = usePoll<AskOptions>('ask-options', () => hub.get('dev', '/api/research/options'), null);
  const [picked, setProjects] = useState<readonly string[] | null>(null);
  const all = options.data?.projects ?? [];
  // 저장소가 하나뿐이면 미리 골라 둔다
  const projects = picked ?? (all.length === 1 ? all : []);
  const [model, setModel] = useState('');
  return (
    <>
      <Head title="새 질문" back="#/dev/asks" />
      <main>
        <Loaded from={options}>
          {(d) => (
            <>
              <fieldset className="field">
                <legend>볼 저장소</legend>
                <div className="checks">
                  {d.projects.map((p) => (
                    <label className="check" key={p}>
                      <input
                        type="checkbox"
                        checked={projects.includes(p)}
                        onChange={(e) => setProjects(e.target.checked ? [...projects, p] : projects.filter((x) => x !== p))}
                      />{' '}
                      {p}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="field">
                모델
                <select value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="">기본({d.defaultModel})</option>
                  {d.models.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </Loaded>
      </main>
      <Composer
        placeholder="무엇을 알아볼까요?"
        blocked={projects.length === 0 && all.length > 0 ? '볼 저장소를 하나 이상 선택하세요.' : null}
        photosTo="research"
        send={async (question, attachments) => {
          const res = await hub.form<Submitted>('dev', '/api/research', {
            question,
            projects: projects.join(','),
            model: model === '' ? null : model,
            attachments,
          });
          okOrThrow(res);
          if (res.ok) {
            go(href('dev', 'ask', res.rootId));
          }
        }}
      />
    </>
  );
}

export function AskScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const events = useEvents(`ask:${id}`);
  const detail = useDevDetail();
  const poll = usePoll<AskThread>(
    `ask:${id}`,
    async () => {
      const t = await hub.get<AskThread>('dev', `/api/research/${id}?afterId=${events.last()}`);
      events.take(t.events);
      return t;
    },
    (t) => (t === null || t.items.some((i) => i.active) ? 2500 : 15_000),
  );
  const items = poll.data?.items ?? [];
  const last = items.at(-1);
  useStickToEnd(last === undefined ? null : `${last.id}:${last.state}`);
  const liveEvents = poll.data?.eventIds[items.length - 1];
  return (
    <>
      <Head title={clip(items[0]?.question ?? '질문', 30)} back="#/dev/asks" />
      <main>
        <Loaded from={poll}>
          {() =>
            items.map((i) => (
              <Turn
                key={i.id}
                mine={i.question}
                photos={photoPaths(`/api/research/${i.id}`, i.attachments)}
                at={i.createdAt}
                answer={i.resultMd}
                error={i.lastError}
                status={i.active || i.resultMd !== null ? null : askState(i.state)}
              >
                {i.active && (
                  <>
                    <Timeline lines={events.lines.filter((l) => l.group === liveEvents)} live detail={detail} />
                    <Act
                      kind="danger"
                      ask="답변을 중단할까요?"
                      run={async () => (await hub.form<{ result: string }>('dev', `/api/research/${i.id}/abort`, {})).result}
                    >
                      중단
                    </Act>
                  </>
                )}
              </Turn>
            ))
          }
        </Loaded>
      </main>
      {last !== undefined && (
        <Composer
          placeholder="이어서 묻기"
          blocked={last.active ? '답이 나온 뒤에 이어서 물을 수 있습니다.' : null}
          photosTo="research"
          send={async (question, attachments) => {
            okOrThrow(await hub.form<Submitted>('dev', '/api/research', { question, parentId: last.id, attachments }));
            await poll.reload();
          }}
        />
      )}
    </>
  );
}
