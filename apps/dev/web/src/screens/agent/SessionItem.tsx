import type { IssueSessionView } from '@api/agent.ts';
import { memo } from 'react';

import { ago, stateClass } from '../../lib/format.ts';
import { repoName, stateName } from './view.ts';

/** 목록의 세션 한 줄(바뀐 줄만 다시 그린다) */
export const SessionItem = memo(function SessionItem({
  s,
  model,
  selected,
  onSelect,
}: {
  readonly s: IssueSessionView;
  /** 지금 돌고 있으면 그 모델 */
  readonly model: string | null;
  readonly selected: boolean;
  readonly onSelect: (id: number) => void;
}) {
  return (
    <div className={`sitem st-${stateClass(s.state)} ${selected ? 'sel' : ''}`} onClick={() => onSelect(s.id)}>
      <div className="r1">
        <span className="ref">
          {model !== null ? <i className={`runmini m-${model}`} title={`${model} 실행 중`} /> : null}
          {repoName(s.projectPath)} <b>#{s.issueNumber}</b>
        </span>
        <span className={`badge ${stateClass(s.state)}`}>{stateName(s.state)}</span>
      </div>
      <div className="title" title={s.issueTitle ?? ''}>
        {s.issueTitle || '(제목 없음)'}
      </div>
      <div className="r3">
        <span>{ago(s.updatedAt)}</span>
        {s.feedbackRounds ? <span>피드백 {s.feedbackRounds}</span> : null}
        {s.prUrl ? <span>PR</span> : null}
      </div>
    </div>
  );
});
