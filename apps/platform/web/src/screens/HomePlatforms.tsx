import type { OverviewView, PlatformOverview } from '@api/overview.ts';

import { api } from '../lib/api.ts';
import { ago, weekOf } from '../lib/overview.ts';
import { PlatformIcon, StateBadge, tint } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

/** 설치된 플랫폼마다 카드 하나: 지금 상태와 바로 가기. 무엇을 바로 열지는 플랫폼의 소개서(`shortcuts`)가 정한다. */
export function PlatformCards({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  return (
    <section className="hubs" aria-label="플랫폼">
      {weekOf(view, now).platforms.map(({ platform, total }) => (
        <PlatformCard key={platform.id} p={platform} finished={total} now={now} />
      ))}
    </section>
  );
}

function PlatformCard({ p, finished, now }: { readonly p: PlatformOverview; readonly finished: number; readonly now: number }) {
  const { busy, error, run } = useAction();
  const last = p.notices[0];
  const facts = [
    { label: '확인할 일', value: p.status?.turns.length ?? null },
    { label: '실행 중', value: p.status?.jobs.length ?? null },
    { label: '7일간 끝난 작업', value: finished },
  ];
  return (
    <article className="card hub" style={tint(p)}>
      <a className="top" href={p.home}>
        <span className="mark">
          <PlatformIcon p={p} />
        </span>
        <span className="b">
          <span className="t">{p.label}</span>
          <span className="m">{last === undefined ? p.name : `최근 활동 ${ago(last.at, now)}`}</span>
        </span>
        <StateBadge state={p.state} />
      </a>
      <dl className="nums">
        {facts.map((f) => (
          <div key={f.label} className={f.value ? '' : 'zero'}>
            <dd>{f.value ?? '-'}</dd>
            <dt>{f.label}</dt>
          </div>
        ))}
      </dl>
      <div className="quick">
        {p.state === 'stopped' || p.state === 'failed' ? (
          <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => api.enable(p.id, true))}>
            {p.state === 'failed' ? '다시 시도' : '활성화'}
          </button>
        ) : p.shortcuts.length > 0 ? (
          p.shortcuts.map((s) => (
            <a key={s.label} className="btn sm" href={s.href}>
              {s.label}
            </a>
          ))
        ) : (
          <a className="btn sm" href={p.home}>
            열기
          </a>
        )}
      </div>
      {error === null ? null : <p className="err-text">{error}</p>}
    </article>
  );
}
