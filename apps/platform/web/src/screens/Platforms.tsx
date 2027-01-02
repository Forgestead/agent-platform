import '../styles/platforms.css';

import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { InstallJob, UpdatesView } from '@api/updates.ts';
import type { PlannedEntry } from '@forgestead/contract/catalog.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { isOn, STATE_LABEL } from '../lib/overview.ts';
import { findModules, findPlanned, linkedTo, type Module, modulesOf, ROW, sides, wire, WIRE_WIDTH } from '../lib/platforms.ts';
import { refresh } from '../lib/store.ts';
import { Icon, tint } from '../ui/bits.tsx';
import { Rings, Tile } from '../ui/tile.tsx';
import { UpdateCheck } from '../ui/updates.tsx';
import { useAction } from '../ui/use-action.ts';
import { PlatformDialog } from './PlatformDialog.tsx';

const SEARCH_ICON = 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4';
const PHASE: Readonly<Record<InstallJob['phase'], string>> = { downloading: '다운로드 중', checking: '확인 중', replacing: '설치 중' };

const STAGE: Readonly<Record<PlannedEntry['stage'], string>> = { planned: '공개 예정', building: '개발 중' };

interface PlatformsProps {
  readonly view: OverviewView;
  /** 아직 읽지 못했으면 null */
  readonly updates: UpdatesView | null;
  /** `updates` 를 읽지 못한 까닭 */
  readonly problem: string | null;
  readonly reload: () => Promise<void>;
  readonly now: number;
}

/** 설정의 「플랫폼」: 위는 Forgestead 에 연결된 플랫폼, 아래는 설치할 수 있는 플랫폼 */
export function Platforms({ view, updates, problem, reload, now }: PlatformsProps) {
  const { mine, free } = modulesOf(view, updates);
  const [left, right] = sides(mine);
  const height = Math.max(left.length, 1) * ROW;
  return (
    <div className="market">
      <section className="linked" aria-label="설치한 플랫폼">
        <header className="set-bar">
          <p className="sub">활성화한 플랫폼은 Forgestead와 함께 시작됩니다.</p>
          {updates !== null ? (
            <UpdateCheck view={updates} reload={reload} now={now} />
          ) : problem !== null ? (
            <span className="err-text">{problem}</span>
          ) : null}
          <UpdateAll mine={mine} reload={reload} />
        </header>
        <div className="board">
          <Column list={left} reload={reload} />
          <Wires list={left} height={height} side="left" />
          <Core />
          <Wires list={right} height={height} side="right" />
          <Column list={right} reload={reload} />
        </div>
        {mine.length === 0 ? <p className="note">아직 설치한 플랫폼이 없습니다. 필요한 플랫폼을 선택해 설치하세요.</p> : null}
        {updates?.managed === false ? (
          <p className="note">소스 코드로 실행 중입니다. 플랫폼도 소스 코드로 실행되므로 업데이트는 저장소에서 받으세요.</p>
        ) : null}
      </section>
      <Shop list={free} view={view} reload={reload} />
    </div>
  );
}

/** 업데이트할 플랫폼이 둘 이상일 때만. 하나면 그 플랫폼의 단추로 된다. */
function UpdateAll({ mine, reload }: { readonly mine: readonly Module[]; readonly reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(() => Promise.all([refresh(), reload()]));
  const old = mine.filter((m) => m.update?.outdated === true && m.update.job === null);
  if (old.length < 2 && !busy && error === null) {
    return null;
  }
  const running = old.reduce((n, m) => n + runningOf(m.p), 0);
  const start = (): void => {
    if (running === 0 || window.confirm(`작업 ${running}개가 실행 중입니다. 업데이트하면 작업이 중단됩니다. 계속할까요?`)) {
      run(async () => {
        for (const m of old) {
          await api.updates.install(m.p.id);
        }
      });
    }
  };
  return (
    <>
      {error === null ? null : <span className="err-text">{error}</span>}
      <button type="button" className="btn sm" disabled={busy || old.length === 0} onClick={start}>
        모두 업데이트
      </button>
    </>
  );
}

const runningOf = (p: PlatformOverview): number => p.status?.jobs.filter((j) => j.state === 'running').length ?? 0;

/** 가운데의 Forgestead */
function Core() {
  return (
    <div className="core" aria-hidden="true">
      <svg viewBox="0 0 112 112" width="112" height="112">
        <path className="arc" d="M74 2a30 30 0 0 0 36 40M60 1a46 46 0 0 0 51 56M44 3a62 62 0 0 0 66 69" />
        <path d="M44 78V36h26M44 56h20" />
      </svg>
    </div>
  );
}

function Wires({ list, height, side }: { readonly list: readonly Module[]; readonly height: number; readonly side: 'left' | 'right' }) {
  return (
    <svg className="wires" width={WIRE_WIDTH} height={height} viewBox={`0 0 ${WIRE_WIDTH} ${height}`} aria-hidden="true">
      {list.map(({ p }, i) => {
        const { d, y } = wire(i, list.length, height, side);
        return (
          <g key={p.id} className={`mod ${isOn(p) ? '' : 'idle'}`} style={tint(p)}>
            <path d={d} />
            <circle cx={side === 'left' ? 0 : WIRE_WIDTH} cy={y} r={4} />
          </g>
        );
      })}
    </svg>
  );
}

function Column({ list, reload }: { readonly list: readonly Module[]; readonly reload: () => Promise<void> }) {
  return (
    <ul className="col">
      {list.map((m) => (
        <Node key={m.p.id} m={m} reload={reload} />
      ))}
    </ul>
  );
}

/** 설치한 플랫폼 하나: 활성화, 업데이트. 누르면 설명과 제거가 있는 창이 열린다. */
function Node({ m, reload }: { readonly m: Module; readonly reload: () => Promise<void> }) {
  const { p, update } = m;
  const { busy, error, run } = useAction(() => Promise.all([refresh(), reload()]));
  const [open, setOpen] = useState(false);
  /** 누른 쪽으로 바로 움직이고, 끝나면 실제 상태를 따른다 */
  const [want, setWant] = useState<boolean | null>(null);
  const job = update?.job ?? null;
  const running = runningOf(p);
  const on = busy && want !== null ? want : isOn(p);
  const moving = busy || job !== null || p.state === 'starting' || p.state === 'stopping';
  /** 꺼지면 도는 작업이 멈춘다. 있을 때만 묻는다 */
  const sure = (what: string): boolean =>
    running === 0 || window.confirm(`${p.label} 플랫폼에서 작업 ${running}개가 실행 중입니다. ${what} 작업이 중단됩니다. 계속할까요?`);
  const act = (work: () => Promise<unknown>): void => {
    setWant(null);
    run(work);
  };
  const enable = (next: boolean): void => {
    if (next || sure('비활성화하면')) {
      setWant(next);
      run(() => api.enable(p.id, next));
    }
  };
  const install = (): void => {
    if (sure('업데이트하면')) {
      act(() => api.updates.install(p.id));
    }
  };
  const why = error ?? update?.error ?? p.error ?? p.problem;
  const outdated = update?.outdated === true && update.latest !== null && job === null;
  return (
    <li className={`node mod ${on || job !== null ? '' : 'idle'}`} style={tint(p)}>
      <button type="button" className="main" aria-haspopup="dialog" title={`${p.label} 자세히 보기`} onClick={() => setOpen(true)}>
        <Tile p={p} size="m" />
        <span className="b">
          <span className="t">{p.label}</span>
          <NodeState p={p} job={job} on={on} why={why} version={p.version ?? update?.installed ?? null} />
        </span>
      </button>
      {p.state === 'failed' ? (
        <button type="button" className="btn sm" disabled={moving} onClick={() => enable(true)}>
          다시 시도
        </button>
      ) : outdated ? (
        <button
          type="button"
          className="btn sm soft"
          title={`${update.latest.version} 버전으로 업데이트`}
          disabled={moving}
          onClick={install}
        >
          업데이트
        </button>
      ) : null}
      {p.state === 'missing' ? null : (
        <label
          className="sw"
          title={
            on
              ? '활성화됨. 비활성화하면 바로 종료되고, 다시 활성화할 때까지 시작되지 않습니다'
              : '비활성화됨. 활성화하면 바로 시작되고, Forgestead와 함께 시작됩니다'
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
      )}
      {job === null ? null : (
        <progress max={100} {...(job.phase === 'downloading' ? { value: job.percent } : {})} aria-label={PHASE[job.phase]} />
      )}
      {open ? (
        <PlatformDialog
          m={m}
          why={why}
          onClose={() => setOpen(false)}
          {...(outdated && !moving
            ? {
                ok: {
                  label: `${update.latest.version} 업데이트`,
                  run: () => {
                    setOpen(false);
                    install();
                  },
                },
              }
            : {})}
          {...(update === undefined || update.installed === null || moving
            ? {}
            : {
                remove: {
                  running,
                  run: () => {
                    setOpen(false);
                    act(() => api.updates.remove(p.id));
                  },
                },
              })}
        />
      ) : null}
    </li>
  );
}

interface NodeStateProps {
  readonly p: PlatformOverview;
  readonly job: InstallJob | null;
  readonly on: boolean;
  readonly why: string | null;
  readonly version: string | null;
}

/** 이름 아래 한 줄. 길게 적을 까닭은 창에 있다. */
function NodeState({ p, job, on, why, version }: NodeStateProps) {
  if (job !== null) {
    return (
      <span className="m" role="status">
        {PHASE[job.phase]}
        {job.phase === 'downloading' ? ` ${job.percent}%` : null}
      </span>
    );
  }
  if (p.state === 'starting' || p.state === 'stopping') {
    return <span className="m">{STATE_LABEL[p.state]}</span>;
  }
  if (why !== null) {
    return (
      <span className="m bad" title={why}>
        {p.state === 'failed' ? STATE_LABEL.failed : why}
      </span>
    );
  }
  return <span className="m">{on ? (version ?? STATE_LABEL[p.state]) : '비활성화됨'}</span>;
}

interface ShopProps {
  /** 지금 설치할 수 있는 것 */
  readonly list: readonly Module[];
  readonly view: OverviewView;
  readonly reload: () => Promise<void>;
}

/** 설치할 수 있는 플랫폼과 아직 나오지 않은 플랫폼. 검색은 여기에 있는 것만 찾는다. */
function Shop({ list, view, reload }: ShopProps) {
  const [query, setQuery] = useState('');
  const found = findModules(list, query);
  const planned = findPlanned(view, query);
  const empty = list.length === 0 && findPlanned(view, '').length === 0;
  return (
    <section className="shop" aria-label="플랫폼 설치">
      <header>
        <h2>플랫폼 설치</h2>
        {empty ? null : (
          <label className="seek">
            <Icon d={SEARCH_ICON} size={17} />
            <input
              type="search"
              aria-label="플랫폼 검색"
              placeholder="플랫폼 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </header>
      {found.length + planned.length === 0 ? (
        <p className="none" role="status">
          {empty ? '모두 설치했습니다. 새 플랫폼이 나오면 이곳에 표시됩니다.' : '설치하지 않은 플랫폼 중에는 검색 결과가 없습니다.'}
        </p>
      ) : (
        <ul className="goods">
          {found.map((m) => (
            <Good key={m.p.id} m={m} reload={reload} />
          ))}
          {planned.map((e) => (
            <li key={e.id} className="good mod soon" style={tint(e)}>
              <div className="cover">
                <Rings />
                <Tile p={e} size="l" />
              </div>
              <div className="txt">
                <h3>{e.label}</h3>
                <p>{e.summary}</p>
                <div className="end">
                  <span className="stage-tag">{STAGE[e.stage]}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Good({ m, reload }: { readonly m: Module; readonly reload: () => Promise<void> }) {
  const { p, update, info } = m;
  const { busy, error, run } = useAction(() => Promise.all([refresh(), reload()]));
  const [open, setOpen] = useState(false);
  const why = error ?? update?.error ?? null;
  const latest = update?.latest ?? null;
  const install = (): void => {
    setOpen(false);
    run(() => api.updates.install(p.id));
  };
  const size = latest === null ? '' : `${latest.version}, ${Math.round(latest.bytes / 1024 / 1024)}MB`;
  const names = (info?.links ?? []).map((l) => l.label);
  return (
    <li className="good mod" style={tint(p)}>
      <button type="button" className="cover" aria-haspopup="dialog" aria-label={`${p.label} 자세히 보기`} onClick={() => setOpen(true)}>
        <Rings />
        <Tile p={p} size="l" />
      </button>
      <div className="txt">
        <h3>{p.label}</h3>
        <p>{info?.summary ?? p.name}</p>
        {why === null ? null : <p className="err-text">{why}</p>}
        <div className="end">
          <span className="m">
            {latest !== null ? linkedTo(names) : update === undefined ? '버전 불러오는 중' : '업데이트를 확인하면 설치할 수 있습니다'}
          </span>
          {latest === null ? null : (
            <button type="button" className="btn primary" aria-label={`${p.label} 설치`} title={size} disabled={busy} onClick={install}>
              설치
            </button>
          )}
        </div>
      </div>
      {open ? (
        <PlatformDialog
          m={m}
          why={why}
          onClose={() => setOpen(false)}
          {...(latest === null || busy ? {} : { ok: { label: '설치', run: install } })}
        />
      ) : null}
    </li>
  );
}
