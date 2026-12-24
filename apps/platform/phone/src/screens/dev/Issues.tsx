import { useState } from 'react';

import {
  type DevOverview,
  type DevSession,
  issueAction,
  type IssueProjects,
  type OpenIssues,
  OVERVIEW_PATH,
  repoName,
  sessionRef,
  stateName,
  stateTone,
} from '../../lib/dev.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Blank, Empty, Head, Loaded, Note, Row, Section } from '../../ui/parts.tsx';

const rowOf = (s: DevSession) => (
  <Row
    key={s.id}
    href={href('dev', 'session', s.id)}
    title={s.issueTitle ?? '(제목 없음)'}
    meta={sessionRef(s)}
    label={stateName(s.state)}
    tone={stateTone(s.state)}
    at={s.updatedAt}
  />
);

export function Issues() {
  const hub = useHub();
  const ov = usePoll<DevOverview>('issues', () => hub.get('dev', OVERVIEW_PATH), 6000);
  return (
    <>
      <div className="actions top">
        <a className="btn main" href="#/dev/start">
          이슈 맡기기
        </a>
        <a className="btn plain" href="#/dev/new">
          새 이슈
        </a>
        <Act
          run={async () => {
            const res = await hub.form<{ result: string }>('dev', '/api/issues-command', { cmd: '스캔' });
            await ov.reload();
            return res.result;
          }}
        >
          이슈 스캔
        </Act>
      </div>
      <Loaded from={ov}>
        {(d) => {
          const waiting = d.sessions.filter((s) => s.waiting);
          const active = d.sessions.filter((s) => s.active && !s.waiting);
          const ended = d.sessions.filter((s) => !s.active && !s.waiting);
          return (
            <>
              {!d.enabled && <Note tone="wait">이슈 에이전트가 중지되어 있습니다. PC에서 실행하세요.</Note>}
              {waiting.length > 0 && (
                <Section title="확인할 일" count={waiting.length}>
                  {waiting.map(rowOf)}
                </Section>
              )}
              {active.length > 0 && (
                <Section title="실행 중" count={active.length}>
                  {active.map(rowOf)}
                </Section>
              )}
              {ended.length > 0 && <Section title="완료">{ended.slice(0, 20).map(rowOf)}</Section>}
              {d.sessions.length === 0 && (
                <Blank icon="dev">맡긴 이슈가 없습니다. 「이슈 맡기기」에서 열린 이슈를 선택하면 Claude가 PR까지 만듭니다.</Blank>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

/** 열린 이슈를 골라 에이전트에게 맡긴다 */
export function StartIssue({ project }: { readonly project: string | null }) {
  const hub = useHub();
  return (
    <>
      <Head title={project === null ? '저장소 선택' : repoName(project)} back={project === null ? '#/dev' : '#/dev/start'} />
      <main>
        {project === null ? (
          <>
            <Projects get={() => hub.get('dev', '/api/issues-projects')} />
            <div className="actions">
              <a className="btn plain" href="#/dev/repos">
                대상 저장소 변경
              </a>
            </div>
          </>
        ) : (
          <OpenIssuesList project={project} />
        )}
      </main>
    </>
  );
}

function Projects({ get }: { readonly get: () => Promise<IssueProjects> }) {
  const list = usePoll('projects', get, null);
  return (
    <Loaded from={list}>
      {(d) =>
        d.projects.length === 0 ? (
          <Empty>대상 저장소가 없습니다. 「이슈 맡기기」의 「대상 저장소 변경」에서 추가하세요.</Empty>
        ) : (
          d.projects.map((p) => (
            <Row key={p.path} href={href('dev', 'start', p.path)} title={p.path} {...(p.error === undefined ? {} : { meta: p.error })} />
          ))
        )
      }
    </Loaded>
  );
}

function OpenIssuesList({ project }: { readonly project: string }) {
  const hub = useHub();
  const list = usePoll<OpenIssues>(
    `open:${project}`,
    () => hub.get('dev', `/api/issues-list?project=${encodeURIComponent(project)}`),
    null,
  );
  return (
    <Loaded from={list}>
      {(d) => {
        if (!d.ok) {
          return <Note tone="fail">{d.result}</Note>;
        }
        if (d.issues.length === 0) {
          return <Blank icon="dev">열린 이슈가 없습니다.</Blank>;
        }
        return d.issues.map((i) => {
          const action = issueAction(d, i);
          return (
            <div className="card" key={i.iid}>
              <p className="card-title">
                {i.title}
                {action.kind === 'none' && <Badge tone="muted">{action.why}</Badge>}
              </p>
              <p className="muted">{[`#${i.iid}`, ...i.labels].join(', ')}</p>
              {action.kind === 'open' ? (
                <a className="btn plain" href={href('dev', 'session', action.sessionId)}>
                  작업 보기
                </a>
              ) : (
                action.kind !== 'none' && (
                  <Act
                    kind="main"
                    ask={action.again ? '이미 한 번 작업한 이슈입니다. 다시 시작할까요?' : '이 이슈를 시작할까요?'}
                    run={async () => {
                      const res = okOrThrow(
                        await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-start', { project, number: i.iid }),
                      );
                      await list.reload();
                      return res.result;
                    }}
                  >
                    시작
                  </Act>
                )
              )}
            </div>
          );
        });
      }}
    </Loaded>
  );
}

/** 새 이슈를 만들고, 바로 맡길 수도 있다 */
export function NewIssue() {
  const hub = useHub();
  const projects = usePoll<IssueProjects>('projects', () => hub.get('dev', '/api/issues-projects'), null);
  const [picked, setPicked] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [start, setStart] = useState(true);
  return (
    <>
      <Head title="새 이슈" back="#/dev" />
      <main>
        <Loaded from={projects}>
          {(d) => {
            if (d.projects.length === 0) {
              return <Empty>대상 저장소가 없습니다. 「이슈 맡기기」의 「대상 저장소 변경」에서 추가하세요.</Empty>;
            }
            const project = picked ?? d.projects[0]!.path;
            return (
              <>
                <label className="field">
                  저장소
                  <select value={project} onChange={(e) => setPicked(e.target.value)}>
                    {d.projects.map((p) => (
                      <option key={p.path}>{p.path}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  제목
                  <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label className="field">
                  내용
                  <textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} /> 만들고 바로 에이전트에게 맡기기
                </label>
                <Act
                  kind="main"
                  disabled={title.trim() === ''}
                  run={async () => {
                    const res = okOrThrow(
                      await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-create', {
                        project,
                        title: title.trim(),
                        description,
                        start,
                      }),
                    );
                    go('#/dev');
                    return res.result;
                  }}
                >
                  {start ? '만들고 맡기기' : '이슈 만들기'}
                </Act>
              </>
            );
          }}
        </Loaded>
      </main>
    </>
  );
}
