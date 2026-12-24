import type { OverviewView } from '@api/views.ts';

import { useFlash } from '../../lib/flash.ts';
import { navigate } from '../../lib/router.ts';
import { Book, Bulb, Flask, Search } from '../../ui/icons.tsx';

/**
 * 숫자 타일: 참고 문헌(분석 완료·전체), 검색 후보(대기), 실험(완료·실패·진행), 발견. 누르면 그 화면으로 간다.
 * 큰 숫자는 비례 숫자(정렬이 필요 없는 홀로 선 수). 상태 색은 점과 글을 함께 써서 색만으로 뜻을 전하지 않는다.
 */
export function Tiles({ counts }: { readonly counts: OverviewView['counts'] }) {
  const refFlash = useFlash(['reference']);
  const candFlash = useFlash(['candidate']);
  const expFlash = useFlash(['experiment']);
  const findFlash = useFlash(['finding']);
  const pct = counts.referencesTotal === 0 ? 0 : Math.round((counts.referencesDone / counts.referencesTotal) * 100);
  return (
    <div className="tiles" role="group" aria-label="숫자 요약">
      <button
        type="button"
        className={`tile${refFlash ? ' flash' : ''}`}
        onClick={() => navigate('/literature?tab=library')}
        aria-label={`참고 문헌: 전체 ${counts.referencesTotal}편 중 ${counts.referencesDone}편 분석 완료. 서재로`}
      >
        <span className="tl">
          <Book size={13} /> 참고 문헌 분석
        </span>
        <span className="tv">
          {counts.referencesDone}
          <small>/ {counts.referencesTotal}편</small>
        </span>
        <span className="tmeter" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </span>
      </button>
      <button
        type="button"
        className={`tile${candFlash ? ' flash' : ''}`}
        onClick={() => navigate('/literature?tab=search')}
        aria-label={`검색 후보 대기 ${counts.candidatesPending}개. 검색으로`}
      >
        <span className="tl">
          <Search size={13} /> 검색 후보
        </span>
        <span className="tv">
          {counts.candidatesPending}
          <small>개 대기</small>
        </span>
        <span className="tsub">{counts.candidatesPending > 0 ? '추가하거나 무시해 주세요' : '키워드로 문헌을 찾아보세요'}</span>
      </button>
      <button
        type="button"
        className={`tile${expFlash ? ' flash' : ''}`}
        onClick={() => navigate('/experiments')}
        aria-label={`실험: 완료 ${counts.experimentsDone}, 실패 ${counts.experimentsFailed}, 진행 ${counts.experimentsActive}. 실험으로`}
      >
        <span className="tl">
          <Flask size={13} /> 실험
        </span>
        <span className="tv triple">
          <span>
            <i className="dot" />
            {counts.experimentsDone}
            <small>완료</small>
          </span>
          <span>
            <i className="dot err" />
            {counts.experimentsFailed}
            <small>실패</small>
          </span>
          <span>
            <i className="dot run" />
            {counts.experimentsActive}
            <small>진행</small>
          </span>
        </span>
        <span className="tsub">진행 = 계획·승인·실행 중</span>
      </button>
      <button
        type="button"
        className={`tile${findFlash ? ' flash' : ''}`}
        onClick={() => document.getElementById('ov-findings')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        aria-label={`발견 ${counts.findings}개. 핵심 발견 카드로`}
      >
        <span className="tl">
          <Bulb size={13} /> 발견
        </span>
        <span className="tv">
          {counts.findings}
          <small>개</small>
        </span>
        <span className="tsub">논문, 실험, 대화, 검증한 작업, 직접 입력</span>
      </button>
    </div>
  );
}
