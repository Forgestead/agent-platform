import { useEffect } from 'react';

import { keepSeen, lastSeen, pickProject } from '../../lib/pick.ts';
import { usePoll } from '../../lib/poll.ts';
import { closedLabel, type ProjectTab, projectTab, type ResearchProject, stageName } from '../../lib/research.ts';
import { href, idOf } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Blank, Head, Loaded, Note, Tabs } from '../../ui/parts.tsx';
import { type Choice, Picker } from '../../ui/Picker.tsx';
import { ResearchChat } from './Chat.tsx';
import { Decide } from './Decide.tsx';
import { ExperimentScreen } from './Experiment.tsx';
import { Experiments } from './Experiments.tsx';
import { ResearchJobScreen } from './Job.tsx';
import { Overview } from './Overview.tsx';
import { LabTaskScreen } from './Task.tsx';

export function ResearchScreens({ path }: { readonly path: readonly string[] }) {
  const [a, b, c] = path;
  const id = idOf(b);
  if (a === 'job' && id !== null) {
    return <ResearchJobScreen key={id} id={id} />;
  }
  const project = idOf(a);
  if (project !== null && c !== undefined) {
    const item = idOf(c);
    if (b === 'decide') {
      return <Decide key={c} project={project} id={c} />;
    }
    if (b === 'task' && item !== null) {
      return <LabTaskScreen key={item} project={project} id={item} />;
    }
    if (b === 'experiment' && item !== null) {
      return <ExperimentScreen key={item} project={project} id={item} />;
    }
  }
  // `#/research/chat` 처럼 연구를 정하지 않은 주소는 마지막에 본 연구에서 연다
  return <Project id={project} tab={projectTab(project === null ? a : b)} />;
}

/** 연구 하나. 목록을 거치지 않고 바로 열고, 위의 이름을 눌러 바꾼다 */
function Project({ id, tab }: { readonly id: number | null; readonly tab: ProjectTab }) {
  const hub = useHub();
  const list = usePoll<readonly ResearchProject[]>('research', () => hub.get('research', '/api/projects'), 60_000);
  const all = [...(list.data ?? [])].sort((a, b) => Number(closedLabel(a) !== null) - Number(closedLabel(b) !== null));
  const project = pickProject(all, id ?? lastSeen('research'));
  useEffect(() => {
    if (project !== null) {
      keepSeen('research', project.id);
    }
  }, [project?.id]);
  if (project === null) {
    return (
      <>
        <Head title="연구" />
        <main>
          <Loaded from={list}>
            {() => <Blank icon="research">등록한 연구 프로젝트가 없습니다. PC에서 연구 폴더를 등록하세요.</Blank>}
          </Loaded>
        </main>
      </>
    );
  }
  const at = (t: ProjectTab, p = project.id): string => (t === 'overview' ? href('research', p) : href('research', p, t));
  const choice = (p: ResearchProject): Choice => ({
    id: p.id,
    name: p.name,
    note: p.missing ? '폴더 없음' : (closedLabel(p) ?? `${stageName(p.stage)} 단계`),
    href: at(tab, p.id),
  });
  return (
    <>
      <Picker title="연구 바꾸기" current={choice(project)} choices={all.map(choice)} />
      <Tabs
        items={[
          { href: at('overview'), label: '현황' },
          { href: at('experiments'), label: '실험' },
          { href: at('chat'), label: '대화' },
        ]}
        current={at(tab)}
      />
      {project.missing && <Note tone="fail">PC에서 연구 폴더를 찾을 수 없습니다.</Note>}
      {tab === 'chat' ? (
        <ResearchChat key={project.id} project={project.id} />
      ) : tab === 'experiments' ? (
        <Experiments key={project.id} project={project.id} />
      ) : (
        <Overview key={project.id} project={project.id} closed={closedLabel(project) !== null} />
      )}
    </>
  );
}
