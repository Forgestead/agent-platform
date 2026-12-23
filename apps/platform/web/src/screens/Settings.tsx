import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { InstallJob, PlatformUpdate, UpdatesView } from '@api/updates.ts';

import { api } from '../lib/api.ts';
import { ago, PLAIN_ICON } from '../lib/overview.ts';
import { refresh } from '../lib/store.ts';
import { toggleTheme } from '../lib/theme.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Head, Icon, StateBadge } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

const PHASE: Readonly<Record<InstallJob['phase'], string>> = { downloading: '받는 중', checking: '확인하는 중', replacing: '바꾸는 중' };

export function Settings({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const updates = usePolled(api.updates.view, 1_500);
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
            <Platform key={p.id} p={p} update={updates.value?.platforms.find((u) => u.id === p.id)} reload={updates.reload} />
          ))}
        </ul>
      </section>
      {updates.value === null ? null : <Checked view={updates.value} reload={updates.reload} now={now} />}
    </>
  );
}

/** 새 판을 언제 확인했는지 */
function Checked({ view, reload, now }: { readonly view: UpdatesView; readonly reload: () => Promise<void>; readonly now: number }) {
  const { busy, error, run } = useAction(reload);
  if (!view.managed) {
    return <p className="foot">소스에서 띄운 틀입니다. 플랫폼도 소스에서 돌므로 새 판은 저장소에서 받습니다.</p>;
  }
  const when = view.checkedAt === null ? '아직 새 판을 확인하지 못했습니다.' : `${ago(new Date(view.checkedAt).toISOString(), now)} 확인함`;
  const { newer } = view.shell;
  return (
    <p className="foot">
      {newer === null ? null : (
        <a href={newer.url} target="_blank" rel="noreferrer">
          통합 틀 {newer.version} 받기
        </a>
      )}
      <span>{error ?? view.problem ?? when}</span>
      <button type="button" className="btn" disabled={busy} onClick={() => run(api.updates.check)}>
        새 판 확인
      </button>
    </p>
  );
}

interface PlatformProps {
  readonly p: PlatformOverview;
  readonly update: PlatformUpdate | undefined;
  readonly reload: () => Promise<void>;
}

function Platform({ p, update, reload }: PlatformProps) {
  const { busy, error, run } = useAction(() => Promise.all([refresh(), reload()]));
  const job = update?.job ?? null;
  const running = p.status?.jobs.filter((j) => j.state === 'running').length ?? 0;
  /** 꺼지면 도는 작업이 멈춘다. 있을 때만 묻는다 */
  const sure = (what: string): boolean =>
    running === 0 || window.confirm(`${p.label} 플랫폼에서 작업 ${running}개가 돌고 있습니다. ${what} 작업이 멈춥니다. 계속할까요?`);
  const remove = (): void => {
    if (window.confirm(`${p.label} 플랫폼을 지울까요? 기록과 설정은 남아서, 다시 설치하면 이어집니다.`) && sure('지우면')) {
      run(() => api.updates.remove(p.id));
    }
  };
  const on = p.state === 'running';
  const moving = busy || job !== null || p.state === 'starting' || p.state === 'stopping';
  const facts = [
    p.name,
    p.version ?? (update?.installed || null),
    p.port === null ? null : `포트 ${p.port}`,
    p.external ? '따로 띄운 것' : null,
  ];
  const why = error ?? update?.error ?? p.error ?? p.problem;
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
        {job === null ? <StateBadge state={p.state} /> : <Progress job={job} />}
        <Install p={p} update={update} busy={moving} onInstall={() => sure('업데이트하면') && run(() => api.updates.install(p.id))} />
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
              {update === undefined || update.installed === null ? null : (
                <button type="button" className="btn" disabled={moving} onClick={remove}>
                  지우기
                </button>
              )}
            </span>
          </>
        )}
      </div>
      {why === null ? null : <p className="err-text">{why}</p>}
      {p.output.length === 0 ? null : <pre className="out">{p.output.join('\n')}</pre>}
    </li>
  );
}

/** 설치하지 않았거나 새 판이 있을 때의 단추 */
function Install({
  p,
  update,
  busy,
  onInstall,
}: Pick<PlatformProps, 'p' | 'update'> & { readonly busy: boolean; readonly onInstall: () => void }) {
  if (update === undefined || update.latest === null || update.job !== null) {
    return null;
  }
  const { version, bytes } = update.latest;
  if (update.installed === null) {
    return p.state === 'missing' ? (
      <button type="button" className="btn primary" disabled={busy} title={`${p.name} ${version}`} onClick={onInstall}>
        설치 ({Math.round(bytes / 1024 / 1024)}MB)
      </button>
    ) : null;
  }
  return update.outdated ? (
    <button type="button" className="btn primary" disabled={busy} onClick={onInstall}>
      {version} 으로 업데이트
    </button>
  ) : null;
}

function Progress({ job }: { readonly job: InstallJob }) {
  return (
    <span className="prog">
      {PHASE[job.phase]}
      {job.phase === 'downloading' ? ` ${job.percent}%` : null}
      <progress max={100} {...(job.phase === 'downloading' ? { value: job.percent } : {})} aria-label={PHASE[job.phase]} />
    </span>
  );
}
