import { memo } from 'react';

import { ago } from '../../lib/format.ts';
import { repoName } from './view-base.ts';
import type { Task } from './view-tasks.ts';

/** 목록의 작업 하나 */
export const TaskItem = memo(function TaskItem({
  t,
  model,
  selected,
  showProject,
  onOpen,
}: {
  readonly t: Task;
  /** 지금 실행 중이면 그 모델 */
  readonly model: string | null;
  readonly selected: boolean;
  /** 「전체」를 볼 때는 프로젝트를 함께 보인다 */
  readonly showProject: boolean;
  readonly onOpen: (t: Task) => void;
}) {
  const [cls, label] = t.badge;
  return (
    <button
      type="button"
      className={`sitem st-${cls} ${selected ? 'sel' : ''}`}
      data-k={t.key}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onOpen(t)}
    >
      <span className="r1">
        <span className="ref">
          {model !== null ? <i className={`runmini m-${model}`} title={`${model} 실행 중`} /> : null}
          {t.kind}
        </span>
        <span className={`badge ${cls}`}>{label}</span>
      </span>
      <span className="title" title={t.title}>
        {t.title}
      </span>
      <span className="r3">
        {showProject ? <span title={t.project}>{repoName(t.project)}</span> : null}
        {t.progress !== '' ? <span>{t.progress}</span> : null}
        <span>{ago(t.at)}</span>
      </span>
    </button>
  );
});
