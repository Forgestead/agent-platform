import { MAX_FIX_ROUNDS, type ReportView, ROLE_LABELS, type TaskView, TERMINAL_TASK_STATES } from '@api/harness.ts';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { Empty, LongText, Skeleton } from '../../ui/bits.tsx';
import { Back, External, Stop } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { Runs } from './Runs.tsx';
import { taskTone } from './series.ts';

/** 작업 목록: Manager 가 맡긴 작업마다 역할, 상태, 수정 차수, PR. */
export function Tasks({ projectId, onPick }: { readonly projectId: number; readonly onPick: (id: number) => void }) {
  const res = useResource(`h-tasks:${projectId}`, (signal) => api.harness.tasks(projectId, signal), { projectId, kinds: ['h-task'] });
  if (res.data === null) {
    return res.error === null ? <Skeleton lines={4} /> : <div className="form-err">{res.error}</div>;
  }
  if (res.data.length === 0) {
    return (
      <Empty title="아직 작업이 없습니다">
        Manager 에게 할 일을 적으면 작업으로 나눠 맡기고, 여기에서 검증과 병합까지 따라갈 수 있습니다.
      </Empty>
    );
  }
  return (
    <table className="tbl lab-tasks">
      <thead>
        <tr>
          <th>#</th>
          <th>작업</th>
          <th>담당</th>
          <th>상태</th>
          <th>PR</th>
          <th>바뀐 때</th>
        </tr>
      </thead>
      <tbody>
        {res.data.map((t) => (
          <tr key={t.id}>
            <td>{t.id}</td>
            <td>
              <button type="button" className="linkish" onClick={() => onPick(t.id)}>
                {t.title}
              </button>
              {t.claims.length > 0 ? <span className="muted"> {t.claims.join(', ')}</span> : null}
            </td>
            <td>{ROLE_LABELS[t.role]}</td>
            <td>
              <StateBadge t={t} />
            </td>
            <td>
              {t.prUrl === null ? (
                ''
              ) : (
                <a href={t.prUrl} target="_blank" rel="noreferrer">
                  #{t.prNumber}
                </a>
              )}
            </td>
            <td className="muted">{ago(t.updatedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StateBadge({ t }: { readonly t: TaskView }) {
  const tone = taskTone(t.state);
  return (
    <span className={`badge ${tone}`}>
      {tone === 'run' ? <span className="spin" aria-hidden="true" /> : null}
      {t.stateLabel}
      {t.iteration > 0 ? ` (수정 ${t.iteration}/${MAX_FIX_ROUNDS})` : ''}
    </span>
  );
}

/** 작업 하나: 목표, 제출 내용, 검증 보고서(차수마다), 이 작업의 실험 실행. */
export function TaskDetail({
  projectId,
  taskId,
  onBack,
}: {
  readonly projectId: number;
  readonly taskId: number;
  readonly onBack: () => void;
}) {
  const res = useResource(`h-task:${taskId}`, (signal) => api.harness.task(projectId, taskId, signal), {
    projectId,
    kinds: ['h-task', 'h-report'],
  });
  const d = res.data;
  const cancel = async () => {
    if (
      !(await confirmAsk({
        title: '작업 취소',
        body: `작업 #${taskId} 를 멈추고 취소합니다. 브랜치와 기록은 남습니다.`,
        ok: '취소하기',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.harness.cancelTask(projectId, taskId);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  return (
    <div className="lab-taskd">
      <div className="row">
        <button type="button" className="btn sm" onClick={onBack}>
          <Back size={13} /> 작업 목록
        </button>
        <span className="sp" />
        {d !== null && !TERMINAL_TASK_STATES.includes(d.task.state) ? (
          <button type="button" className="btn sm" onClick={() => void cancel()}>
            <Stop size={12} /> 취소
          </button>
        ) : null}
      </div>
      {d === null ? (
        res.error === null ? (
          <Skeleton lines={5} />
        ) : (
          <div className="form-err">{res.error}</div>
        )
      ) : (
        <>
          <h2 className="lab-taskd-t">
            #{d.task.id} {d.task.title} <StateBadge t={d.task} />
          </h2>
          <dl className="lab-kv">
            <dt>담당</dt>
            <dd>{ROLE_LABELS[d.task.role]}</dd>
            <dt>연결</dt>
            <dd>{d.task.claims.join(', ') || '없음'}</dd>
            <dt>브랜치</dt>
            <dd>
              <code>{d.task.branch ?? '아직 없음'}</code>
              {d.task.prUrl === null ? null : (
                <>
                  {' '}
                  <a href={d.task.prUrl} target="_blank" rel="noreferrer">
                    PR #{d.task.prNumber} <External />
                  </a>
                </>
              )}
            </dd>
            <dt>목표</dt>
            <dd>
              <LongText text={d.task.goal} md />
            </dd>
            <dt>완료 조건</dt>
            <dd>
              <LongText text={d.task.acceptance} md />
            </dd>
          </dl>
          {d.task.error === null ? null : <div className="form-err">{d.task.error}</div>}
          {d.task.submission === null ? null : (
            <section className="card">
              <div className="card-h">제출</div>
              <LongText text={d.task.submission.summary} md />
              {d.task.submission.files.length > 0 ? <p className="muted">파일: {d.task.submission.files.join(', ')}</p> : null}
              {d.task.submission.evidence.length > 0 ? <p className="muted">근거: {d.task.submission.evidence.join(', ')}</p> : null}
            </section>
          )}
          {d.reports.map((r) => (
            <Report key={r.id} r={r} />
          ))}
          {d.runs.length > 0 ? (
            <section className="card">
              <div className="card-h">이 작업의 실험</div>
              <Runs projectId={projectId} taskId={taskId} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function Report({ r }: { readonly r: ReportView }) {
  return (
    <section className="card lab-report">
      <div className="card-h">
        검증 보고서 {r.iteration + 1}차{' '}
        <span className={`badge ${r.verdict === 'pass' ? 'ok' : 'err'}`}>{r.verdict === 'pass' ? '통과' : '수정 요청'}</span>
        <span className="sp" />
        <span className="muted">{ago(r.createdAt)}</span>
      </div>
      <LongText text={r.summary} md />
      {r.issues.length > 0 ? (
        <div className="tscroll">
          <table className="tbl lab-issues">
            <thead>
              <tr>
                <th>번호</th>
                <th>위치</th>
                <th>유형</th>
                <th>현상</th>
                <th>규칙</th>
                <th>이유</th>
                <th>담당</th>
                <th>요청</th>
              </tr>
            </thead>
            <tbody>
              {r.issues.map((i) => (
                <tr key={i.id}>
                  <td>{i.id}</td>
                  <td>
                    <code>{i.file}</code> {i.location}
                  </td>
                  <td>{i.type}</td>
                  <td>{i.observed}</td>
                  <td>{i.rule}</td>
                  <td>{i.reason}</td>
                  <td>{i.owner}</td>
                  <td>{i.request}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {r.rechecks.length > 0 ? (
        <ul className="lab-rechecks">
          {r.rechecks.map((c) => (
            <li key={c.id}>
              <span className={`badge ${c.resolved ? 'ok' : 'err'}`}>{c.resolved ? '해결' : '미해결'}</span> {c.id} {c.note}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
