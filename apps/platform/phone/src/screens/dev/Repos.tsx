import { useState } from 'react';

import type { IssueProjects, RepoList } from '../../lib/dev.ts';
import { usePoll } from '../../lib/poll.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Head, Loaded, Note, Section } from '../../ui/parts.tsx';
import { Group, Setting } from '../../ui/settings.tsx';

/** 이슈 에이전트가 볼 저장소를 더하고 뺀다 */
export function Repos() {
  const hub = useHub();
  const now = usePoll<IssueProjects>('projects', () => hub.get('dev', '/api/issues-projects'), null);
  const mine = usePoll<RepoList>('repos', () => hub.get('dev', '/api/issues-repos'), null);
  const [find, setFind] = useState('');
  const change = async (what: 'add' | 'remove', path: string): Promise<string> => {
    const res = await hub.form<{ result: string }>('dev', `/api/issues-projects/${what}`, { path });
    await Promise.all([now.reload(), mine.reload()]);
    return res.result;
  };
  return (
    <>
      <Head title="대상 저장소" back="#/dev/start" />
      <main>
        <Section title="지금 대상">
          <Loaded from={now}>
            {(d) =>
              d.projects.length === 0 ? (
                <Empty>대상 저장소가 없습니다. 아래에서 추가하세요.</Empty>
              ) : (
                <Group>
                  {d.projects.map((p) => (
                    <Setting key={p.path} name={p.path} {...(p.error === undefined ? {} : { what: p.error })}>
                      <Act kind="danger" ask={`${p.path}를 대상에서 제거할까요?`} run={() => change('remove', p.path)}>
                        제거
                      </Act>
                    </Setting>
                  ))}
                </Group>
              )
            }
          </Loaded>
        </Section>
        <Section title="추가">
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
                    이름으로 찾기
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
                  {shown.length > 30 && <p className="muted">{shown.length - 30}개가 더 있습니다. 이름으로 찾으세요.</p>}
                </>
              );
            }}
          </Loaded>
        </Section>
      </main>
    </>
  );
}
