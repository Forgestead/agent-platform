import type { PaperWatchView } from '@api/views.ts';
import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fullTime, shortDate } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { Clock } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { useKeywords } from './keywords.tsx';
import { lastText, scheduleText, WEEK } from './watch-text.ts';

/** 「새 논문 자동 검색」: 정한 요일과 시각에 새로 나온 논문만 찾아 아래 후보에 쌓는다. 접힌 줄에 상태를, 펼치면 설정을 보인다. */
export function PaperWatch({ projectId, suggested }: { readonly projectId: number; readonly suggested: readonly string[] }) {
  const res = useResource<PaperWatchView>(`watch:${projectId}`, (signal) => api.watch.get(projectId, signal), {
    projectId,
    kinds: ['paper-watch', 'candidate'],
    jobKinds: ['SEARCH'],
  });
  const [open, setOpen] = useState(false);
  const w = res.data;
  if (w === null) {
    return res.error === null ? null : <div className="callout err">자동 검색 설정을 불러오지 못했습니다: {res.error}</div>;
  }
  const last = lastText(w);
  return (
    <section className="card watch" aria-labelledby="watch-h">
      <h2 className="card-h" id="watch-h">
        <span className="ic">
          <Clock size={14} />
        </span>
        새 논문 자동 검색
        <span className={`chip sm${w.enabled ? ' accent' : ''}`}>{w.enabled ? scheduleText(w) : '비활성화'}</span>
        <span className="sp" />
        <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? '닫기' : '설정'}
        </button>
      </h2>
      <div className="hint">
        {w.enabled ? (
          <>
            {w.keywords.join(', ')}
            {w.nextRunAt === null ? null : ` · 다음 ${shortDate(w.nextRunAt, Date.now(), true)}`}
          </>
        ) : (
          '키워드와 요일을 정해 두면 Claude가 새로 나온 논문만 찾아 후보에 추가합니다.'
        )}
        {last === null ? null : (
          <span title={fullTime(w.lastRunAt)}>
            {' '}
            · 최근 {ago(w.lastRunAt)}: {last}
          </span>
        )}
      </div>
      {w.lastError === null ? null : <div className="callout err">최근 자동 검색에 실패했습니다: {w.lastError}</div>}
      {open ? (
        <WatchForm
          projectId={projectId}
          w={w}
          suggested={suggested}
          onSaved={(v) => {
            res.mutate(() => v);
            setOpen(false);
          }}
        />
      ) : null}
    </section>
  );
}

function WatchForm({
  projectId,
  w,
  suggested,
  onSaved,
}: {
  readonly projectId: number;
  readonly w: PaperWatchView;
  readonly suggested: readonly string[];
  readonly onSaved: (w: PaperWatchView) => void;
}) {
  const id = `watch-kw-${projectId}`;
  const kw = useKeywords(id, w.keywords.length === 0 ? suggested : w.keywords);
  // 저장된 빈 목록은 매일이다
  const [days, setDays] = useState<readonly string[]>(w.days.length === 0 ? WEEK.map(([k]) => k) : w.days);
  const [runAt, setRunAt] = useState(w.runAt);
  // 처음 설정하러 연 사람은 켜려는 것이다
  const [enabled, setEnabled] = useState(w.enabled || w.keywords.length === 0);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const keywords = kw.addDraft();
    if (days.length === 0) {
      toast('요일을 하나 이상 선택해 주세요.', 'warn');
      return;
    }
    setBusy(true);
    try {
      onSaved(await api.watch.save(projectId, { keywords, days, runAt, enabled }));
      toast(enabled ? '새 논문 자동 검색을 저장했습니다.' : '새 논문 자동 검색을 비활성화했습니다.', 'ok');
    } catch (e2) {
      toast(errorText(e2), 'err');
      setBusy(false);
    }
  };

  return (
    <form className="watch-form" onSubmit={(e) => void save(e)}>
      <label className="lb" htmlFor={id}>
        키워드 <span className="muted">(Enter나 쉼표로 여러 개)</span>
      </label>
      {kw.box()}
      <div className="watch-when">
        <div className="seg sm" role="group" aria-label="요일">
          {WEEK.map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={days.includes(k)}
              onClick={() => setDays(days.includes(k) ? days.filter((d) => d !== k) : [...days, k])}
            >
              {label}
            </button>
          ))}
        </div>
        <input className="in watch-time" type="time" required value={runAt} onChange={(e) => setRunAt(e.target.value)} aria-label="시각" />
        <label className="watch-on">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 활성화
        </label>
        <span className="sp" />
        <button type="submit" className="btn primary sm" disabled={busy}>
          저장
        </button>
      </div>
      <div className="hint">
        플랫폼이 실행 중일 때만 검색합니다. 정한 시각에 꺼져 있었으면 그날 안에 다시 실행했을 때 한 번 검색합니다. 새 논문을 찾았을 때만
        알립니다.
      </div>
    </form>
  );
}
