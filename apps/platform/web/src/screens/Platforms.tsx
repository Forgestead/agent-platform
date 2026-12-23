import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { InstallJob, PlatformUpdate } from '@api/updates.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { isOn, PLAIN_ICON } from '../lib/overview.ts';
import { refresh } from '../lib/store.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Head, Icon, StateBadge } from '../ui/bits.tsx';
import { DOWNLOAD_ICON, NewShell, UpdateCheck } from '../ui/updates.tsx';
import { useAction } from '../ui/use-action.ts';

const PHASE: Readonly<Record<InstallJob['phase'], string>> = { downloading: '다운로드 중', checking: '확인 중', replacing: '설치 중' };

export function Platforms({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const updates = usePolled(api.updates.view, 1_500);
  return (
    <>
      <Head title="플랫폼" sub="사용할 플랫폼을 활성화하세요. 활성화한 플랫폼은 Forgestead와 함께 시작됩니다.">
        {updates.value === null ? null : <UpdateCheck view={updates.value} reload={updates.reload} now={now} />}
      </Head>
      {updates.value === null ? null : <NewShell shell={updates.value.shell} />}
      <section className="card list" aria-label="플랫폼">
        <ul className="rows">
          {view.platforms.map((p) => (
            <Platform key={p.id} p={p} update={updates.value?.platforms.find((u) => u.id === p.id)} reload={updates.reload} />
          ))}
        </ul>
      </section>
      {updates.value?.managed === false ? (
        <p className="foot">소스 코드로 실행 중입니다. 플랫폼도 소스 코드로 실행되므로 업데이트는 저장소에서 받으세요.</p>
      ) : null}
    </>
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
    running === 0 || window.confirm(`${p.label} 플랫폼에서 작업 ${running}개가 실행 중입니다. ${what} 작업이 중단됩니다. 계속할까요?`);
  const remove = (): void => {
    if (
      window.confirm(`${p.label} 플랫폼을 제거할까요? 기록과 설정은 남아 있어 다시 설치하면 그대로 사용할 수 있습니다.`) &&
      sure('제거하면')
    ) {
      act(() => api.updates.remove(p.id));
    }
  };
  /** 누른 쪽으로 바로 움직이고, 끝나면 실제 상태를 따른다 */
  const [want, setWant] = useState<boolean | null>(null);
  const on = busy && want !== null ? want : isOn(p);
  const enable = (next: boolean): void => {
    if (next || sure('비활성화하면')) {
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
    p.external ? '외부에서 실행' : null,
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
              title={
                on
                  ? '비활성화하면 바로 종료되고, 다시 활성화할 때까지 시작되지 않습니다'
                  : '활성화하면 바로 시작되고, Forgestead와 함께 시작됩니다'
              }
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
