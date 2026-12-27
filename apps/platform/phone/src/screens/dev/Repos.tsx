import { useState } from 'react';

import { type IssueProjects, type RepoList, repoName } from '../../lib/dev.ts';
import { HubRequestError } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { Group, Setting } from '../../ui/settings.tsx';

/** 관리할 프로젝트(GitHub 저장소)를 추가하고 제거한다 */
export function Repos() {
  const hub = useHub();
  const now = usePoll<IssueProjects>('projects', () => hub.get('dev', '/api/issues-projects'), null);
  const mine = usePoll<RepoList>('repos', () => hub.get('dev', '/api/issues-repos'), null);
  const [find, setFind] = useState('');
  const change = async (what: 'add' | 'remove', path: string): Promise<string> => {
    const res = await hub.form<{ result: string }>('dev', `/api/issues-projects/${what}`, { path });
    // 이 주소는 실패도 글로만 알린다. 목록을 다시 읽어 정말 바뀌었는지 본다
    const { projects } = await hub.get<IssueProjects>('dev', '/api/issues-projects');
    await Promise.all([now.reload(), mine.reload()]);
    if (projects.some((p) => p.path === path) !== (what === 'add')) {
      throw new HubRequestError(200, res.result);
    }
    return what === 'add' ? '프로젝트를 추가했습니다.' : '프로젝트를 제거했습니다.';
  };
  return (
    <>
      <Head title="프로젝트 관리" back="#/dev" />
      <main>
        <Section title="관리 중">
          <Loaded from={now}>
            {(d) =>
              d.projects.length === 0 ? (
                <Empty>아직 추가한 프로젝트가 없습니다. 아래에서 선택하세요.</Empty>
              ) : (
                <Group>
                  {d.projects.map((p) => (
                    <Setting key={p.path} name={p.path} {...(p.error === undefined ? {} : { what: p.error })}>
                      <Act
                        kind="danger"
                        ask={`「${repoName(p.path)}」 프로젝트를 제거할까요? 진행 중인 작업은 그대로 남습니다.`}
                        run={() => change('remove', p.path)}
                      >
                        제거
                      </Act>
                    </Setting>
                  ))}
                </Group>
              )
            }
          </Loaded>
        </Section>
        <Section title="GitHub 저장소에서 추가">
          <Loaded from={mine}>
            {(d) => {
              if (!d.ok) {
                return <Note tone="fail">{d.reason}</Note>;
              }
              const rest = d.repos.filter((r) => !r.selected && !r.archived);
              const shown = rest.filter((r) => r.path.toLowerCase().includes(find.trim().toLowerCase()));
              return (
                <>
                  <label className="field">
                    이름 검색
                    <input value={find} autoCapitalize="none" autoCorrect="off" onChange={(e) => setFind(e.target.value)} />
                  </label>
                  {shown.length === 0 && <Empty>추가할 저장소가 없습니다.</Empty>}
                  {shown.length > 0 && (
                    <Group>
                      {shown.slice(0, 30).map((r) => (
                        <Setting key={r.path} name={r.path}>
                          <Act run={() => change('add', r.path)}>추가</Act>
                        </Setting>
                      ))}
                    </Group>
                  )}
                  {shown.length > 30 && <p className="muted">{shown.length - 30}개가 더 있습니다. 이름으로 검색하세요.</p>}
                </>
              );
            }}
          </Loaded>
        </Section>
      </main>
    </>
  );
}
