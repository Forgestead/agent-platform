import { type Handoff, type LabRun, type LabTask, roleName, runBadge, stepTones, TASK_STEPS, taskBadge } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Row } from '../../ui/parts.tsx';

/** 진행 막대: 작업, 검증, PR, 반영. 단계를 주지 않는 옛 연구 플랫폼과 더 가지 않는 일에는 그리지 않는다 */
export function TaskSteps({ t }: { readonly t: LabTask }) {
  if (t.step == null) {
    return null;
  }
  const tones = stepTones(t.step, t.state);
  return (
    <ol className="stages" aria-label="진행 단계">
      {TASK_STEPS.map((name, i) => (
        <li key={name} className={tones[i]} aria-current={i === t.step ? 'step' : undefined}>
          {name}
        </li>
      ))}
    </ol>
  );
}

/** 작업 하나. 누르면 제출 내용과 검증 보고서가 있는 상세로 간다 */
export function TaskCard({ project, t }: { readonly project: number; readonly t: LabTask }) {
  return (
    <a className="card" href={href('research', project, 'task', t.id)}>
      <p className="card-title">
        {t.title} <Badge tone={taskBadge(t)}>{t.stateLabel}</Badge>
      </p>
      <TaskSteps t={t} />
      <p className="muted">
        {roleName(t.role)}
        {t.note === undefined ? '' : `. ${t.note}`}
      </p>
    </a>
  );
}

/** 에이전트의 실험 하나. 끝난 것은 한 줄로, 실행 중이거나 실패한 것은 단추와 이유까지 보인다. `task` 는 맡은 작업으로 가는 링크를 달 프로젝트다(작업 상세 안에서는 주지 않는다) */
export function RunRow({
  r,
  path,
  reload,
  task,
}: {
  readonly r: LabRun;
  readonly path: string;
  readonly reload: () => Promise<void>;
  readonly task?: number;
}) {
  const hub = useHub();
  const live = r.state === 'STARTING' || r.state === 'RUNNING';
  const badge = runBadge(r);
  const count = r.total === null ? `${r.done}회 완료` : `${r.total}회 중 ${r.done}회 완료`;
  if (!live && r.error === null && task !== undefined && r.taskId !== null) {
    return (
      <Row href={href('research', task, 'task', r.taskId)} title={r.taskTitle ?? r.profile} meta={count} {...badge} at={r.startedAt} />
    );
  }
  return (
    <div className="card">
      <p className="card-title">
        {r.taskTitle ?? r.profile} <Badge tone={badge.tone}>{badge.label}</Badge>
      </p>
      <p className="muted">
        에이전트, {r.profile}, {count}
      </p>
      {r.error !== null && <p className="error">{r.error}</p>}
      <div className="actions">
        {task !== undefined && r.taskId !== null && (
          <a className="btn plain" href={href('research', task, 'task', r.taskId)}>
            작업 보기
          </a>
        )}
        {live && (
          <Act
            kind="danger"
            ask="이 실험을 중지할까요?"
            run={async () => {
              await hub.act('research', 'POST', `${path}/stop`);
              await reload();
              return '실험을 중지했습니다.';
            }}
          >
            중지
          </Act>
        )}
      </div>
    </div>
  );
}

/** 답이 남긴 할 일. 답이 끝나면 자동으로 이어진다 */
export function NextWork({ h }: { readonly h: Handoff }) {
  return (
    <div className="card">
      <p className="card-title">이어서 할 일: {h.title}</p>
      <p>{h.sentText ?? h.brief}</p>
      {h.state !== 'SENT' && (
        <p className="muted">{h.state === 'KEPT' ? '이 할 일은 시작하지 않았습니다.' : '이 답이 끝나면 시작합니다.'}</p>
      )}
    </div>
  );
}
