import { PROJECT_SCREENS, PROJECT_SCREEN_LABELS, type ProjectScreen, type ScreenRoute, screenPath } from '@api/screens.ts';
import { JOB_KIND_LABELS, type StageName } from '@api/stage-data.ts';
import type { JobView, ProjectSummary, SystemStatus } from '@api/types.ts';
import { useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import { useLiveState } from '../lib/events.ts';
import { elapsed } from '../lib/format.ts';
import { onLink } from '../lib/router.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { useLoad } from '../lib/use-load.ts';
import { Logo, Moon, Pulse, SCREEN_ICONS, Sun } from '../ui/icons.tsx';
import { drawer, useDrawer } from './drawer-store.ts';

const SCREEN_STAGE: Readonly<Partial<Record<ProjectScreen, StageName>>> = { plan: 'PLAN', script: 'SCRIPT', scenes: 'SCENES' };

/**
 * 상단바(dev-agent 상단바의 모양을 옮겼다): 브랜드 · 탭(보드, 프로젝트 안이면 자료·기획·대본·장면과 단계 점) ·
 * 작업 띠(줄에 있거나 도는 작업) · 실시간 연결 · 버전 · 활동 서랍 · 테마.
 */
export function TopBar({ route, project }: { readonly route: ScreenRoute; readonly project: ProjectSummary | null }) {
  const projectId = route.screen === 'board' ? null : route.projectId;
  return (
    <header className="top">
      <a className="brand" href="/" onClick={onLink} title="Video Agent — 프로젝트 보드">
        <div className="logo">
          <Logo />
        </div>
        <div>
          <div className="t">Video Agent</div>
          <div className="s">유튜브 영상 기획</div>
        </div>
      </a>
      <nav className="nav" aria-label="화면">
        <a href="/" onClick={onLink} className={route.screen === 'board' ? 'on' : ''} title="프로젝트 보드 (Alt+1)">
          {SCREEN_ICONS.board()}
          <span className="nl">보드</span> <span className="k">Alt+1</span>
        </a>
        {projectId !== null &&
          PROJECT_SCREENS.map((screen, i) => (
            <a
              key={screen}
              href={screenPath({ screen, projectId })}
              onClick={onLink}
              className={route.screen === screen ? 'on' : ''}
              title={`${PROJECT_SCREEN_LABELS[screen]} (Alt+${i + 2})`}
            >
              {SCREEN_ICONS[screen]()}
              <span className="nl">{PROJECT_SCREEN_LABELS[screen]}</span>
              <span className={`st ${dotOf(screen, project)}`} aria-hidden />
              <span className="k">Alt+{i + 2}</span>
            </a>
          ))}
      </nav>
      {project !== null && <span className="pname" title={project.name}>{project.name}</span>}
      <div className="strip">
        <JobStrip />
      </div>
      <div className="right">
        <LiveChip />
        <Version />
        <DrawerButton />
        <ThemeButton />
      </div>
    </header>
  );
}

/** 탭의 단계 점: 끝(ok) · 검토 대기(wait) · 도는 중(run) · 낡음/실패(err). */
function dotOf(screen: ProjectScreen, p: ProjectSummary | null): string {
  if (p === null) return '';
  if (screen === 'materials') {
    const m = p.materials;
    if (m.analyzing > 0) return 'run';
    if (m.failed > 0) return 'err';
    return m.total > 0 && m.done === m.total ? 'ok' : '';
  }
  const stage = SCREEN_STAGE[screen]!;
  if (p.activeJob !== null && p.activeJob.kind === stage) return 'run';
  const s = p.stages[stage];
  if (s === null) return '';
  return s.status === 'APPROVED' ? 'ok' : s.status === 'DRAFT' ? 'wait' : s.status === 'STALE' ? 'err' : '';
}

/** 작업 띠: 도는 작업과 줄 선 작업(모든 프로젝트). 누르면 활동 서랍이 그 작업을 연다. */
function JobStrip() {
  const jobs = useLoad('active-jobs', () => api.jobs({ active: true, limit: 20 }), (e) => e.type === 'job');
  const names = useLoad('project-names', () => api.projects(), (e) => e.type === 'record' && e.change.what === 'project');
  const [now, setNow] = useState(Date.now());
  const list = jobs.data ?? [];
  useEffect(() => {
    if (!list.some((j) => j.status === 'RUNNING')) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [list]);
  if (list.length === 0) {
    return (
      <span className="chip" title="줄에 있거나 도는 작업이 없습니다">
        <span className="dot" />
        <span>도는 작업 없음</span>
      </span>
    );
  }
  const nameOf = (j: JobView) => names.data?.find((p) => p.id === j.projectId)?.name ?? `프로젝트 ${j.projectId}`;
  // 도는 것 먼저, 줄 선 것은 접수 순서
  const sorted = [...list].sort((a, b) => Number(b.status === 'RUNNING') - Number(a.status === 'RUNNING') || a.id - b.id);
  return (
    <>
      {sorted.map((j) => (
        <button
          key={j.id}
          className={`chip ${j.status === 'RUNNING' ? 'run' : 'wait'}`}
          onClick={() => drawer.open(j.id)}
          title={`${JOB_KIND_LABELS[j.kind]} · ${nameOf(j)} — 활동 보기`}
        >
          <span className="dot" />
          {/* 좁으면 끝(프로젝트 이름)부터 잘린다 — 걸린 시간과 작업 이름은 남긴다 */}
          <span>
            <b className="num">{j.status === 'RUNNING' && j.startedAt !== null ? elapsed(j.startedAt, now) : '줄 서는 중'}</b> {j.title} · {nameOf(j)}
          </span>
        </button>
      ))}
    </>
  );
}

function LiveChip() {
  const st = useLiveState();
  const text = st === 'open' ? '실시간' : st === 'connecting' ? '연결 중' : '끊김';
  return (
    <span className={`chip live ${st === 'open' ? 'on' : ''}`} title="서버 실시간 이벤트 연결">
      <span className="dot" />
      <span>{text}</span>
    </span>
  );
}

function Version() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  useEffect(() => {
    api.status().then(setStatus, () => setStatus(null));
  }, []);
  if (status === null) return null;
  const model = status.model ?? 'Claude Code 기본 모델';
  return (
    <span className="ver" title={`Video Agent ${status.version} · 모델: ${model} · 홈: ${status.home}`}>
      v{status.version}
    </span>
  );
}

function DrawerButton() {
  const d = useDrawer();
  return (
    <button className="icon-btn" onClick={() => drawer.toggle()} title="작업과 실시간 활동 (Alt+L)" aria-pressed={d.open} aria-label="작업과 실시간 활동">
      <Pulse />
    </button>
  );
}

function ThemeButton() {
  const theme = useTheme();
  return (
    <button className="icon-btn" onClick={toggleTheme} title={theme === 'dark' ? '밝은 테마로' : '어두운 테마로'} aria-label="테마 바꾸기">
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}
