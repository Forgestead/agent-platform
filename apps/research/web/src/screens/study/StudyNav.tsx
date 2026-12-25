import { AppLink } from '../../ui/bits.tsx';
import { STUDY_VIEWS, type StudyViewId } from './study.ts';

/** 연구 지도, 일지, 시도, 원고, 투고로 가는 줄. 현황의 맨 위와 그 화면들이 함께 쓴다. */
export function StudyNav({ current }: { readonly current: StudyViewId | null }) {
  return (
    <nav className="sd-nav" aria-label="연구 돌아보기">
      {STUDY_VIEWS.map((v) => (
        <AppLink key={v.id} href={`/?view=${v.id}`} className={v.id === current ? 'on' : ''} current={v.id === current}>
          {v.label}
        </AppLink>
      ))}
    </nav>
  );
}
