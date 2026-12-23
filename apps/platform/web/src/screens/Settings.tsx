import type { OverviewView, PlatformOverview } from '@api/overview.ts';

import { api } from '../lib/api.ts';
import { PLAIN_ICON } from '../lib/overview.ts';
import { toggleTheme } from '../lib/theme.ts';
import { Head, Icon, StateBadge } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

export function Settings({ view }: { readonly view: OverviewView }) {
  return (
    <>
      <Head title="설정" sub="플랫폼마다 따로 돌아서, 하나를 꺼도 나머지는 그대로입니다.">
        <button
          type="button"
          className="icon-btn"
          title="밝은 화면, 어두운 화면 바꾸기"
          aria-label="밝은 화면, 어두운 화면 바꾸기"
          onClick={toggleTheme}
        >
          <Icon d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </button>
      </Head>
      <section className="card list" aria-label="플랫폼">
        <ul className="rows">
          {view.platforms.map((p) => (
            <Platform key={p.id} p={p} />
          ))}
        </ul>
      </section>
    </>
  );
}

function Platform({ p }: { readonly p: PlatformOverview }) {
  const { busy, error, run } = useAction();
  const on = p.state === 'running';
  const moving = busy || p.state === 'starting' || p.state === 'stopping';
  const facts = [p.name, p.version, p.port === null ? null : `포트 ${p.port}`, p.external ? '따로 띄운 것' : null];
  return (
    <li className="plat">
      <div className="line">
        <span className="mark">
          <Icon d={p.icon ?? PLAIN_ICON} />
        </span>
        <span className="b">
          <span className="t">{p.label}</span>
          <span className="m">{facts.filter(Boolean).join(', ')}</span>
        </span>
        <StateBadge state={p.state} />
        {p.state === 'missing' ? null : (
          <>
            <label className="auto">
              <span className="sw">
                <input type="checkbox" checked={p.autostart} onChange={(e) => run(() => api.autostart(p.id, e.target.checked))} />
                <i />
              </span>
              함께 켜기
            </label>
            <span className="acts">
              {on ? (
                <>
                  <button type="button" className="btn" disabled={moving} onClick={() => run(() => api.power(p.id, 'restart'))}>
                    다시 켜기
                  </button>
                  <button type="button" className="btn" disabled={moving} onClick={() => run(() => api.power(p.id, 'stop'))}>
                    끄기
                  </button>
                </>
              ) : (
                <button type="button" className="btn primary" disabled={moving} onClick={() => run(() => api.power(p.id, 'start'))}>
                  켜기
                </button>
              )}
            </span>
          </>
        )}
      </div>
      {(error ?? p.error ?? p.problem) === null ? null : <p className="err-text">{error ?? p.error ?? p.problem}</p>}
      {p.output.length === 0 ? null : <pre className="out">{p.output.join('\n')}</pre>}
    </li>
  );
}
