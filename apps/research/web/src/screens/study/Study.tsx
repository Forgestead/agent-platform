import { AppLink } from '../../ui/bits.tsx';
import { Back } from '../../ui/icons.tsx';
import { Attempts } from './Attempts.tsx';
import { Journal } from './Journal.tsx';
import { MapView } from './MapView.tsx';
import { Paper } from './Paper.tsx';
import { STUDY_VIEWS, type StudyViewId } from './study.ts';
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
        <nav className="sd-nav" aria-label="연구 돌아보기">
          {STUDY_VIEWS.map((v) => (
            <AppLink key={v.id} href={`/?view=${v.id}`} className={v.id === view ? 'on' : ''} current={v.id === view}>
              {v.label}
            </AppLink>
          ))}
        </nav>
      </div>
      {view === 'map' ? <MapView projectId={projectId} /> : null}
      {view === 'journal' ? <Journal projectId={projectId} month={month} /> : null}
      {view === 'paper' ? <Paper projectId={projectId} /> : null}
      {view === 'submit' ? <Submit projectId={projectId} /> : null}
      {view === 'attempts' ? <Attempts projectId={projectId} /> : null}
    </div>
  );
}
