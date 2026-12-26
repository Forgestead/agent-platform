import type { ReactNode } from 'react';

import { AppLink } from '../../ui/bits.tsx';
import { Chart, Clock, Doc, Gauge, Layers, Send } from '../../ui/icons.tsx';
import { STUDY_VIEWS, type StudyViewId } from './study.ts';

const ICONS: Readonly<Record<StudyViewId, ReactNode>> = {
  map: <Layers size={15} />,
  journal: <Clock size={15} />,
  attempts: <Chart size={15} />,
  paper: <Doc size={15} />,
  submit: <Send size={15} />,
};

/** 현황의 하위 메뉴: 요약, 연구 지도, 일지, 시도, 원고, 투고. 여섯 화면의 같은 자리(맨 위)에 둔다. `null` 은 요약이다. */
export function StudyNav({ current }: { readonly current: StudyViewId | null }) {
  return (
    <div className="screen-h">
      <h1>현황</h1>
      <nav className="seg sd-nav" aria-label="현황 하위 메뉴">
        <AppLink href="/" className={current === null ? 'on' : ''} current={current === null}>
          <Gauge size={15} /> 요약
        </AppLink>
        {STUDY_VIEWS.map((v) => (
          <AppLink key={v.id} href={`/?view=${v.id}`} className={v.id === current ? 'on' : ''} current={v.id === current}>
            {ICONS[v.id]} {v.label}
          </AppLink>
        ))}
      </nav>
    </div>
  );
}
