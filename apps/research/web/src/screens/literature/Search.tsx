import type { CandidateState } from '@api/research.ts';
import type { CandidateView, ReferenceView } from '@api/views.ts';
import { type FormEvent, type KeyboardEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { stripKind } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { Empty, Skeleton } from '../../ui/bits.tsx';
import { Search as SearchIcon, Stop, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { CandidateCard } from './CandidateCard.tsx';

const STATES: readonly { readonly id: CandidateState; readonly label: string }[] = [
  { id: 'PENDING', label: '대기' },
  { id: 'ADDED', label: '추가함' },
  { id: 'DISMISSED', label: '무시함' },
];

/** 서재의 분석 키워드 중 많이 나온 것(검색 키워드 제안). */
export function suggestKeywords(refs: readonly ReferenceView[], picked: readonly string[], max = 8): string[] {
  const n = new Map<string, number>();
  for (const r of refs) {
    for (const k of r.analysis?.keywords ?? []) {
      const key = k.trim();
      if (key !== '' && !picked.some((p) => p.toLowerCase() === key.toLowerCase())) {
        n.set(key, (n.get(key) ?? 0) + 1);
      }
    }
  }
  return [...n.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([k]) => k);
}

/**
 * 「검색」: 키워드(여러 개, 칩) -> Claude 가 웹에서 문헌을 찾아 후보를 남긴다. 후보 카드(관련도순)에서 「추가」·「무시」.
 * 추가·무시한 후보도 전환해서 볼 수 있다.
 */
export function Search({
  projectId,
  cands,
  refs,
}: {
  readonly projectId: number;
  readonly cands: Resource<CandidateView[]>;
  readonly refs: readonly ReferenceView[];
}) {
  const [keywords, setKeywords] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<CandidateState>('PENDING');
  const jobs = useActiveOf(projectId, ['SEARCH']);

  const addDraft = (): readonly string[] => {
    const parts = draft
      .split(/[,\n]/)
      .map((k) => k.trim())
      .filter((k) => k !== '');
    if (parts.length === 0) {
      return keywords;
    }
    const next = [...keywords];
    for (const p of parts) {
      if (!next.some((k) => k.toLowerCase() === p.toLowerCase())) {
        next.push(p);
      }
    }
    setKeywords(next);
    setDraft('');
    return next;
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) {
      return;
    }
    if (e.key === ',' || (e.key === 'Enter' && draft.trim() !== '' && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault();
      addDraft();
    } else if (e.key === 'Backspace' && draft === '' && keywords.length > 0) {
      setKeywords(keywords.slice(0, -1));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const list = addDraft();
    if (list.length === 0) {
      toast('검색 키워드를 하나 이상 넣어 주세요.', 'warn');
      return;
    }
    setBusy(true);
    try {
      await api.submit.search(projectId, list);
      void app.loadActive();
      setKeywords([]);
      setState('PENDING');
      toast(`「${list.join(', ')}」 검색을 접수했습니다. Claude 가 찾은 후보가 생기는 대로 아래에 나타납니다.`, 'ok');
    } catch (e2) {
      toast(errorText(e2), 'err');
    } finally {
      setBusy(false);
    }
  };

  const abort = async (id: number) => {
    try {
      await api.jobs.abort(id);
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const all = cands.data ?? [];
  // 「추가하는 중」(PDF 를 받는 동안)은 대기 목록에 그대로 보인다
  const inTab = (c: CandidateView, s: CandidateState) => c.state === s || (s === 'PENDING' && c.state === 'ADDING');
  const count = (s: CandidateState) => all.filter((c) => inTab(c, s)).length;
  const shown = all.filter((c) => inTab(c, state)).sort((a, b) => b.relevance - a.relevance || b.createdAt - a.createdAt);
  const suggestions = suggestKeywords(refs, keywords);

  return (
    <div className="srch">
      <form className="card srch-form" onSubmit={(e) => void submit(e)} aria-label="문헌 검색">
        <label className="lb" htmlFor={`kw-${projectId}`}>
          검색 키워드 <span className="muted">(Enter 나 쉼표로 여러 개)</span>
        </label>
        <div className="kw-box" onClick={() => document.getElementById(`kw-${projectId}`)?.focus()}>
          {keywords.map((k) => (
            <span key={k} className="chip">
              <span>{k}</span>
              <button
                type="button"
                className="x"
                aria-label={`키워드 ${k} 빼기`}
                onClick={() => setKeywords(keywords.filter((x) => x !== k))}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <input
            id={`kw-${projectId}`}
            className="kw-in"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onBlur={() => addDraft()}
            placeholder={keywords.length === 0 ? '예: graph neural network, drug discovery' : '키워드 더하기'}
            autoComplete="off"
          />
          <button type="submit" className="btn primary sm" disabled={busy || (keywords.length === 0 && draft.trim() === '')}>
            {busy ? <span className="spin" aria-hidden="true" /> : <SearchIcon size={14} />} 검색
          </button>
        </div>
        {suggestions.length > 0 ? (
          <div className="kw-sug">
            <span className="hint">서재의 키워드:</span>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="chip sm"
                onClick={() => setKeywords([...keywords, s])}
                aria-label={`키워드 ${s} 더하기`}
              >
                + {s}
              </button>
            ))}
          </div>
        ) : null}
        <div className="hint">
          Claude 가 웹에서 논문을 찾아 RESEARCH.md 와 견주어 추천 이유와 관련도(1~5)를 붙인 후보로 남깁니다. 서재에 이미 있는 것은 빼고
          찾습니다.
        </div>
        {jobs.map((j) => (
          <div key={j.id} className="callout info srch-job" role="status">
            <span className="spin" aria-hidden="true" />
            <span>
              {j.status === 'RUNNING' ? '검색하는 중' : '줄 서서 기다리는 중'}: <b>{stripKind(j.title, '문헌 검색')}</b>
            </span>
            <button type="button" className="btn xs" onClick={() => void abort(j.id)}>
              <Stop size={10} /> 중단
            </button>
          </div>
        ))}
      </form>

      <section className="card" aria-labelledby="cand-h">
        <h2 className="card-h" id="cand-h">
          <span className="ic">
            <SearchIcon size={14} />
          </span>
          후보
          <span className="sp" />
          <div className="seg sm" role="group" aria-label="후보 상태로 보기">
            {STATES.map((s) => (
              <button key={s.id} type="button" aria-pressed={state === s.id} onClick={() => setState(s.id)}>
                {s.label} <span className="cnt">{count(s.id)}</span>
              </button>
            ))}
          </div>
        </h2>
        {cands.data === null ? (
          cands.error === null ? (
            <Skeleton lines={4} />
          ) : (
            <div className="callout err">후보를 읽지 못했습니다: {cands.error}</div>
          )
        ) : shown.length === 0 ? (
          <Empty
            small
            title={
              state === 'PENDING' ? '기다리는 후보가 없습니다' : state === 'ADDED' ? '추가한 후보가 없습니다' : '무시한 후보가 없습니다'
            }
          >
            <p>
              {state === 'PENDING'
                ? '위에 키워드를 넣고 검색하면 Claude 가 찾은 논문이 후보 카드로 나타납니다.'
                : '대기 중인 후보에서 「추가」나 「무시」를 누르면 여기로 옮겨집니다.'}
            </p>
          </Empty>
        ) : (
          <div className="cand-grid">
            {shown.map((c) => (
              <CandidateCard key={c.id} c={c} onChanged={cands.reload} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
