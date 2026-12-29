import { issueAction, type IssueProjects, type OpenIssues, repoName } from '../../lib/dev.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Blank, Head, Loaded, Note, Row, Tabs } from '../../ui/parts.tsx';

export const NEW_TABS = [
  { href: '#/dev/new', label: '직접 입력' },
  { href: '#/dev/start', label: 'GitHub 이슈에서 선택' },
];

/** 새 작업: GitHub 이슈에서 선택. 프로젝트를 고르면 열린 이슈가 나온다 */
export function PickIssue() {
  const hub = useHub();
  return (
    <>
      <Head title="새 작업" back="#/dev" />
      <Tabs items={NEW_TABS} current="#/dev/start" />
      <main>
        <Projects get={() => hub.get('dev', '/api/issues-projects')} />
      </main>
    </>
  );
}

/** 프로젝트의 열린 이슈를 골라 작업을 시작한다 */
export function StartIssue({ project }: { readonly project: string }) {
  return (
    <>
      <Head title={repoName(project)} back="#/dev/start" />
      <main>
        <OpenIssuesList project={project} />
      </main>
    </>
  );
}

/** 관리할 프로젝트가 아직 없을 때 */
export function NoProject() {
  return (
    <>
      <Blank icon="dev">관리할 프로젝트를 추가하면 작업을 시작할 수 있습니다.</Blank>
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
                    ask={action.again ? '다시 시작할까요? 이미 한 번 작업한 이슈입니다.' : '이 이슈의 작업을 시작할까요?'}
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
