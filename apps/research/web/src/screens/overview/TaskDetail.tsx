import { type BlindView, type ReportView, TERMINAL_TASK_STATES, WORKER_NAMES } from '@api/harness.ts';

import { api, errorText } from '../../lib/api.ts';
import { claimsText } from '../../lib/claim-names.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { AppLink, LongText, Skeleton } from '../../ui/bits.tsx';
import { Back, External, Stop } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { CheckBadge, StepBar } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { progressText } from '../experiments/series.ts';
import { taskNote } from './TasksCard.tsx';
import { useClaimNames } from './use-claims.ts';

/** 작업 하나(`/?task=3`): 단계, 제출 내용과 마지막 검증 보고서, 이 작업의 실험. 맡긴 일과 검증 과정은 접어 둔다. */
export function TaskDetail({ projectId, taskId }: { readonly projectId: number; readonly taskId: number }) {
  const res = useResource(`h-task:${taskId}`, (signal) => api.harness.task(projectId, taskId, signal), {
    projectId,
    kinds: ['h-task', 'h-report', 'h-run'],
  });
  const d = res.data;
  const names = useClaimNames(projectId);
  // 결론이 먼저 보이게 마지막 보고서만 앞에 두고, 그 앞의 차수는 접는다
  const reports = [...(d?.reports ?? [])].sort((x, y) => y.iteration - x.iteration);
  const latest = reports[0];
  const earlier = reports.slice(1);
  const cancel = async () => {
    if (
      !(await confirmAsk({
        title: '작업 취소',
        body: '작업을 멈추고 취소합니다. 브랜치와 기록은 남습니다.',
        ok: '작업 취소',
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
    <div className="wrap tm-taskd">
      <div className="screen-h">
        <AppLink href="/" className="btn sm ghost">
          <Back size={14} /> 현황
        </AppLink>
        <span className="sp" />
        {d !== null && !TERMINAL_TASK_STATES.includes(d.task.state) ? (
          <button type="button" className="btn sm" onClick={() => void cancel()}>
            <Stop size={12} /> 작업 취소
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
          <section className="card tm-task-top" aria-label="작업 상태">
            <h1 className="tm-taskd-t">
              {d.task.title} <CheckBadge label={d.task.stateLabel} tone={d.task.tone} spin />
            </h1>
            <StepBar step={d.task.step} tone={d.task.tone} />
            <p className="tm-note">{taskNote(d.task, d.runs)}</p>
            {d.task.error === null ? null : <div className="form-err">{d.task.error}</div>}
          </section>
          {d.task.submission === null ? null : (
            <section className="card">
              <h2 className="card-h">제출한 결과</h2>
              <LongText text={d.task.submission.summary} md />
              {d.task.submission.files.length > 0 ? <p className="muted">파일: {d.task.submission.files.join(', ')}</p> : null}
              {d.task.submission.evidence.length > 0 ? <p className="muted">근거: {d.task.submission.evidence.join(', ')}</p> : null}
            </section>
          )}
          {latest === undefined ? null : <Report r={latest} />}
          {d.runs.length > 0 ? (
            <section className="card">
              <h2 className="card-h">이 작업의 실험</h2>
              <ul className="tm-runs-of">
                {d.runs.map((r) => (
                  <li key={r.id}>
                    <AppLink href={`/experiments?run=${r.id}`}>{r.profile}</AppLink>
                    <span className="muted">
                      {r.purposeLabel === null ? '' : `${r.purposeLabel}용, `}
                      {r.stateLabel}, {progressText(r)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <details className="card fold" open={d.task.submission === null}>
            <summary>작업 내용과 완료 조건</summary>
            <dl className="tm-kv fold-body">
              <dt>담당</dt>
              <dd>{WORKER_NAMES[d.task.role]}</dd>
              <dt>주장</dt>
              <dd>{claimsText(names, d.task.claims) || '없음'}</dd>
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
          </details>
          {earlier.length + d.blinds.length === 0 ? null : (
            <details className="card fold">
              <summary>검증 과정 (먼저 계산한 값, 이전 보고서)</summary>
              <div className="fold-body tm-past">
                {d.blinds.map((b) => (
                  <Blind key={b.id} b={b} />
                ))}
                {earlier.map((r) => (
                  <Report key={r.id} r={r} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** 검증 에이전트가 제출을 보기 전에 계산한 값. */
function Blind({ b }: { readonly b: BlindView }) {
  return (
    <section className="card">
      <h2 className="card-h">
        먼저 계산한 값
        <span className="sp" />
        <span className="sub">{ago(b.createdAt)}</span>
      </h2>
      <p className="muted">검증 에이전트가 제출한 결과를 보기 전에 원시 결과에서 직접 계산했습니다.</p>
      {b.blocked === '' ? null : <div className="callout info">계산하지 못한 이유: {b.blocked}</div>}
      {b.values.length > 0 ? (
        <div className="tscroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>값의 이름</th>
                <th>계산한 값</th>
                <th>계산한 방법</th>
              </tr>
            </thead>
            <tbody>
              {b.values.map((v) => (
                <tr key={v.name}>
                  <td>{v.name}</td>
                  <td>{v.value}</td>
                  <td>{v.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {b.judgement === '' ? null : <LongText text={b.judgement} md />}
    </section>
  );
}

function Report({ r }: { readonly r: ReportView }) {
  return (
    <section className="card tm-report">
      <h2 className="card-h">
        검증 보고서 {r.iteration + 1}차{' '}
        <span className={`badge ${r.verdict === 'pass' ? 'ok' : 'err'}`}>{r.verdict === 'pass' ? '통과' : '수정 요청'}</span>
        <span className="sp" />
        <span className="sub">{ago(r.createdAt)}</span>
      </h2>
      <LongText text={r.summary} md />
      {r.compared.length > 0 ? (
        <div className="tscroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>값의 이름</th>
                <th>검증에서 계산</th>
                <th>제출</th>
                <th>비교</th>
              </tr>
            </thead>
            <tbody>
              {r.compared.map((x) => (
                <tr key={x.name}>
                  <td>{x.name}</td>
                  <td>{x.mine}</td>
                  <td>{x.theirs}</td>
                  <td>
                    <span className={`badge ${x.match ? 'ok' : 'err'}`}>{x.match ? '맞음' : '다름'}</span> {x.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {r.issues.length > 0 ? (
        <ul className="tm-issues" aria-label="수정 요청">
          {r.issues.map((i) => (
            <li key={i.id}>
              <b>{i.observed}</b>
              <div>요청: {i.request}</div>
              <details className="fold">
                <summary>위치와 이유</summary>
                <dl className="tm-kv fold-body">
                  <dt>번호</dt>
                  <dd>
                    {i.id}, {i.type}
                  </dd>
                  <dt>위치</dt>
                  <dd>
                    <code>{i.file}</code> {i.location}
                  </dd>
                  <dt>규칙</dt>
                  <dd>{i.rule}</dd>
                  <dt>이유</dt>
                  <dd>{i.reason}</dd>
                  <dt>담당</dt>
                  <dd>{i.owner}</dd>
                </dl>
              </details>
            </li>
          ))}
        </ul>
      ) : null}
      {r.rechecks.length > 0 ? (
        <ul className="tm-rechecks">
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
