import type { ActionResult } from '@api/common.ts';
import type { CandidateView, ProjectWatch, WatchOverview } from '@api/watch.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fmt } from '../../lib/format.ts';
import { Arrow, Pulse } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { mdCached } from '../research/md.ts';
import { shortEntry } from './view.ts';
import { CANDIDATE_BADGE, checkedLine, type Chip, chips, unreadableText } from './watch-view.ts';

/** 배포와 점검: 고르기를 기다리는 이슈 후보와, 저장소마다의 릴리스, 배포, CI 상태. */
export function WatchCard({ watch, reload }: { readonly watch: WatchOverview | null; readonly reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  // 이슈 에이전트를 쓰지 않으면 볼 저장소가 없다
  if (watch === null || !watch.enabled) {
    return null;
  }
  const run = async (call: () => Promise<ActionResult>) => {
    setBusy(true);
    try {
      const r = await call();
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch (e) {
      toast(`요청 실패: ${errorText(e)}`, 'err');
    } finally {
      await reload();
      setBusy(false);
    }
  };
  const unreadable = unreadableText(watch.projects);
  return (
    <section className="card" id="homeWatchCard">
      <h2>
        <span className="ic">
          <Pulse />
        </span>
        배포와 점검
        <span className="sp" />
        {watch.projects.length > 0 ? (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void run(api.watch.check)}>
            {busy ? '확인 중' : '지금 확인'}
          </button>
        ) : null}
      </h2>
      {watch.candidates.length > 0 ? (
        <div className="cands">
          <div className="hint">이슈 후보 {watch.candidates.length}건. 고른 것만 GitHub에 등록하고 진행합니다.</div>
          {watch.candidates.map((c) => (
            <CandidateItem key={c.id} c={c} busy={busy} run={run} />
          ))}
        </div>
      ) : null}
      {watch.projects.length === 0 ? (
        <div className="md-empty">
          대상 프로젝트가 없습니다. <a href={appUrl('/settings#s=projects')}>대상 프로젝트 선택</a>
        </div>
      ) : (
        watch.projects.map((p) => <ProjectRow key={p.project} p={p} />)
      )}
      {unreadable !== '' ? (
        <div className="hint unread">
          {unreadable}{' '}
          <a href={appUrl('/settings#s=github')}>
            GitHub 연결 열기 <Arrow />
          </a>
        </div>
      ) : null}
    </section>
  );
}

function CandidateItem({
  c,
  busy,
  run,
}: {
  readonly c: CandidateView;
  readonly busy: boolean;
  readonly run: (call: () => Promise<ActionResult>) => Promise<void>;
}) {
  const [cls, label] = CANDIDATE_BADGE[c.kind];
  return (
    <details className="cand">
      <summary>
        <span className={`badge ${cls}`}>{label}</span>
        <span className="rp" title={c.project}>
          {shortEntry(c.project)}
        </span>
        <span className="rq" title={c.title}>
          {c.title}
        </span>
        <span className="rw">{ago(c.at)}</span>
      </summary>
      {c.from !== null ? <p className="hint from">보낸 곳: {c.from}</p> : null}
      <div className="md" dangerouslySetInnerHTML={{ __html: mdCached(c.body) }} />
      <div className="acts">
        <button type="button" className="btn sm primary" disabled={busy} onClick={() => void run(() => api.watch.pick(c.id))}>
          이슈로 등록하고 시작
        </button>
        <button type="button" className="btn sm" disabled={busy} onClick={() => void run(() => api.watch.dismiss(c.id))}>
          닫기
        </button>
        {c.url !== null ? (
          <a href={c.url} target="_blank" rel="noopener">
            자세히 보기
          </a>
        ) : null}
      </div>
    </details>
  );
}

function ProjectRow({ p }: { readonly p: ProjectWatch }) {
  return (
    <div className="watch">
      <span className="rp" title={p.project}>
        {shortEntry(p.project)}
      </span>
      <span className="chips">
        {chips(p).map((c) => (
          <ChipView key={c.key} c={c} />
        ))}
      </span>
      <span className={`rw ${p.error !== null ? 'bad' : ''}`} title={p.error ?? (p.checkedAt === null ? '' : fmt(p.checkedAt))}>
        {checkedLine(p)}
      </span>
    </div>
  );
}

function ChipView({ c }: { readonly c: Chip }) {
  return c.url === null ? (
    <span className={`badge ${c.cls}`} title={c.title}>
      {c.text}
    </span>
  ) : (
    <a className={`badge ${c.cls}`} title={c.title} href={c.url} target="_blank" rel="noopener">
      {c.text}
    </a>
  );
}
