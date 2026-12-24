import { clip } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { closedLabel, type ProjectTab, projectTab, type ResearchProject } from '../../lib/research.ts';
import { href, idOf } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Blank, Head, Loaded, Row, Tabs } from '../../ui/parts.tsx';
import { ResearchChat } from './Chat.tsx';
import { Experiments } from './Experiments.tsx';
import { ResearchJobScreen } from './Job.tsx';
import { LabTaskScreen, Overview } from './Overview.tsx';

export function ResearchScreens({ path }: { readonly path: readonly string[] }) {
  const [a, b, c] = path;
  const second = idOf(b);
  if (a === 'job' && second !== null) {
    return <ResearchJobScreen key={second} id={second} />;
  }
  const project = idOf(a);
  if (project === null) {
    return <Projects />;
  }
  const task = idOf(c);
  if (b === 'task' && task !== null) {
    return <LabTaskScreen key={task} project={project} id={task} />;
  }
  return <Project key={project} id={project} tab={projectTab(b)} />;
}

function Projects() {
  const hub = useHub();
  const list = usePoll<readonly ResearchProject[]>('research', () => hub.get('research', '/api/projects'), 30_000);
  return (
    <>
      <Head title="연구" />
      <main>
        <Loaded from={list}>
          {(d) =>
            d.length === 0 ? (
              <Blank icon="research">등록한 연구 프로젝트가 없습니다. PC에서 연구 폴더를 등록하세요.</Blank>
            ) : (
              [...d]
                .sort((a, b) => Number(closedLabel(a) !== null) - Number(closedLabel(b) !== null))
                .map((p) => (
                  <Row
                    key={p.id}
                    href={href('research', p.id)}
                    title={p.name}
                    {...(p.question === null ? {} : { meta: clip(p.question, 90), long: true })}
                    {...(p.missing
                      ? { label: '폴더 없음', tone: 'fail' as const }
                      : closedLabel(p) === null
                        ? {}
                        : { label: closedLabel(p) ?? '', tone: 'muted' as const })}
                  />
                ))
            )
          }
        </Loaded>
      </main>
    </>
  );
}

function Project({ id, tab }: { readonly id: number; readonly tab: ProjectTab }) {
  const hub = useHub();
  const list = usePoll<readonly ResearchProject[]>('research', () => hub.get('research', '/api/projects'), null);
  const project = list.data?.find((p) => p.id === id);
  const name = project?.name ?? '연구';
  const closed = project !== undefined && closedLabel(project) !== null;
  const at = (t: ProjectTab): string => (t === 'overview' ? href('research', id) : href('research', id, t));
  const tabs = [
    { href: at('overview'), label: '현황' },
    { href: at('experiments'), label: '실험' },
    { href: at('chat'), label: '대화' },
  ];
  return (
    <>
      <Head title={name} back="#/research" />
      <Tabs items={tabs} current={at(tab)} />
      {tab === 'chat' ? (
        <ResearchChat project={id} />
      ) : tab === 'experiments' ? (
        <Experiments project={id} />
      ) : (
        <Overview project={id} closed={closed} />
      )}
    </>
  );
}
