import { AppLink } from '../../ui/bits.tsx';
import { Back } from '../../ui/icons.tsx';
import { Attempts } from './Attempts.tsx';
import { Journal } from './Journal.tsx';
import { MapView } from './MapView.tsx';
import { Paper } from './Paper.tsx';
import type { StudyViewId } from './study.ts';
import { StudyNav } from './StudyNav.tsx';
import { Submit } from './Submit.tsx';

/** 현황에서 여는 다섯 화면(`/?view=map|journal|attempts|paper|submit`): 오래 가는 연구에서 어디까지 왔고 왜 그렇게 정했는지 되짚는다. */
export function Study({
  projectId,
  view,
  month,
}: {
  readonly projectId: number;
  readonly view: StudyViewId;
  readonly month: string | null;
}) {
  return (
    <div className="wrap sd">
      <div className="screen-h">
        <AppLink href="/" className="btn sm ghost">
          <Back size={14} /> 현황
        </AppLink>
        <StudyNav current={view} />
      </div>
      {view === 'map' ? <MapView projectId={projectId} /> : null}
      {view === 'journal' ? <Journal projectId={projectId} month={month} /> : null}
      {view === 'paper' ? <Paper projectId={projectId} /> : null}
      {view === 'submit' ? <Submit projectId={projectId} /> : null}
      {view === 'attempts' ? <Attempts projectId={projectId} /> : null}
    </div>
  );
}
