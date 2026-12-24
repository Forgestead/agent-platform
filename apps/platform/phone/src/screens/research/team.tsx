import { useState } from 'react';

import { type Handoff, type LabRun, type LabTask, roleName, runBadge, stepTones, TASK_STEPS, taskBadge } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge } from '../../ui/parts.tsx';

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

/** 맡긴 작업 하나. 누르면 제출 내용과 검증 보고서가 있는 상세로 간다 */
export function TaskCard({ project, t }: { readonly project: number; readonly t: LabTask }) {
  return (
    <a className="card" href={href('research', project, 'task', t.id)}>
      <p className="card-title">
        {t.title} <Badge tone={taskBadge(t)}>{t.stateLabel}</Badge>
      </p>
      <TaskSteps t={t} />
      <p className="muted">
        연구팀, {roleName(t.role)}
        {t.note === undefined ? '' : `. ${t.note}`}
      </p>
    </a>
  );
}

/** 연구팀의 실험 하나. `task` 는 맡은 작업으로 가는 링크를 달 프로젝트다(작업 상세 안에서는 주지 않는다) */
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
  return (
    <div className="card">
      <p className="card-title">
        {r.taskTitle ?? r.profile} <Badge tone={badge.tone}>{badge.label}</Badge>
      </p>
      <p className="muted">
        연구팀, {r.profile}, {r.total === null ? `${r.done}회 완료` : `${r.total}회 중 ${r.done}회 완료`}
      </p>
      {r.error !== null && <p className="error">{r.error}</p>}
      <div className="actions">
        {task !== undefined && r.taskId !== null && (
          <a className="btn plain" href={href('research', task, 'task', r.taskId)}>
            맡긴 작업 보기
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

/** 답 아래의 맡기기 제안. 「맡기기」를 눌러야 연구팀이 시작한다 */
export function HandoffCard({
  h,
  path,
  enabled,
  reload,
}: {
  readonly h: Handoff;
  readonly path: string;
  readonly enabled: boolean;
  readonly reload: () => Promise<void>;
}) {
  const hub = useHub();
  const [text, setText] = useState(h.brief);
  if (h.state !== 'SUGGESTED') {
    return <p className="muted">{h.state === 'SENT' ? `연구팀에 맡김: ${h.sentText ?? h.brief}` : '맡기지 않고 대화로 이어 갑니다.'}</p>;
  }
  const answer = async (accept: boolean): Promise<string | void> => {
    await hub.act('research', 'POST', `${path}/${h.id}`, { accept, text: accept ? text.trim() : '' });
    await reload();
    return accept ? '연구팀에 맡겼습니다.' : undefined;
  };
  return (
    <div className="card">
      <p className="card-title">이 일은 연구팀에 맡길까요?</p>
      <p>{h.reason}</p>
      <label className="field">
        맡길 내용
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="muted">
        {enabled ? '이 대화에서 정한 내용도 함께 전달합니다.' : '지금은 연구팀에 맡길 수 없습니다. PC에서 확인하세요.'}
      </p>
      <div className="actions">
        <Act kind="main" disabled={!enabled || text.trim() === ''} run={() => answer(true)}>
          맡기기
        </Act>
        <Act run={() => answer(false)}>여기서 계속하기</Act>
      </div>
    </div>
  );
}
