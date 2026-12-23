import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { InstallJob, PlatformUpdate, UpdatesView } from '@api/updates.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { ago, isOn, PLAIN_ICON } from '../lib/overview.ts';
import { refresh } from '../lib/store.ts';
import { toggleTheme } from '../lib/theme.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Head, Icon, StateBadge } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

const PHASE: Readonly<Record<InstallJob['phase'], string>> = { downloading: '받는 중', checking: '확인하는 중', replacing: '바꾸는 중' };

export function Platforms({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const updates = usePolled(api.updates.view, 1_500);
  const newer = updates.value?.shell.newer ?? null;
  return (
    <>
      <Head title="플랫폼" sub="쓸 플랫폼만 켜 두세요. 켜 두면 통합 틀을 켤 때도 함께 켜집니다.">
        {updates.value === null ? null : <Checked view={updates.value} reload={updates.reload} now={now} />}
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
      {newer === null ? null : (
        <div className="callout info">
          <span>통합 틀 {newer.version} 이 나왔습니다.</span>
          <a className="btn sm" href={newer.url} target="_blank" rel="noreferrer">
            <Icon d={DOWNLOAD_ICON} size={15} />
            받기
          </a>
        </div>
      )}
      <section className="card list" aria-label="플랫폼">
        <ul className="rows">
          {view.platforms.map((p) => (
            <Platform key={p.id} p={p} update={updates.value?.platforms.find((u) => u.id === p.id)} reload={updates.reload} />
          ))}
        </ul>
      </section>
      {updates.value?.managed === false ? (
        <p className="foot">소스에서 띄운 틀입니다. 플랫폼도 소스에서 돌므로 새 판은 저장소에서 받습니다.</p>
      ) : null}
    </>
  );
}

const DOWNLOAD_ICON = 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14';

/** 새 판을 언제 확인했는지와 다시 확인하는 단추 */
function Checked({ view, reload, now }: { readonly view: UpdatesView; readonly reload: () => Promise<void>; readonly now: number }) {
  const { busy, error, run } = useAction(reload);
  if (!view.managed) {
    return null;
  }
  const why = error ?? view.problem;
  return (
    <span className="checked">
      <span role="status">
        {busy ? (
          '확인하는 중'
        ) : why !== null ? (
          <span className="err-text">{why}</span>
        ) : view.checkedAt === null ? (
          '아직 확인하지 못했습니다'
        ) : (
          <>
            <span className="tick">
              <Icon d="M5 12.5l4.5 4.5L19 7.5" size={13} />
            </span>
            {ago(new Date(view.checkedAt).toISOString(), now)} 확인함
          </>
        )}
      </span>
      <button
        type="button"
        className={`icon-btn ${busy ? 'spin' : ''}`}
        title="업데이트 확인"
        aria-label="업데이트 확인"
        disabled={busy}
        onClick={() => run(api.updates.check)}
      >
        <Icon d="M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5" size={17} />
      </button>
    </span>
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
    if (window.confirm(`${p.label} 플랫폼을 제거할까요? 기록과 설정은 남아서, 다시 설치하면 이어집니다.`) && sure('제거하면')) {
      act(() => api.updates.remove(p.id));
    }
  };
  /** 누른 쪽으로 바로 움직이고, 끝나면 실제 상태를 따른다 */
  const [want, setWant] = useState<boolean | null>(null);
  const on = busy && want !== null ? want : isOn(p);
  const enable = (next: boolean): void => {
    if (next || sure('끄면')) {
      setWant(next);
      run(() => api.enable(p.id, next));
    }
  };
  const act = (work: () => Promise<unknown>): void => {
    setWant(null);
    run(work);
  };
  const moving = busy || job !== null || p.state === 'starting' || p.state === 'stopping';
  const facts = [
    p.name,
    p.version ?? (update?.installed || null),
    p.port === null ? null : `포트 ${p.port}`,
    p.external ? '따로 띄운 것' : null,
  ];
  const why = error ?? update?.error ?? p.error ?? p.problem;
  return (
    <li className={`plat ${on || job !== null ? '' : 'idle'}`}>
      <div className="line">
        <span className="mark">
          <Icon d={p.icon ?? PLAIN_ICON} />
        </span>
        <span className="b">
          <span className="t">{p.label}</span>
          <span className="m">{facts.filter(Boolean).join(', ')}</span>
        </span>
        {job !== null ? <Progress job={job} /> : p.state === 'running' || p.state === 'stopped' ? null : <StateBadge state={p.state} />}
        <Install p={p} update={update} busy={moving} onInstall={() => sure('업데이트하면') && act(() => api.updates.install(p.id))} />
        {p.state === 'failed' ? (
          <button type="button" className="btn sm" disabled={moving} onClick={() => enable(true)}>
            다시 시도
          </button>
        ) : null}
        {p.state === 'missing' ? null : (
          <>
            {update === undefined || update.installed === null ? null : (
              <button type="button" className="btn sm quiet" disabled={moving} onClick={remove}>
                제거
              </button>
            )}
            <label
              className="sw"
              title={on ? '끄면 멈추고, 다시 켤 때까지 켜지지 않습니다' : '켜면 바로 켜지고, 통합 틀을 켤 때도 켜집니다'}
            >
              <input
                type="checkbox"
                role="switch"
                aria-label={`${p.label} 활성화`}
                checked={on}
                disabled={moving}
                onChange={(e) => enable(e.target.checked)}
              />
              <i />
            </label>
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
      <button type="button" className="btn sm primary" disabled={busy} title={`${p.name} ${version}`} onClick={onInstall}>
        <Icon d={DOWNLOAD_ICON} size={15} />
        설치 ({Math.round(bytes / 1024 / 1024)}MB)
      </button>
    ) : null;
  }
  return update.outdated ? (
    <button type="button" className="btn sm primary" disabled={busy} onClick={onInstall}>
      <Icon d={DOWNLOAD_ICON} size={15} />
      {version} 업데이트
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
