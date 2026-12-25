import { useEffect, useState } from 'react';

import { usePoll } from '../../lib/poll.ts';
import { type StageName, STAGES, type StageView, VERSION_STATUS, type VideoProject } from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Loaded, Section } from '../../ui/parts.tsx';
import { Check } from './Check.tsx';

/** 처음 보일 단계: 가장 뒤의 판이 있는 단계 */
function latestStage(p: VideoProject): StageName {
  return [...STAGES].reverse().find((s) => p.stages[s.name] !== null)?.name ?? 'PLAN';
}

export function Stages({
  project,
  first,
  onStage,
}: {
  readonly project: VideoProject;
  readonly first: StageName | null;
  readonly onStage: (s: StageName) => void;
}) {
  const [stage, setStage] = useState<StageName>(() => first ?? latestStage(project));
  useEffect(() => onStage(stage), [stage, onStage]);
  return (
    <>
      <div className="segments" role="radiogroup" aria-label="단계">
        {STAGES.map((s) => (
          <button key={s.name} role="radio" aria-checked={stage === s.name} onClick={() => setStage(s.name)}>
            {s.label}
          </button>
        ))}
      </div>
      <Stage key={stage} project={project.id} stage={stage} />
    </>
  );
}

function Stage({ project, stage }: { readonly project: number; readonly stage: StageName }) {
  const hub = useHub();
  const at = `/api/projects/${project}/stages/${stage.toLowerCase()}`;
  const poll = usePoll<StageView>(
    `stage:${project}:${stage}`,
    () => hub.get('video', at),
    (s) => (s?.activeJob === null ? 12_000 : 5000),
  );
  const current = poll.data?.versions.find((v) => v.id === poll.data?.currentId) ?? null;
  const doc = usePoll<string | null>(
    `doc:${current?.id ?? 0}`,
    () => (current === null ? Promise.resolve(null) : hub.getText('video', `${at}/versions/${current.id}/export?format=md`)),
    null,
  );
  const [text, setText] = useState('');
  const send = async (path: string, body: unknown, done: string): Promise<string> => {
    await hub.act('video', 'POST', path, body);
    await poll.reload();
    return done;
  };
  return (
    <Loaded from={poll}>
      {(s) => (
        <>
          {s.questions
            .filter((q) => q.status === 'OPEN')
            .map((q) => (
              <Question
                key={q.id}
                text={q.text}
                why={q.why}
                send={(answer) => send(`/api/projects/${project}/questions/${q.id}/answer`, { answer }, '답을 남겼습니다.')}
              />
            ))}
          {current === null ? (
            <Empty>아직 만든 버전이 없습니다.</Empty>
          ) : (
            <Section
              title={`v${current.version}`}
              aside={
                <Badge tone={VERSION_STATUS[current.status]?.tone ?? 'muted'}>
                  {VERSION_STATUS[current.status]?.label ?? current.status}
                </Badge>
              }
            >
              {current.check != null && (
                <Check
                  check={current.check}
                  fix={
                    s.actions.feedback === null
                      ? (findings) => send(`${at}/versions/${current.id}/fix`, { findings }, '지적을 반영해 다시 만들기 시작했습니다.')
                      : null
                  }
                />
              )}
              <Loaded from={doc}>{(md) => <Md text={md ?? ''} />}</Loaded>
            </Section>
          )}
          <div className="actions">
            {s.actions.run === null && (
              <Act kind="main" run={() => send(`${at}/run`, undefined, '작업을 시작했습니다.')}>
                {current === null ? '만들기' : '다시 만들기'}
              </Act>
            )}
            {current !== null && s.actions.approve === null && (
              <Act
                kind="main"
                ask="이 버전을 승인하고 다음으로 넘어갈까요?"
                run={() => send(`${at}/versions/${current.id}/approve`, undefined, '승인했습니다.')}
              >
                승인
              </Act>
            )}
          </div>
          {current !== null && s.actions.feedback === null && (
            <>
              <label className="field">
                수정할 점
                <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
              <Act
                disabled={text.trim() === ''}
                run={async () => {
                  const done = await send(
                    `${at}/versions/${current.id}/feedback`,
                    { text: text.trim(), comments: [] },
                    '수정한 버전을 만들기 시작했습니다.',
                  );
                  setText('');
                  return done;
                }}
              >
                수정해서 다시 만들기
              </Act>
            </>
          )}
        </>
      )}
    </Loaded>
  );
}

function Question({
  text,
  why,
  send,
}: {
  readonly text: string;
  readonly why: string;
  readonly send: (answer: string) => Promise<string>;
}) {
  const [answer, setAnswer] = useState('');
  return (
    <div className="card wait">
      <p className="card-title">{text}</p>
      <p className="muted">{why}</p>
      <label className="field">
        답
        <textarea rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)} />
      </label>
      <Act kind="main" disabled={answer.trim() === ''} run={() => send(answer.trim())}>
        답하기
      </Act>
    </div>
  );
}
