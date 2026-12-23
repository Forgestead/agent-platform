import { appUrl, inShell } from '@forgestead/contract/base.ts';
import { type MouseEvent, useEffect, useMemo } from 'react';

import { ago } from '../format.ts';
import { Bell } from '../icons.tsx';
import { badgeOf, mergeNotices, type Notices, useNotices } from './notices.ts';

export interface NoticeBellProps {
  readonly notices: Notices;
  /** 화면 알림의 출처 글(화면 id 로) */
  readonly pageName: (page: string) => string;
  /** 알림이 없을 때, 무엇이 쌓이는 곳인지 */
  readonly hint: string;
  /** 알림을 눌렀을 때(플랫폼 안의 경로). 새로 고침 없이 열었으면 true, 브라우저에 맡기려면 false. */
  readonly onOpen: (link: string) => boolean;
}

/** 알림함: 이 플랫폼의 알림만. 통합 틀 안에서는 그리지 않고, 틀의 「알림」이 모든 플랫폼 것을 모아 보인다. */
export function NoticeBell({ notices, pageName, hint, onOpen }: NoticeBellProps) {
  const st = useNotices(notices);
  const all = useMemo(() => mergeNotices(st.local, st.server, pageName), [st.local, st.server, pageName]);
  const badge = badgeOf(all, st.local.seen);
  // 바깥을 누르거나 Esc 면 닫는다
  useEffect(() => {
    if (!st.open) {
      return;
    }
    const close = () => notices.setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', esc);
    };
  }, [st.open, notices]);

  const open = (e: MouseEvent<HTMLAnchorElement>, link: string) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
      return;
    }
    if (onOpen(link)) {
      e.preventDefault();
      notices.setOpen(false);
    }
  };
  const label = badge.count ? `새 알림 ${badge.count}건` : '알림';
  return (
    <div className="notice-wrap">
      <button
        type="button"
        className="icon-btn"
        id="noticeBtn"
        title={`${label} (Alt+N)`}
        aria-label={label}
        aria-expanded={st.open}
        onClick={(e) => {
          e.stopPropagation();
          notices.toggle();
        }}
      >
        <Bell />
        {badge.count ? <span className={`nbadge${badge.hot ? ` ${badge.hot}` : ''}`}>{badge.count > 99 ? '99+' : badge.count}</span> : null}
      </button>
      <div className={`notice-panel${st.open ? ' open' : ''}`} id="noticePanel" onClick={(e) => e.stopPropagation()}>
        <div className="nhead">
          <b>알림</b>
          <span className="nc" id="noticeCount">
            {all.length ? `${all.length}건` : ''}
          </span>
          <button type="button" className="btn sm" id="noticeClear" disabled={all.length === 0} onClick={() => notices.clear()}>
            모두 삭제
          </button>
        </div>
        <div className="nlist" id="noticeList">
          {!st.open ? null : all.length === 0 ? (
            <div className="nempty">
              알림이 없습니다.
              <br />
              {hint}
            </div>
          ) : (
            all.map((n, i) => {
              const cls = `nitem ${n.k}${n.t > st.seenAtOpen ? ' new' : ''}`;
              const { link } = n;
              const inner = (
                <>
                  <span className="nd" />
                  <div className="nb">
                    <div className="nm">{n.m}</div>
                    {n.b ? <div className="nx">{n.b}</div> : null}
                    <div className="nt" title={new Date(n.t).toLocaleString('ko-KR', { hour12: false })}>
                      {ago(n.t)}
                      {n.src ? ` · ${n.src}` : ''}
                    </div>
                  </div>
                </>
              );
              return link ? (
                <a key={`${n.t}-${i}`} className={cls} href={appUrl(link)} onClick={(e) => open(e, link)}>
                  {inner}
                </a>
              ) : (
                <div key={`${n.t}-${i}`} className={cls}>
                  {inner}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/** 알림 단축키(Alt+N): 통합 틀 안에서는 틀의 「알림」으로, 혼자 띄웠으면 알림함을 연다. */
export function toggleInbox(notices: Notices): void {
  if (inShell) {
    location.assign('/notices');
  } else {
    notices.toggle();
  }
}
