import { idOf } from '../../lib/route.ts';
import { Head, Tabs } from '../../ui/parts.tsx';
import { Asks, AskScreen, NewAsk } from './Asks.tsx';
import { Issues, NewIssue, StartIssue } from './Issues.tsx';
import { Notices } from './Notices.tsx';
import { Repos } from './Repos.tsx';
import { Routines } from './Routines.tsx';
import { SessionScreen } from './Session.tsx';
import { Spaces, SpaceScreen, SpaceThread } from './Spaces.tsx';

const TABS = [
  { href: '#/dev', label: '이슈' },
  { href: '#/dev/asks', label: '질의' },
  { href: '#/dev/spaces', label: '작업 공간' },
  { href: '#/dev/routines', label: '루틴' },
  { href: '#/dev/notices', label: '알림' },
];

export function DevScreens({ path }: { readonly path: readonly string[] }) {
  const [kind, a, b] = path;
  const id = idOf(a);
  if (kind === 'session' && id !== null) {
    return <SessionScreen key={id} id={id} />;
  }
  if (kind === 'start') {
    return <StartIssue project={a ?? null} />;
  }
  if (kind === 'repos') {
    return <Repos />;
  }
  if (kind === 'new') {
    return <NewIssue />;
  }
  if (kind === 'ask') {
    return id === null ? <NewAsk /> : <AskScreen key={id} id={id} />;
  }
  if (kind === 'space' && id !== null) {
    return b === undefined ? <SpaceScreen key={id} id={id} /> : <SpaceThread key={`${id}/${b}`} id={id} threadId={idOf(b)} />;
  }
  const current = kind === 'asks' || kind === 'spaces' || kind === 'routines' || kind === 'notices' ? `#/dev/${kind}` : '#/dev';
  return (
    <>
      <Head title="개발" />
      <Tabs items={TABS} current={current} />
      <main>
        {kind === 'asks' ? (
          <Asks />
        ) : kind === 'spaces' ? (
          <Spaces />
        ) : kind === 'routines' ? (
          <Routines />
        ) : kind === 'notices' ? (
          <Notices />
        ) : (
          <Issues />
        )}
      </main>
    </>
  );
}
