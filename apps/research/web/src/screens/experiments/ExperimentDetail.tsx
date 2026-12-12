import type { ExperimentDetailView } from '@api/views.ts';
import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { fullTime, metricValue, pad3, shortDate, span } from '../../lib/format.ts';
import { mdLite } from '../../lib/md-lite.ts';
import { useNow, useResource } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { ActivityLog } from '../../ui/ActivityLog.tsx';
import { AppLink, ExperimentBadge, Skeleton } from '../../ui/bits.tsx';
import { Back, Check, Doc, Flask, Play, Stop, Table, Terminal, Trash, Warn } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { Commands } from './Commands.tsx';
import { Files } from './Files.tsx';

/**
 * 실험 상세: 계획(가설·단계·돌릴 명령·볼 지표·예상 시간), 승인·피드백(계획일 때, Windows 면 승인 비활성과 이유), 계획 버리기,
 * 실행 중이면 중단과 실시간 진행, 실행한 명령 타임라인, 만든 파일 미리보기, 지표 표, 결론.
 */
export function ExperimentDetail({ projectId, id }: { readonly projectId: number; readonly id: number }) {
  const [runJobId, setRunJobId] = useState<number | null>(null);
  const det = useResource(`exp:${id}`, (signal) => api.experiments.detail(id, signal), {
    projectId,
    delay: 600,
    match: (m) =>
      (m.type === 'record' && m.kind === 'experiment' && m.id === id) ||
      (runJobId !== null && ((m.type === 'job' && m.job.id === runJobId) || (m.type === 'activity' && m.event.jobId === runJobId))),
  });
  const d = det.data;
  if (d !== null && d.experiment.runJobId !== runJobId) {
    setRunJobId(d.experiment.runJobId);
  }

  if (d === null) {
    return (
      <div className="wrap">
        <BackLink />
        <div className="card">
          {det.error === null ? (
            <Skeleton lines={6} />
          ) : (
            <div className="callout err" role="alert">
              실험을 읽지 못했습니다: {det.error}
            </div>
          )}
        </div>
      </div>
    );
  }
  return <DetailBody projectId={projectId} d={d} />;
}

function BackLink() {
  return (
    <div className="screen-h">
      <AppLink href="/experiments" className="btn sm ghost">
        <Back size={14} /> 실험 목록
      </AppLink>
    </div>
  );
}

function DetailBody({ projectId, d }: { readonly projectId: number; readonly d: ExperimentDetailView }) {
  const e = d.experiment;
  const flashOn = useFlash([`experiment:${e.id}`]);
  const now = useNow(1000, e.status === 'RUNNING');
  const replans = useActiveOf(projectId, ['EXP_PLAN']).filter((j) => j.experimentId === e.id);
  const [busy, setBusy] = useState<'approve' | 'feedback' | 'discard' | 'abort' | null>(null);
  const [feedback, setFeedback] = useState('');

  const approve = async () => {
    setBusy('approve');
    try {
      await api.experiments.approve(e.id);
      void app.loadActive();
      toast(`실험 ${pad3(e.no)} 을 승인했습니다. 실행 줄에 올렸습니다.`, 'ok');
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(null);
    }
  };

  const sendFeedback = async (ev: FormEvent) => {
    ev.preventDefault();
    if (feedback.trim() === '') {
      return;
    }
    setBusy('feedback');
    try {
      await api.experiments.feedback(e.id, feedback.trim());
      void app.loadActive();
      setFeedback('');
      toast('피드백을 보냈습니다. Claude 가 같은 대화에서 계획을 다시 세웁니다.', 'ok');
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    const yes = await confirmAsk({
      title: '계획 버리기',
      body: <p>실험 {pad3(e.no)} 「{e.title}」 의 계획을 버립니다. 실행하지 않고 「중단」 상태로 남습니다.</p>,
      ok: '계획 버리기',
      danger: true,
    });
    if (!yes) {
      return;
    }
    setBusy('discard');
    try {
      await api.experiments.discard(e.id);
      toast('계획을 버렸습니다.', 'ok');
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(null);
    }
  };

  const abort = async () => {
    if (e.runJobId === null) {
      return;
    }
    const yes = await confirmAsk({ title: '실험 중단', body: <p>도는 실험을 멈춥니다. 그때까지 만든 파일은 폴더에 남습니다.</p>, ok: '중단', danger: true });
    if (!yes) {
      return;
    }
    setBusy('abort');
    try {
      await api.jobs.abort(e.runJobId);
      void app.loadActive();
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(null);
    }
  };

  const job = d.runJob;
  const took = e.startedAt === null ? '' : span(e.startedAt, e.finishedAt, now);
  return (
    <div className="wrap expd">
      <BackLink />
      <section className={`card ed-head${flashOn ? ' flash' : ''}`} aria-labelledby="ed-title">
        <div className="ed-top">
          <span className="ec-no mono">#{pad3(e.no)}</span>
          <h1 id="ed-title">{e.title}</h1>
          <ExperimentBadge status={e.status} />
        </div>
        <div className="ed-meta">
          <span className="mono" title="실험 폴더(프로젝트 기준)">
            {e.dir}/
          </span>
          <span title={fullTime(e.createdAt)}>계획 {shortDate(e.createdAt, now, true)}</span>
          {e.startedAt === null ? null : <span title={fullTime(e.startedAt)}>시작 {shortDate(e.startedAt, now, true)}</span>}
          {took === '' ? <span>예상 {e.plan.estimatedMinutes}분</span> : <span>{e.status === 'RUNNING' ? `${took}째 (예상 ${e.plan.estimatedMinutes}분)` : `걸린 시간 ${took}`}</span>}
        </div>
      </section>

      {replans.length > 0 ? (
        <div className="callout info" role="status">
          <span className="spin" aria-hidden="true" />
          <span>피드백으로 계획을 다시 세우는 중입니다. 끝나면 아래 계획이 바뀝니다.</span>
        </div>
      ) : null}

      {e.status === 'PLANNED' && d.runBlocked !== null ? (
        <div className="callout warn blocked" role="alert">
          <span className="ic">
            <Warn size={18} />
          </span>
          <span>
            <b>이 PC 에서는 실험을 실행할 수 없어 승인이 막혀 있습니다.</b>
            <br />
            {d.runBlocked}
          </span>
        </div>
      ) : null}

      {job !== null && (job.status === 'FAILED' || job.status === 'ABORTED') && job.error !== null ? (
        <div className={`callout ${job.status === 'FAILED' ? 'err' : 'warn'}`} role="note">
          <span className="ic">
            <Warn />
          </span>
          <span>
            <b>{job.status === 'FAILED' ? '실행이 실패했습니다.' : '실행을 중단했습니다.'}</b> {job.error}
          </span>
        </div>
      ) : null}

      <div className="ed-grid">
        <div className="col">
          <section className="card" aria-labelledby="ed-plan-h">
            <h2 className="card-h" id="ed-plan-h">
              <span className="ic">
                <Doc size={14} />
              </span>
              계획
            </h2>
            <div className="plan">
              <div className="plan-hyp">
                <span className="plan-l">가설</span>
                <p>{e.hypothesis}</p>
              </div>
              <div className="plan-sec">
                <span className="plan-l">단계</span>
                <ol>
                  {e.plan.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
              <div className="plan-sec">
                <span className="plan-l">돌릴 명령</span>
                {e.plan.commands.length === 0 ? (
                  <span className="muted">–</span>
                ) : (
                  <pre className="term plan-cmds">{e.plan.commands.join('\n')}</pre>
                )}
              </div>
              <div className="plan-row">
                <div className="plan-sec">
                  <span className="plan-l">볼 지표</span>
                  <div className="chips">
                    {e.plan.metrics.map((m) => (
                      <span key={m} className="chip sm">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="plan-sec">
                  <span className="plan-l">예상 시간</span>
                  <b>{e.plan.estimatedMinutes}분</b>
                </div>
              </div>
            </div>
          </section>

          {e.status === 'PLANNED' ? (
            <section className="card ed-approve" aria-labelledby="ed-ap-h">
              <h2 className="card-h" id="ed-ap-h">
                <span className="ic">
                  <Check size={14} />
                </span>
                승인하거나 고치기
              </h2>
              <div className="row wraps">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void approve()}
                  disabled={busy !== null || d.runBlocked !== null || replans.length > 0}
                  title={d.runBlocked ?? '승인하면 샌드박스에서 실행합니다(쓰기는 프로젝트 폴더 안, 네트워크는 허용 도메인만)'}
                >
                  {busy === 'approve' ? <span className="spin" aria-hidden="true" /> : <Play size={13} />} 승인하고 실행
                </button>
                <span className="sp" />
                <button type="button" className="btn danger sm" onClick={() => void discard()} disabled={busy !== null}>
                  <Trash /> 계획 버리기
                </button>
              </div>
              <div className="hint">실행은 샌드박스에서 돕니다: 파일 쓰기는 프로젝트 폴더 안, 네트워크는 프로젝트 설정의 허용 도메인만.</div>
              <form className="fb" onSubmit={(ev) => void sendFeedback(ev)}>
                <label className="lb" htmlFor={`fb-${e.id}`}>
                  피드백(계획 다시 세우기)
                </label>
                <textarea
                  id={`fb-${e.id}`}
                  className="in"
                  rows={3}
                  value={feedback}
                  onChange={(ev) => setFeedback(ev.target.value)}
                  placeholder="예: 데이터는 10%만 써서 5분 안에 끝나게, 지표에 F1 도 넣어 줘"
                />
                <div className="row">
                  <span className="sp" />
                  <button type="submit" className="btn sm" disabled={busy !== null || feedback.trim() === '' || replans.length > 0}>
                    {busy === 'feedback' ? <span className="spin" aria-hidden="true" /> : null} 피드백 보내기
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {e.status === 'APPROVED' || e.status === 'RUNNING' ? (
            <section className="card ed-run" aria-labelledby="ed-run-h">
              <h2 className="card-h" id="ed-run-h">
                <span className="ic">
                  <Flask size={14} />
                </span>
                {e.status === 'RUNNING' ? '실행 중' : '실행 줄에서 기다리는 중'}
                <span className="sp" />
                <button type="button" className="btn sm danger" onClick={() => void abort()} disabled={busy !== null || e.runJobId === null}>
                  <Stop size={11} /> 중단
                </button>
              </h2>
              {e.runJobId === null ? <div className="hint">실행 작업을 준비하고 있습니다.</div> : <ActivityLog jobId={e.runJobId} maxHeight={320} />}
            </section>
          ) : null}

          <section className="card" aria-labelledby="ed-cmd-h">
            <h2 className="card-h" id="ed-cmd-h">
              <span className="ic">
                <Terminal size={14} />
              </span>
              실행한 명령
              <span className="n">{d.commands.length}</span>
            </h2>
            <Commands commands={d.commands} status={e.status} runJob={job === null ? null : job.status} now={now} />
          </section>
        </div>

        <div className="col">
          <section className="card" aria-labelledby="ed-con-h">
            <h2 className="card-h" id="ed-con-h">
              <span className="ic">
                <Check size={14} />
              </span>
              결론
            </h2>
            {e.conclusion === null || e.conclusion.trim() === '' ? (
              <div className="hint">{e.status === 'DONE' || e.status === 'FAILED' ? '결론이 남지 않았습니다.' : '실행이 끝나면 Claude 가 결론을 남깁니다.'}</div>
            ) : (
              <div className={`md conclusion ${e.status === 'FAILED' ? 'bad' : ''}`} dangerouslySetInnerHTML={{ __html: mdLite(e.conclusion) }} />
            )}
          </section>

          <section className="card" aria-labelledby="ed-met-h">
            <h2 className="card-h" id="ed-met-h">
              <span className="ic">
                <Table size={14} />
              </span>
              지표
              <span className="n">{e.metrics.length}</span>
              <span className="sp" />
              {e.metrics.length > 0 ? (
                <button type="button" className="btn xs ghost" onClick={() => navigate('/experiments')}>
                  다른 실험과 비교
                </button>
              ) : null}
            </h2>
            {e.metrics.length === 0 ? (
              <div className="hint">{e.status === 'PLANNED' ? `실행하면 잴 지표: ${e.plan.metrics.join(', ') || '–'}` : '기록된 지표가 없습니다.'}</div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>지표</th>
                    <th className="num">값</th>
                    <th>단위</th>
                  </tr>
                </thead>
                <tbody>
                  {e.metrics.map((m) => (
                    <tr key={m.name}>
                      <td>{m.name}</td>
                      <td className="num">
                        <b>{metricValue(m.value)}</b>
                      </td>
                      <td className="muted">{m.unit ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <Files projectId={projectId} files={d.files} artifacts={e.artifacts} />
        </div>
      </div>
    </div>
  );
}
