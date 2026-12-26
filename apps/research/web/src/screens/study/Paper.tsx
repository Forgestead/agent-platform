import { type PaperView, SENTENCE_KIND_LABELS, SENTENCE_STATE_LABELS, SENTENCE_STATES, type SentenceView } from '@api/paper.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, shortDate } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { useProject } from '../../lib/store.ts';
import { Empty, Skeleton } from '../../ui/bits.tsx';
import { ChevronRight } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { NextDo } from '../../ui/NextDo.tsx';
import { toast } from '../../ui/toast.tsx';
import {
  type Filter,
  filtered,
  omissionCount,
  OPEN_STATES,
  paperSections,
  paperStep,
  paperSummary,
  STATE_TONE,
  stateCounts,
} from './paper.ts';
import { ReviewCard } from './PaperReview.tsx';

type Change = (work: () => Promise<PaperView>, done?: string) => Promise<boolean>;

/** 원고: 문장마다 연결한 근거, 빠뜨린 내용, 모의 심사, 투고본. 근거가 없는 문장이 남으면 투고본으로 확정하지 못한다. */
export function Paper({ projectId }: { readonly projectId: number }) {
  const project = useProject();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Filter | null>(null);
  const res = useResource(`paper:${projectId}`, (signal) => api.paper.view(projectId, signal), {
    projectId,
    kinds: ['h-paper', 'h-task', 'reference'],
    delay: 400,
  });
  const v = res.data;
  if (v === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  if (v.sentences.length === 0) {
    return (
      <Empty title="아직 원고가 없습니다">
        <p>
          {v.places.length === 0
            ? '기준 문서의 governance/paths.json에서 paper에 원고 폴더를 지정하면 원고를 점검할 수 있습니다.'
            : `${v.places.join(', ')}에 Markdown이나 LaTeX 원고가 병합되면 문장마다 근거를 확인합니다.`}
        </p>
      </Empty>
    );
  }
  const change: Change = async (work, done) => {
    setBusy(true);
    try {
      const next = await work();
      res.mutate(() => next);
      if (done !== undefined) {
        toast(done, 'ok');
      }
      return true;
    } catch (e) {
      toast(errorText(e), 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  // 닫은 연구는 읽기만 한다
  const locked = busy || (project?.closed ?? null) !== null;
  return (
    <>
      <Head projectId={projectId} v={v} locked={locked} change={change} onPick={setPicked} />
      <Omissions projectId={projectId} v={v} locked={locked} change={change} />
      <Sentences projectId={projectId} v={v} locked={locked} change={change} picked={picked} onPick={setPicked} />
      <ReviewCard
        v={v.review}
        locked={locked}
        onStart={() => void change(() => api.paper.start(projectId, 'review'), '모의 심사를 요청했습니다.')}
      />
    </>
  );
}

const STEP_BUTTONS = {
  trace: '근거 확인',
  review: '모의 심사',
  freeze: '투고본 확정',
  sentences: '문장 보기',
  omissions: '내용 보기',
} as const;

interface PartProps {
  readonly projectId: number;
  readonly v: PaperView;
  readonly locked: boolean;
  readonly change: Change;
}

function Head({ projectId, v, locked, change, onPick }: PartProps & { readonly onPick: (f: Filter) => void }) {
  const [naming, setNaming] = useState(false);
  const running = v.trace?.state === 'RUNNING';
  const settled = v.counts.OK + v.counts.ACCEPTED;
  const step = paperStep(v);
  const start = (kind: 'trace' | 'review') =>
    void change(() => api.paper.start(projectId, kind), kind === 'trace' ? '근거 확인을 요청했습니다.' : '모의 심사를 요청했습니다.');
  const act = () => {
    if (step.act === 'trace' || step.act === 'review') {
      start(step.act);
    } else if (step.act === 'freeze') {
      setNaming(true);
    } else {
      if (step.show !== undefined) {
        onPick(step.show);
      }
      document.getElementById(step.act === 'omissions' ? 'pp-om-h' : 'pp-s-h')?.scrollIntoView({ behavior: 'smooth' });
    }
  };
  return (
    <section className="card" aria-labelledby="pp-h">
      <h1 className="card-h" id="pp-h">
        원고
        <span className="sp" />
        <button type="button" className="btn sm" disabled={locked || running} onClick={() => start('trace')}>
          {running ? <span className="spin" aria-hidden="true" /> : null}
          {running ? '근거 확인 중' : '근거 확인'}
        </button>
        <button type="button" className="btn sm" disabled={locked || v.blockers.length > 0} onClick={() => setNaming(true)}>
          투고본 확정
        </button>
      </h1>
      <p className="pp-sum">{paperSummary(v)}</p>
      <div className="pp-bar" aria-hidden="true">
        <span style={{ width: `${(settled / v.sentences.length) * 100}%` }} />
      </div>
      <NextDo text={step.text}>
        {step.act === null ? null : (
          <button
            type="button"
            className="btn sm primary"
            disabled={locked && step.act !== 'sentences' && step.act !== 'omissions'}
            onClick={act}
          >
            {STEP_BUTTONS[step.act]}
          </button>
        )}
      </NextDo>
      <p className="tm-note">
        {v.files.join(', ')}
        {v.trace === null
          ? '. 원고를 쓰지 않은 에이전트가 문장마다 근거를 찾아 비교합니다.'
          : running
            ? '. 원고를 쓰지 않은 에이전트가 확인하고 있습니다.'
            : `. 마지막 확인 ${ago(v.trace.endedAt ?? v.trace.at)}${v.trace.current ? '' : ', 그 뒤 원고가 바뀌었습니다'}`}
      </p>
      {v.leftOut.length === 0 ? null : (
        <p className="tm-note">
          참고문헌 뒤의 {v.leftOut.length}개 절은 작업 메모로 보고 점검하지 않습니다: {v.leftOut.join(', ')}. 원고 파일에는 남아 있으니
          투고하기 전에 다른 파일로 옮겨 주세요.
        </p>
      )}
      {v.trace?.state === 'FAILED' ? (
        <p className="form-err">근거 확인을 끝내지 못했습니다. 「근거 확인」으로 이어서 할 수 있습니다.</p>
      ) : null}
      {v.blockers.length < 2 ? null : (
        <details className="fold pp-left">
          <summary>투고본으로 확정하기 전에 할 일 {v.blockers.length}가지</summary>
          <ul className="fold-body sd-gaps">
            {v.blockers.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      {v.versions.length === 0 ? null : (
        <ul className="pp-vers" aria-label="투고본">
          {v.versions.map((x) => (
            <li key={x.id}>
              <b>
                투고본 {x.no}: {x.label}
              </b>
              <span className="hint">
                {shortDate(x.at, undefined, true)}, 커밋 {x.sha.slice(0, 7)}
                {x.current ? ', 지금 원고와 같음' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {naming ? (
        <TextModal
          title="투고본 확정"
          label="투고본 이름"
          hint="지금 원고를 이 이름으로 남깁니다. 원고가 바뀌어도 이 버전의 내용은 그대로 남습니다. 제출은 직접 하셔야 합니다."
          ok="확정"
          onClose={() => setNaming(false)}
          onOk={(label) => change(() => api.paper.freeze(projectId, label, v.digest), '투고본으로 확정했습니다.')}
        />
      ) : null}
    </section>
  );
}

function Omissions({ projectId, v, locked, change }: PartProps) {
  const [asking, setAsking] = useState<string | null>(null);
  const found = v.trace?.result?.omissions ?? [];
  if (v.missing.length + found.length === 0) {
    return null;
  }
  return (
    <section className="card" aria-labelledby="pp-om-h">
      <h2 className="card-h" id="pp-om-h">
        빠뜨린 내용 {omissionCount(v)}개
      </h2>
      <p className="tm-note">주장에 불리한 결과와 실패한 시도 가운데 원고에 없는 것입니다.</p>
      <ul className="pp-list">
        {v.missing.map((m) => (
          <li key={m.id}>
            <span className={`badge ${m.accepted === null ? 'err' : 'gray'}`}>{m.accepted === null ? '반대 근거' : '직접 확인'}</span>
            <div>
              <b>{m.id}</b> {m.title}
              {m.accepted === null ? (
                <div className="row">
                  <button type="button" className="btn xs" disabled={locked} onClick={() => setAsking(m.id)}>
                    다루지 않는 이유 적기
                  </button>
                </div>
              ) : (
                <Accepted
                  reason={m.accepted}
                  locked={locked}
                  onUndo={() => void change(() => api.paper.accept(projectId, `evidence:${m.id}`, null))}
                />
              )}
            </div>
          </li>
        ))}
        {found.map((o) => (
          <li key={o.what}>
            <span className="badge wait">점검</span>
            <div>
              {o.what}
              <details className="fold">
                <summary>이유와 추가할 위치</summary>
                <div className="fold-body">
                  <p className="hint">{o.why}</p>
                  <div className="pp-note">추가할 위치: {o.where}</div>
                </div>
              </details>
            </div>
          </li>
        ))}
      </ul>
      {asking === null ? null : (
        <TextModal
          title={`근거 ${asking}, 원고에서 다루지 않는 이유`}
          label="이유"
          hint="이유는 기록에 남습니다. 근거의 내용이 바뀌면 다시 확인을 요청합니다."
          ok="저장"
          onClose={() => setAsking(null)}
          onOk={(reason) => change(() => api.paper.accept(projectId, `evidence:${asking}`, reason))}
        />
      )}
    </section>
  );
}

function Sentences({
  projectId,
  v,
  locked,
  change,
  picked,
  onPick,
}: PartProps & { readonly picked: Filter | null; readonly onPick: (f: Filter) => void }) {
  const open = filtered(v.sentences, 'OPEN').length;
  const [asking, setAsking] = useState<SentenceView | null>(null);
  const filter = picked ?? (open > 0 ? 'OPEN' : 'ALL');
  const chips: { readonly id: Filter; readonly label: string; readonly n: number }[] = [
    { id: 'OPEN', label: '남은 문장', n: open },
    { id: 'ALL', label: '전체', n: v.sentences.length },
    ...SENTENCE_STATES.map((s) => ({ id: s, label: SENTENCE_STATE_LABELS[s], n: v.counts[s] })),
  ];
  const shown = paperSections(filtered(v.sentences, filter));
  return (
    <section className="card" aria-labelledby="pp-s-h">
      <h2 className="card-h" id="pp-s-h">
        문장과 근거
      </h2>
      <div className="chips" role="group" aria-label="상태로 필터">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`chip${filter === c.id ? ' accent' : ''}`}
            aria-pressed={filter === c.id}
            disabled={c.n === 0 && filter !== c.id}
            onClick={() => onPick(c.id)}
          >
            {c.label} {c.n}
          </button>
        ))}
      </div>
      {shown.length === 0 ? <Empty small title="해당하는 문장이 없습니다" /> : null}
      {shown.map((g) => (
        <details key={g.key} className="pp-sec" open={g === shown[0]}>
          <summary>
            <ChevronRight size={14} />
            <h3>
              {g.title === '' ? g.path : g.title}
              {v.files.length > 1 && g.title !== '' ? <span className="hint"> {g.path}</span> : null}
            </h3>
            {stateCounts(g.sentences).map(({ state, n }) => (
              <span key={state} className={`badge ${STATE_TONE[state]}`}>
                {SENTENCE_STATE_LABELS[state]} {n}
              </span>
            ))}
          </summary>
          <ul className="pp-list">
            {g.sentences.map((s) => (
              <li key={`${s.digest}:${s.line}`}>
                <span className={`badge ${STATE_TONE[s.state]}`}>{SENTENCE_STATE_LABELS[s.state]}</span>
                <details className="pp-one">
                  <summary>
                    <p>{s.text}</p>
                    <ChevronRight size={14} />
                  </summary>
                  <Basis s={s} />
                  {s.accepted === null ? null : (
                    <Accepted
                      reason={s.accepted}
                      locked={locked}
                      onUndo={() => void change(() => api.paper.accept(projectId, s.digest, null))}
                    />
                  )}
                  {OPEN_STATES.includes(s.state) && s.state !== 'UNCHECKED' ? (
                    <button type="button" className="btn xs" disabled={locked} onClick={() => setAsking(s)}>
                      직접 확인함
                    </button>
                  ) : null}
                </details>
              </li>
            ))}
          </ul>
        </details>
      ))}
      {asking === null ? null : (
        <TextModal
          title="직접 확인한 문장"
          quote={asking.text}
          label="이유"
          hint="무엇을 보고 맞다고 판단했는지 적어 주세요. 문장이나 연결한 근거가 바뀌면 다시 확인을 요청합니다."
          ok="저장"
          onClose={() => setAsking(null)}
          onOk={(reason) => change(() => api.paper.accept(projectId, asking.digest, reason))}
        />
      )}
    </section>
  );
}

/** 문장이 기댄 것과 점검의 의견. */
function Basis({ s }: { readonly s: SentenceView }) {
  return (
    <>
      <div className="hint">
        {s.line}행{s.kind === null ? '' : `, ${SENTENCE_KIND_LABELS[s.kind]}`}
        {s.evidence.length === 0 ? '' : `, 근거 ${s.evidence.join(', ')}`}
      </div>
      {s.note === '' ? null : <div className="pp-note">{s.note}</div>}
      {s.request === '' || s.state === 'OK' ? null : <div className="pp-note">수정 제안: {s.request}</div>}
      {s.sources.map((x) => (
        <blockquote key={`${x.referenceId}${x.quote}`} className="pp-quote">
          {x.quote}
          <cite>
            {x.title}
            {x.page === null ? '' : `, ${x.page}쪽`}
          </cite>
        </blockquote>
      ))}
    </>
  );
}

function Accepted({ reason, locked, onUndo }: { readonly reason: string; readonly locked: boolean; readonly onUndo: () => void }) {
  return (
    <div className="pp-note">
      직접 확인한 이유: {reason}{' '}
      <button type="button" className="btn xs ghost" disabled={locked} onClick={onUndo}>
        취소
      </button>
    </div>
  );
}

function TextModal(p: {
  readonly title: string;
  readonly quote?: string;
  readonly label: string;
  readonly hint: string;
  readonly ok: string;
  readonly onClose: () => void;
  readonly onOk: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await p.onOk(text.trim())) {
      p.onClose();
    } else {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={p.onClose}
      title={p.title}
      footer={
        <>
          <button type="button" className="btn" onClick={p.onClose}>
            취소
          </button>
          <button type="button" className="btn primary" disabled={busy || text.trim() === ''} onClick={() => void save()}>
            {p.ok}
          </button>
        </>
      }
    >
      {p.quote === undefined ? null : <blockquote className="pp-quote">{p.quote}</blockquote>}
      <label className="field">
        <span>{p.label}</span>
        <textarea className="in" rows={2} data-autofocus value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="tm-note">{p.hint}</p>
    </Modal>
  );
}
