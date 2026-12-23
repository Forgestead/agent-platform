import { appUrl, inShell } from '@forgestead/contract/base.ts';
import { type MouseEvent, type ReactNode, useEffect, useState } from 'react';

import { Moon, Sun } from '../icons.tsx';

export interface TopTab {
  readonly id: string;
  readonly label: string;
  /** 플랫폼 안의 경로 */
  readonly href: string;
  readonly icon: ReactNode;
  /** Alt+숫자 */
  readonly key: string;
  /** 이름 뒤의 표시(단계 점 등) */
  readonly mark?: ReactNode;
}

type Click = (e: MouseEvent<HTMLAnchorElement>) => void;

export interface TopBarProps {
  readonly name: string;
  readonly subtitle: string;
  /** 이름을 누르면 여는 화면 */
  readonly home: string;
  readonly logo: ReactNode;
  readonly tabs: readonly TopTab[];
  readonly active: string;
  /** 이 앱 안의 링크를 새로 고침 없이 여는 처리기. 문서 전체의 클릭을 앱이 받으면 주지 않는다. */
  readonly onLink?: Click;
  /** 플랫폼 전환. 혼자 띄웠을 때만 그린다 */
  readonly switcher: ReactNode;
  /** 탭 앞: 지금 어디의 일인지(프로젝트 고르기, 프로젝트 이름) */
  readonly lead?: ReactNode;
  /** 탭 바로 뒤: 지금 도는 일(작업 큐) */
  readonly work?: ReactNode;
  /** 오른쪽 묶음의 맨 앞: 연결이 끊겼을 때의 알림 */
  readonly alert?: ReactNode;
  /** 버전, 사용량, 알림. 혼자 띄웠을 때만 그린다 */
  readonly tools: ReactNode;
  readonly maintain: ReactNode;
  readonly theme: 'light' | 'dark';
  readonly onTheme: () => void;
}

/**
 * 세 플랫폼의 상단바. 뼈대와 순서가 같고 가운데 탭과 하는 일(`lead`, `work`)만 다르다:
 * 이름 · lead · 탭 · work │ 연결 알림 · 플랫폼 관리.
 * 플랫폼을 가리지 않는 것(플랫폼 전환, 버전, 사용량, 알림, 테마)은 통합 틀의 왼쪽 메뉴, 홈, 설정에 있다. 틀 없이 혼자 띄웠을 때만
 * 여기에 그린다. 그리지 않으면 그 안의 주기 조회도 돌지 않는다.
 * 폭에 따라 덜어 내는 순서도 `topbar.css` 한 곳에 있다. 화면 폭이 아니라 상단바의 폭으로 정하므로 통합 틀 안에서도 같다.
 */
export function TopBar(p: TopBarProps) {
  const link = p.onLink === undefined ? {} : { onClick: p.onLink };
  return (
    <header className={`top${p.lead == null ? '' : ' with-lead'}`} id="topbar">
      <div className="top-in">
        <a className="brand" href={appUrl(p.home)} title={p.name} {...link}>
          <span className="logo">{p.logo}</span>
          <span className="brand-t">
            <span className="t">{p.name}</span>
            <span className="s" id="brandSub">
              {p.subtitle}
            </span>
          </span>
        </a>
        {inShell ? null : p.switcher}
        {p.lead == null ? null : <div className="lead">{p.lead}</div>}
        <nav className="nav" aria-label="화면" hidden={p.tabs.length === 0}>
          {p.tabs.map((t) => (
            <a
              key={t.id}
              href={appUrl(t.href)}
              title={`${t.label} (Alt+${t.key})`}
              aria-label={t.label}
              aria-current={p.active === t.id ? 'page' : undefined}
              className={p.active === t.id ? 'on' : ''}
              {...link}
            >
              {t.icon}
              <span className="nl">{t.label}</span>
              {t.mark}
              <span className="k" aria-hidden="true">
                Alt+{t.key}
              </span>
            </a>
          ))}
        </nav>
        <div className="strip" id="strip">
          {p.work}
        </div>
        <div className="right" id="topRight">
          {p.alert}
          {inShell ? null : p.tools}
          {p.maintain}
          {inShell ? null : <ThemeButton theme={p.theme} onTheme={p.onTheme} />}
        </div>
      </div>
    </header>
  );
}

function ThemeButton({ theme, onTheme }: Pick<TopBarProps, 'theme' | 'onTheme'>) {
  return (
    <button
      type="button"
      className="icon-btn"
      id="themeBtn"
      title={`${theme === 'dark' ? '밝은 테마로' : '어두운 테마로'} (Alt+T)`}
      aria-label={theme === 'dark' ? '밝은 테마로' : '어두운 테마로'}
      onClick={onTheme}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}

/** 화면을 열 때마다 깜빡이지 않게, 이만큼 붙지 못했을 때부터 알린다 */
const LIVE_GRACE_MS = 1500;

/** 실시간 연결이 끊겼을 때만 보인다. */
export function LiveAlert({ state }: { readonly state: 'on' | 'connecting' | 'retry' }) {
  const [late, setLate] = useState(false);
  const down = state !== 'on';
  useEffect(() => {
    if (!down) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), LIVE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [down]);
  if (!down || !late) {
    return null;
  }
  return (
    <span className="chip warn live-chip" id="live" role="status" title="실시간 연결 상태입니다. 다시 연결되면 화면을 새로 읽습니다.">
      <span className="dot pulse" />
      <span>{state === 'retry' ? '다시 연결 중…' : '연결 중…'}</span>
    </span>
  );
}
