import { idOf } from '../../lib/route.ts';
import { Head, Tabs } from '../../ui/parts.tsx';
import { AskScreen, NewAsk } from './Asks.tsx';
import { CandidateScreen } from './Candidate.tsx';
import { PickIssue, StartIssue } from './Issues.tsx';
import { NewTask } from './NewTask.tsx';
import { Notices } from './Notices.tsx';
import { PlanScreen } from './Plan.tsx';
import { Repos } from './Repos.tsx';
import { SessionScreen } from './Session.tsx';
import { SpaceScreen, SpaceThread } from './Spaces.tsx';
import { Talks } from './Talks.tsx';
import { Work } from './Work.tsx';

const TABS = [
  { href: '#/dev', label: '작업' },
  { href: '#/dev/talks', label: '대화' },
  { href: '#/dev/notices', label: '알림' },
];
/** 하나로 합친 옛 메뉴(조사, 코드, 루틴). 이미 나간 알림과 뒤로 가기가 이 주소를 쓴다 */
const TALKS = new Set(['talks', 'asks', 'spaces', 'routines']);

export function DevScreens({ path }: { readonly path: readonly string[] }) {
  const [kind = '', a, b] = path;
  const id = idOf(a);
  if (kind === 'session' && id !== null) {
    return <SessionScreen key={id} id={id} />;
  }
  if (kind === 'plan' && id !== null) {
    return <PlanScreen key={id} id={id} />;
  }
  if (kind === 'candidate' && id !== null) {
    return <CandidateScreen key={id} id={id} />;
  }
  if (kind === 'start') {
    return a === undefined ? <PickIssue /> : <StartIssue project={a} />;
  }
  if (kind === 'repos') {
    return <Repos />;
  }
  if (kind === 'new') {
    return <NewTask />;
  }
  if (kind === 'ask') {
    return id === null ? <NewAsk /> : <AskScreen key={id} id={id} />;
  }
  if (kind === 'space' && id !== null) {
    return b === undefined ? <SpaceScreen key={id} id={id} /> : <SpaceThread key={`${id}/${b}`} id={id} threadId={idOf(b)} />;
  }
  const tab = TALKS.has(kind) ? 'talks' : kind === 'notices' ? 'notices' : null;
  return (
    <>
      <Head title="개발">
        <a className="head-btn" href="#/dev/repos">
          프로젝트 관리
        </a>
      </Head>
      <Tabs items={TABS} current={tab === null ? '#/dev' : `#/dev/${tab}`} />
      <main>{tab === 'talks' ? <Talks /> : tab === 'notices' ? <Notices /> : <Work />}</main>
    </>
  );
}
