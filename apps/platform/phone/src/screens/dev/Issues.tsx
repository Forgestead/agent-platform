import { useState } from 'react';

import { issueAction, type IssueProjects, type OpenIssues, repoName } from '../../lib/dev.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Blank, Head, Loaded, Note, Row } from '../../ui/parts.tsx';

/** 프로젝트의 열린 이슈를 골라 작업을 시작한다 */
export function StartIssue({ project }: { readonly project: string | null }) {
  const hub = useHub();
  return (
    <>
      <Head title={project === null ? '프로젝트 선택' : repoName(project)} back={project === null ? '#/dev' : '#/dev/start'} />
      <main>
        {project === null ? (
          <>
            <Projects get={() => hub.get('dev', '/api/issues-projects')} />
            <div className="actions">
              <a className="btn plain" href="#/dev/repos">
                프로젝트 관리
              </a>
              <Act run={async () => (await hub.form<{ result: string }>('dev', '/api/issues-command', { cmd: '스캔' })).result}>
                라벨 이슈 확인
              </Act>
            </div>
          </>
        ) : (
          <OpenIssuesList project={project} />
        )}
      </main>
    </>
  );
}

/** 관리할 프로젝트가 아직 없을 때 */
export function NoProject() {
  return (
    <>
      <Blank icon="dev">관리할 프로젝트를 추가하면 이슈 작업을 시작할 수 있습니다.</Blank>
      <a className="btn main wide" href="#/dev/repos">
        프로젝트 추가
      </a>
    </>
  );
}

function Projects({ get }: { readonly get: () => Promise<IssueProjects> }) {
  const list = usePoll('projects', get, null);
  return (
    <Loaded from={list}>
      {(d) =>
        d.projects.length === 0 ? (
          <NoProject />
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
                    ask={
                      action.again
                        ? '다시 시작할까요? 이미 한 번 작업한 이슈입니다.'
                        : '이 이슈의 작업을 시작할까요?'
                    }
                    run={async () => {
                      okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-start', { project, number: i.iid }));
                      await list.reload();
                      return '작업을 시작했습니다.';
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

/** 새 이슈를 만들고, 바로 작업을 시작할 수도 있다 */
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
              return <NoProject />;
            }
            const project = picked ?? d.projects[0]!.path;
            return (
              <>
                <label className="field">
                  프로젝트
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
                  <input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} /> 만든 뒤 바로 작업 시작
                </label>
                <Act
                  kind="main"
                  disabled={title.trim() === ''}
                  run={async () => {
                    okOrThrow(
                      await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-create', {
                        project,
                        title: title.trim(),
                        description,
                        start,
                      }),
                    );
                    go('#/dev');
                    return start ? '이슈를 만들고 작업을 시작했습니다.' : '이슈를 만들었습니다.';
                  }}
                >
                  {start ? '만들고 시작' : '이슈 만들기'}
                </Act>
              </>
            );
          }}
        </Loaded>
      </main>
    </>
  );
}
