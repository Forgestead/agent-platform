import type { ExperimentDetailView } from '@api/views.ts';
import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { claimsText } from '../../lib/claim-names.ts';
import { useFlash } from '../../lib/flash.ts';
import { fullTime, metricValue, pad3, shortDate, span } from '../../lib/format.ts';
import { useNow, useResource } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { ActivityLog } from '../../ui/ActivityLog.tsx';
import { AppLink, ExperimentBadge, Skeleton } from '../../ui/bits.tsx';
import { Back, Check, Flask, Play, Plus, Stop, Table, Terminal, Trash, Warn } from '../../ui/icons.tsx';
import { MemoBox } from '../../ui/MemoBox.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { useClaimNames } from '../overview/use-claims.ts';
import { CheckCard } from './CheckCard.tsx';
import { Commands } from './Commands.tsx';
import { Files } from './Files.tsx';
import { canContinue, continueIdea, newExperimentHref } from './next-idea.ts';
import { PlanCard } from './PlanCard.tsx';
import { ReproCard } from './ReproCard.tsx';
import { ResultCard } from './ResultCard.tsx';

/**
 * 실험 상세. 지금 볼 것을 앞에 둔다: 계획이면 계획과 승인(Windows 면 승인 비활성과 이유), 실행 중이면 진행과 명령,
 * 끝났으면 가설과 결론, 지표, 독립 검증. 끝난 실험의 계획과 명령은 접어 둔다.
 * 끝난 실험(완료, 실패, 중단)은 「이어서 새 실험」으로 결론을 새 실험 창에 미리 채워 다음 실험으로 잇는다.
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
              실험을 불러오지 못했습니다: {det.error}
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
    <div className="screen-h exp-back">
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
      toast(`실험 ${pad3(e.no)}을 승인했습니다. 실행 큐에 올렸습니다.`, 'ok');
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
      toast('피드백을 보냈습니다. Claude가 같은 대화에서 계획을 다시 세웁니다.', 'ok');
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    const yes = await confirmAsk({
      title: '계획 버리기',
      body: (
        <p>
          실험 {pad3(e.no)} 「{e.title}」의 계획을 버립니다. 실행하지 않고 「중단」 상태로 남습니다.
        </p>
      ),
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
    const yes = await confirmAsk({
      title: '실험 중단',
      body: <p>실행 중인 실험을 멈춥니다. 그때까지 만든 파일은 폴더에 남습니다.</p>,
      ok: '중단',
      danger: true,
    });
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

  const names = useClaimNames(projectId);
  const job = d.runJob;
  const took = e.startedAt === null ? '' : span(e.startedAt, e.finishedAt, now);
  const finished = canContinue(e.status);
  const approval = (
    <section className="card ed-approve" aria-labelledby="ed-ap-h">
      <h2 className="card-h" id="ed-ap-h">
        <span className="ic">
          <Check size={14} />
        </span>
        승인하거나 수정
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
      <div className="hint">명령은 샌드박스에서 실행됩니다: 파일 쓰기는 프로젝트 폴더 안, 네트워크는 프로젝트 설정의 허용 도메인만.</div>
      <form className="fb" onSubmit={(ev) => void sendFeedback(ev)}>
        <label className="lb" htmlFor={`fb-${e.id}`}>
          계획에 바꿀 점
        </label>
        <textarea
          id={`fb-${e.id}`}
          className="in"
          rows={3}
          value={feedback}
          onChange={(ev) => setFeedback(ev.target.value)}
          placeholder="예: 데이터는 10%만 써서 5분 안에 끝나게, 지표에 F1도 넣어 줘"
        />
        <div className="row">
          <span className="sp" />
          <button type="submit" className="btn sm" disabled={busy !== null || feedback.trim() === '' || replans.length > 0}>
            {busy === 'feedback' ? <span className="spin" aria-hidden="true" /> : null} 피드백 보내기
          </button>
        </div>
      </form>
    </section>
  );
  const running = (
    <section className="card ed-run" aria-labelledby="ed-run-h">
      <h2 className="card-h" id="ed-run-h">
        <span className="ic">
          <Flask size={14} />
        </span>
        {e.status === 'RUNNING' ? '실행 중' : '실행 큐에서 기다리는 중'}
        <span className="sp" />
        <button type="button" className="btn sm danger" onClick={() => void abort()} disabled={busy !== null || e.runJobId === null}>
          <Stop size={11} /> 중단
        </button>
      </h2>
      {e.runJobId === null ? (
        <div className="hint">실행 작업을 준비하고 있습니다.</div>
      ) : (
        <ActivityLog jobId={e.runJobId} maxHeight={320} />
      )}
    </section>
  );
  const metrics = (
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
        <div className="hint">{'기록된 지표가 없습니다.'}</div>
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
  );
  const commands = <Commands commands={d.commands} status={e.status} runJob={job === null ? null : job.status} now={now} />;
  const memo = (
    <section className="card" aria-label="내 메모">
      <MemoBox id={`exp-memo-${e.id}`} memo={e.memo} onSave={(text) => api.experiments.memo(e.id, text)} />
    </section>
  );
  return (
    <div className="wrap expd">
      <BackLink />
      <section className={`card ed-head${flashOn ? ' flash' : ''}`} aria-labelledby="ed-title">
        <div className="ed-top">
          <span className="ec-no mono">#{pad3(e.no)}</span>
          <h1 id="ed-title">{e.title}</h1>
          <ExperimentBadge status={e.status} />
          {canContinue(e.status) ? (
            <AppLink
              href={newExperimentHref(continueIdea(e))}
              className="btn sm ed-next"
              title="이 실험의 결론을 새 실험 창에 미리 채웁니다. 다음에 확인할 것을 덧붙여 계획을 세우세요"
            >
              <Plus size={13} /> 이어서 새 실험
            </AppLink>
          ) : null}
        </div>
        <div className="ed-meta">
          <span className="mono" title="실험 폴더(프로젝트 기준)">
            {e.dir}/
          </span>
          {e.purpose === null ? null : <span>{e.purpose === 'judge' ? `판정용 (기준 ${e.criteria.join(', ')})` : '탐색용'}</span>}
          {e.claims.length === 0 ? null : <span>연결한 주장 {claimsText(names, e.claims)}</span>}
          <span title={fullTime(e.createdAt)}>계획 {shortDate(e.createdAt, now, true)}</span>
          {e.startedAt === null ? null : <span title={fullTime(e.startedAt)}>시작 {shortDate(e.startedAt, now, true)}</span>}
          {took === '' ? (
            <span>예상 {e.plan.estimatedMinutes}분</span>
          ) : (
            <span>{e.status === 'RUNNING' ? `${took}째 (예상 ${e.plan.estimatedMinutes}분)` : `걸린 시간 ${took}`}</span>
          )}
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
            <b>이 PC에서는 실험을 실행할 수 없어 승인이 막혀 있습니다.</b>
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

      {e.status === 'PLANNED' ? (
        <div className="ed-grid">
          <div className="col">
            <PlanCard e={e} />
          </div>
          <div className="col">
            {approval}
            {memo}
          </div>
        </div>
      ) : finished ? (
        <>
          <div className="ed-grid">
            <div className="col">
              <ResultCard e={e} />
              {metrics}
              <CheckCard e={e} blocked={d.runBlocked} />
            </div>
            <div className="col">
              <Files projectId={projectId} files={d.files} artifacts={e.artifacts} />
              {memo}
              <ReproCard e={e} />
            </div>
          </div>
          <details className="fold ed-fold">
            <summary>실행한 계획</summary>
            <div className="fold-body">
              <PlanCard e={e} />
            </div>
          </details>
          <details className="fold ed-fold">
            <summary>실행한 명령 {d.commands.length}개</summary>
            <div className="fold-body card">{commands}</div>
          </details>
        </>
      ) : (
        <div className="ed-grid">
          <div className="col">
            {running}
            <section className="card" aria-labelledby="ed-cmd-h">
              <h2 className="card-h" id="ed-cmd-h">
                <span className="ic">
                  <Terminal size={14} />
                </span>
                실행한 명령
                <span className="n">{d.commands.length}</span>
              </h2>
              {commands}
            </section>
          </div>
          <div className="col">
            <PlanCard e={e} />
            {e.metrics.length === 0 ? null : metrics}
            <Files projectId={projectId} files={d.files} artifacts={e.artifacts} />
            {memo}
          </div>
        </div>
      )}
    </div>
  );
}
