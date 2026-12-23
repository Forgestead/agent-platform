import { clip } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { jobItem, type ResearchJob, type ResearchProject } from '../../lib/research.ts';
import { href, idOf } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Empty, Head, Loaded, Note, Row, Section, Tabs } from '../../ui/parts.tsx';
import { ResearchChat } from './Chat.tsx';
import { Experiments } from './Experiments.tsx';
import { ResearchJobScreen } from './Job.tsx';
import { Lab, LabTaskScreen } from './Lab.tsx';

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
  return <Project key={project} id={project} tab={b ?? 'jobs'} />;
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
              <Empty>등록한 연구 프로젝트가 없습니다. PC 화면에서 폴더를 등록하세요.</Empty>
            ) : (
              d.map((p) => (
                <Row
                  key={p.id}
                  href={href('research', p.id)}
                  title={p.name}
                  {...(p.question === null ? {} : { meta: clip(p.question, 90) })}
                  {...(p.missing ? { label: '폴더 없음', tone: 'fail' as const } : {})}
                />
              ))
            )
          }
        </Loaded>
      </main>
    </>
  );
}

function Project({ id, tab }: { readonly id: number; readonly tab: string }) {
  const hub = useHub();
  const list = usePoll<readonly ResearchProject[]>('research', () => hub.get('research', '/api/projects'), null);
  const name = list.data?.find((p) => p.id === id)?.name ?? '연구';
  const at = (name2: string): string => href('research', id, name2);
  const tabs = [
    { href: at('jobs'), label: '작업' },
    { href: at('lab'), label: '연구실' },
    { href: at('chat'), label: '대화' },
    { href: at('experiments'), label: '실험' },
  ];
  return (
    <>
      <Head title={name} back="#/research" />
      <Tabs items={tabs} current={at(tab)} />
      {tab === 'lab' ? (
        <Lab project={id} />
      ) : tab === 'chat' ? (
        <ResearchChat project={id} />
      ) : tab === 'experiments' ? (
        <Experiments project={id} />
      ) : (
        <Jobs project={id} />
      )}
    </>
  );
}

function Jobs({ project }: { readonly project: number }) {
  const hub = useHub();
  const jobs = usePoll<readonly ResearchJob[]>(
    `jobs:${project}`,
    () => hub.get('research', `/api/projects/${project}/jobs?limit=40`),
    6000,
  );
  return (
    <main>
      <Loaded from={jobs}>
        {(d) => {
          const items = d.map((j) => jobItem(j, ''));
          const live = items.filter((i) => i.tone === 'run');
          const rest = items.filter((i) => i.tone !== 'run');
          const row = (i: (typeof items)[number]) => (
            <Row key={i.key} href={i.href} title={i.title} meta={i.meta.replace(/^, /, '')} label={i.label} tone={i.tone} at={i.at} />
          );
          return (
            <>
              <Section title="실행 중인 작업">{live.length === 0 ? <Empty>지금 실행 중인 작업이 없습니다.</Empty> : live.map(row)}</Section>
              {rest.length > 0 && <Section title="끝난 작업">{rest.map(row)}</Section>}
              {d.length === 0 && <Note>「대화」에서 시키거나 「연구실」의 Manager에게 맡기면 여기에 작업이 쌓입니다.</Note>}
            </>
          );
        }}
      </Loaded>
    </main>
  );
}
