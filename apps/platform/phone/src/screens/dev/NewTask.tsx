import { useState } from 'react';

import type { IssueProjects, PlanList } from '../../lib/dev.ts';
import { lastProject } from '../../lib/dev-tasks.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Head, Loaded, Tabs } from '../../ui/parts.tsx';
import { NEW_TABS, NoProject } from './Issues.tsx';

type Mode = 'split' | 'start' | 'register';

const MODES: readonly { readonly id: Mode; readonly label: string; readonly desc: string; readonly go: string }[] = [
  {
    id: 'split',
    label: '이슈로 나누기',
    desc: '저장소를 조사해 이슈 여러 개로 나눕니다. 나눈 결과를 확인한 뒤 시작합니다.',
    go: '이슈로 나누기',
  },
  { id: 'start', label: '바로 시작', desc: '작은 작업입니다. 이슈 하나를 등록하고 설계부터 시작합니다.', go: '작업 시작' },
  { id: 'register', label: '이슈만 등록', desc: 'GitHub에 이슈만 등록합니다. 시작은 나중에 합니다.', go: '이슈 등록' },
];

/** 새 작업: 직접 입력. 목표를 이슈로 나누거나, 이슈 하나를 등록해 바로 시작하거나, 등록만 한다(PC 의 새 작업과 같다) */
export function NewTask() {
  const hub = useHub();
  const poll = usePoll(
    'new-task',
    async () => {
      const [projects, plans] = await Promise.all([
        hub.get<IssueProjects>('dev', '/api/issues-projects'),
        hub.get<PlanList>('dev', '/api/plans').catch(() => null),
      ]);
      return { projects: projects.projects.map((p) => p.path), canSplit: plans?.enabled === true };
    },
    null,
  );
  const [picked, setPicked] = useState(lastProject);
  const [chosen, setMode] = useState<Mode>('split');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  return (
    <>
      <Head title="새 작업" back="#/dev" />
      <Tabs items={NEW_TABS} current="#/dev/new" />
      <main>
        <Loaded from={poll}>
          {({ projects, canSplit }) => {
            if (projects.length === 0) {
              return <NoProject />;
            }
            const project = projects.includes(picked) ? picked : projects[0]!;
            const modes = MODES.filter((m) => m.id !== 'split' || canSplit);
            const mode = modes.find((m) => m.id === chosen) ?? modes[0]!;
            const split = mode.id === 'split';
            const send = async (): Promise<string> => {
              if (split) {
                const made = okOrThrow(
                  await hub.form<{ ok: boolean; result: string; id?: number }>('dev', '/api/plans', { project, goal: text.trim() }),
                );
                go(made.id === undefined ? '#/dev' : href('dev', 'plan', made.id));
                return '이슈로 나누기를 요청했습니다.';
              }
              const start = mode.id === 'start';
              okOrThrow(
                await hub.form<{ ok: boolean; result: string }>('dev', '/api/issues-create', {
                  project,
                  title: title.trim(),
                  description: text,
                  start,
                }),
              );
              go('#/dev');
              return start ? '이슈를 등록하고 작업을 시작했습니다.' : '이슈를 등록했습니다.';
            };
            return (
              <>
                <label className="field">
                  프로젝트
                  <select value={project} onChange={(e) => setPicked(e.target.value)}>
                    {projects.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                {!split && (
                  <label className="field">
                    제목
                    <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
                  </label>
                )}
                <label className="field">
                  {split ? '무엇을 만들거나 고칠까요?' : '내용'}
                  <textarea
                    rows={6}
                    value={text}
                    placeholder={split ? '예) 주문 목록에 기간 검색과 엑셀 다운로드 추가' : ''}
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
                <fieldset className="modes">
                  <legend>시작 방법</legend>
                  {modes.map((m) => (
                    <label key={m.id}>
                      <input type="radio" name="mode" value={m.id} checked={m.id === mode.id} onChange={() => setMode(m.id)} />
                      <span>
                        <b>{m.label}</b>
                        <span>{m.desc}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <Act kind="main" disabled={(split ? text : title).trim() === ''} run={send}>
                  {mode.go}
                </Act>
              </>
            );
          }}
        </Loaded>
      </main>
    </>
  );
}
