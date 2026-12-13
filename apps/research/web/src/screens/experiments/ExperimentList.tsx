import type { ExperimentView } from '@api/views.ts';
import { type FormEvent, useState } from 'react';

import { MetricPanel } from '../../charts/MetricPanel.tsx';
import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { ago, fullTime, metricValue, pad3, span, stripKind } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { useNow } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { app, useActiveOf, useApp } from '../../lib/store.ts';
import { clampStyle, Empty, ExperimentBadge, Skeleton } from '../../ui/bits.tsx';
import { Chart, Flask, Plus, Stop, Warn } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 실험 목록: 카드(번호 3자리·제목·상태·가설·주요 지표·걸린 시간) + 지표 비교 차트 + 「새 실험」.
 * 계획 중인 작업(EXP_PLAN)은 맨 앞에 「계획 중」 카드로 보인다.
 */
export function ExperimentList({ projectId, list }: { readonly projectId: number; readonly list: Resource<ExperimentView[]> }) {
  const [newOpen, setNewOpen] = useState(false);
  const planning = useActiveOf(projectId, ['EXP_PLAN']);
  const blocked = useApp((s) => s.system?.expRunBlocked ?? null);
  const chartFlash = useFlash(['experiment']);
  const exps = list.data ?? [];

  const abort = async (id: number) => {
    try {
      await api.jobs.abort(id);
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  return (
    <div className="wrap exps">
      <div className="screen-h">
        <h1>실험</h1>
        <span className="hint">Claude 가 계획을 세우고, 내가 승인하면 샌드박스에서 실행해 명령·파일·지표·결론을 남깁니다.</span>
        <span className="sp" />
        <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
          <Plus size={14} /> 새 실험
        </button>
      </div>

      {blocked === null ? null : (
        <div className="callout warn" role="note">
          <span className="ic">
            <Warn />
          </span>
          <span>
            <b>이 PC 에서는 실험을 실행할 수 없습니다.</b> {blocked} 계획 세우기와 피드백은 됩니다.
          </span>
        </div>
      )}

      {list.data === null ? (
        <div className="card">{list.error === null ? <Skeleton lines={4} /> : <div className="callout err">실험 목록을 읽지 못했습니다: {list.error}</div>}</div>
      ) : exps.length === 0 && planning.length === 0 ? (
        <div className="card">
          <Empty icon={<Flask size={22} />} title="아직 실험이 없습니다">
            <p>
              「새 실험」에 확인하고 싶은 아이디어를 적으면 Claude 가 가설·단계·돌릴 명령·볼 지표를 담은 계획을 세웁니다. 계획을 보고 승인하면 실행하고,
              결과(지표, 그림, 결론)를 이 화면에 기록합니다. 실험마다 연구 폴더의 <code>experiments/001-이름/</code> 에 파일이 남습니다.
            </p>
            <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
              <Plus size={14} /> 새 실험
            </button>
          </Empty>
        </div>
      ) : (
        <>
          <section className={`card${chartFlash ? ' flash' : ''}`} aria-labelledby="exp-chart-h">
            <h2 className="card-h" id="exp-chart-h">
              <span className="ic">
                <Chart size={14} />
              </span>
              지표 비교
            </h2>
            <MetricPanel projectId={projectId} experiments={exps} onPick={(id) => navigate(`/experiments?id=${id}`)} />
          </section>
          <div className="exp-grid">
            {planning.map((j) => (
              <div key={`job-${j.id}`} className="exp-card planning" role="status">
                <div className="ec-top">
                  <span className="ec-no mono">#···</span>
                  <span className="badge run">
                    <span className="spin" aria-hidden="true" /> {j.status === 'RUNNING' ? '계획 세우는 중' : '계획 줄 서는 중'}
                  </span>
                  <span className="sp" />
                  <button type="button" className="btn xs danger" onClick={() => void abort(j.id)} aria-label="계획 작업 중단">
                    <Stop size={10} /> 중단
                  </button>
                </div>
                <div className="ec-title">{stripKind(j.title, '실험 계획')}</div>
                <div className="hint">Claude 가 계획을 세우면 이 자리에 실험 카드가 생깁니다.</div>
              </div>
            ))}
            {exps.map((e) => (
              <ExpCard key={e.id} e={e} />
            ))}
          </div>
        </>
      )}
      <NewExperiment projectId={projectId} open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}

function ExpCard({ e }: { readonly e: ExperimentView }) {
  const flashOn = useFlash([`experiment:${e.id}`]);
  const now = useNow(1000, e.status === 'RUNNING');
  const main = e.metrics[0];
  const took = e.startedAt === null ? '' : span(e.startedAt, e.finishedAt, now);
  const href = `/experiments?id=${e.id}`;
  return (
    <a
      className={`exp-card st-${e.status.toLowerCase()}${flashOn ? ' flash' : ''}`}
      href={href}
      onClick={(ev) => {
        if (ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) {
          ev.preventDefault();
          navigate(href);
        }
      }}
    >
      <div className="ec-top">
        <span className="ec-no mono">#{pad3(e.no)}</span>
        <ExperimentBadge status={e.status} />
        <span className="sp" />
        <span className="ec-time" title={fullTime(e.createdAt)}>
          {ago(e.createdAt)}
        </span>
      </div>
      <div className="ec-title">{e.title}</div>
      <div className="ec-hyp clamp" style={clampStyle(2)}>
        <span className="muted">가설 </span>
        {e.hypothesis}
      </div>
      <div className="ec-foot">
        {main === undefined ? (
          <span className="muted">{e.status === 'PLANNED' ? `볼 지표: ${e.plan.metrics.join(', ') || '–'}` : '지표 없음'}</span>
        ) : (
          <span className="ec-metric">
            <span className="muted">{main.name}</span> <b>{metricValue(main.value)}</b>
            {main.unit === null ? null : <span className="muted"> {main.unit}</span>}
            {e.metrics.length > 1 ? <span className="muted"> 외 {e.metrics.length - 1}개</span> : null}
          </span>
        )}
        <span className="sp" />
        {took === '' ? <span className="muted">예상 {e.plan.estimatedMinutes}분</span> : <span>{e.status === 'RUNNING' ? `${took}째` : took}</span>}
      </div>
    </a>
  );
}

function NewExperiment({ projectId, open, onClose }: { readonly projectId: number; readonly open: boolean; readonly onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="새 실험">
      <NewExperimentForm projectId={projectId} onClose={onClose} />
    </Modal>
  );
}

function NewExperimentForm({ projectId, onClose }: { readonly projectId: number; readonly onClose: () => void }) {
  const [idea, setIdea] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (idea.trim() === '') {
      setErr('실험 아이디어를 적어 주세요.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await api.experiments.create(projectId, idea.trim());
      void app.loadActive();
      onClose();
      toast('실험 계획을 접수했습니다. Claude 가 계획을 세우면 목록에 카드가 생깁니다. 계획을 보고 승인하세요.', 'ok');
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label className="lb" htmlFor="exp-idea">
        확인하고 싶은 아이디어
      </label>
      <textarea
        id="exp-idea"
        className="in"
        rows={5}
        value={idea}
        onChange={(e) => setIdea(e.target.value)}
        placeholder="예: 학습률을 1e-3 에서 3e-4 로 낮추면 검증 정확도가 오르는지, 작은 데이터 일부로 빠르게 확인"
        data-autofocus
      />
      <div className="hint">
        Claude 가 작고 빨리 끝나는 실험 하나로 계획을 세웁니다(아직 실행하지 않습니다). 계획을 보고 승인하거나 피드백으로 고치게 할 수 있습니다.
      </div>
      {err === '' ? null : (
        <div className="form-err" role="alert">
          {err}
        </div>
      )}
      <div className="dlg-actions">
        <button type="button" className="btn" onClick={onClose}>
          취소
        </button>
        <button type="submit" className="btn primary" disabled={busy || idea.trim() === ''}>
          {busy ? <span className="spin" aria-hidden="true" /> : <Flask size={14} />} 계획 세우기
        </button>
      </div>
    </form>
  );
}
