import { type ApprovalView, MAX_FIX_ROUNDS, type RunView, type TaskView, TERMINAL_TASK_STATES, WORKER_NAMES } from '@api/harness.ts';
import { useState } from 'react';

import { AppLink, Empty } from '../../ui/bits.tsx';
import { Layers } from '../../ui/icons.tsx';
import { CheckBadge, StepBar } from '../../ui/team.tsx';
import { progressText } from '../experiments/series.ts';
import { PastDecisions } from './Approvals.tsx';

/** 끝난 작업을 접지 않고 보이는 수. */
const DONE_SHOWN = 3;

/** 진행 중인 작업을 모두 앞에, 끝난 작업은 최근 것부터 `DONE_SHOWN` 개(시험: test/team.test.ts). */
export function shownTasks(tasks: readonly TaskView[], all: boolean): { readonly list: readonly TaskView[]; readonly hidden: number } {
  const ended = (t: TaskView) => TERMINAL_TASK_STATES.includes(t.state);
  const open = tasks.filter((t) => !ended(t));
  const done = tasks.filter(ended).sort((a, b) => b.updatedAt - a.updatedAt);
  const kept = all ? done : done.slice(0, DONE_SHOWN);
  return { list: [...open, ...kept], hidden: done.length - kept.length };
}

/** 작업 한 줄 설명. 도는 실험이 있으면 그 진행을, 고치는 중이면 몇 번째인지를 적는다. */
export function taskNote(t: TaskView, runs: readonly RunView[]): string {
  const live = runs.find((r) => r.taskId === t.id && r.state === 'RUNNING');
  if (live !== undefined) {
    return `실험 ${progressText(live)}`;
  }
  return t.state === 'FIXING' ? `${t.note} (수정 ${t.iteration}/${MAX_FIX_ROUNDS})` : t.note;
}

/** 「맡긴 작업」: 연구팀에 맡긴 일마다 어느 단계인지. 누르면 제출 내용과 검증 보고서가 있는 상세(`/?task=`)로 간다. */
export function TasksCard({
  tasks,
  runs,
  approvals,
}: {
  readonly tasks: readonly TaskView[];
  readonly runs: readonly RunView[];
  readonly approvals: readonly ApprovalView[];
}) {
  const [all, setAll] = useState(false);
  const { list, hidden } = shownTasks(tasks, all);
  return (
    <section className="card" aria-labelledby="ov-task-h">
      <h2 className="card-h" id="ov-task-h">
        <span className="ic">
          <Layers size={14} />
        </span>
        맡긴 작업
        <span className="n">{tasks.length}</span>
        <span className="sp" />
        <AppLink href="/chat" className="card-link">
          대화에서 새로 맡기기
        </AppLink>
      </h2>
      {tasks.length === 0 ? (
        <Empty small title="아직 맡긴 작업이 없습니다">
          <p>대화에서 「연구팀에 맡기기」를 누르면 작업과 검증, 반영까지 여기에서 확인할 수 있습니다.</p>
        </Empty>
      ) : (
        <ul className="tm-tasks">
          {list.map((t) => (
            <li key={t.id}>
              <div className="tm-task-h">
                <AppLink href={`/?task=${t.id}`} className="tm-task-t">
                  {t.title}
                </AppLink>
                <span className="muted">{WORKER_NAMES[t.role]}</span>
                <span className="sp" />
                <CheckBadge label={t.stateLabel} tone={t.tone} />
              </div>
              <StepBar step={t.step} tone={t.tone} />
              <p className="tm-note">{taskNote(t, runs)}</p>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 ? (
        <button type="button" className="more-btn" onClick={() => setAll(true)}>
          끝난 작업 {hidden}건 더 보기
        </button>
      ) : null}
      <PastDecisions approvals={approvals} />
    </section>
  );
}
