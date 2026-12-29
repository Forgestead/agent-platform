import type { HubPlatformId } from '@api/mobile.ts';
import { type ReactNode, useState } from 'react';

import { ago, type Tone } from '../lib/format.ts';
import { errorText } from '../lib/hub.ts';
import type { Polled } from '../lib/poll.ts';
import { useRefresh } from './hub-context.tsx';
import { Icon, type IconName, Tile } from './icons.tsx';
import { Sheet } from './Sheet.tsx';
import { toast } from './toast.tsx';

export function Badge({ tone, children }: { readonly tone: Tone; readonly children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

/** 화면 머리: 돌아가기와 제목 */
export function Head({
  title,
  sub,
  back,
  children,
}: {
  readonly title: string;
  readonly sub?: string;
  readonly back?: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="head">
      {back !== undefined && (
        <a className="back" href={back} aria-label="돌아가기">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
      )}
      <div className="head-text">
        <h1>{title}</h1>
        {sub !== undefined && <p>{sub}</p>}
      </div>
      {children}
    </header>
  );
}

export function Section({
  title,
  count,
  aside,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>
          {title}
          {count !== undefined && <span className="n">{count}</span>}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export interface RowProps {
  readonly href?: string;
  /** 여러 플랫폼이 섞인 목록에서 어느 플랫폼의 일인지 */
  readonly platform?: HubPlatformId;
  readonly title: string;
  readonly meta?: string;
  /** 설명이 길면 두 줄까지 보인다 */
  readonly long?: boolean;
  readonly label?: string;
  readonly tone?: Tone;
  readonly at?: string | number | null;
}

/** 목록의 한 줄. 주소가 있으면 눌러서 연다 */
export function Row({ href, platform, title, meta, long = false, label, tone = 'muted', at }: RowProps) {
  const time = ago(at);
  const body = (
    <>
      {platform !== undefined && <Tile platform={platform} />}
      <span className="row-main">
        <span className="row-title">{title}</span>
        {(meta !== undefined || time !== '') && (
          <span className={long ? 'row-meta two' : 'row-meta'}>
            {meta !== undefined && meta !== '' && <span>{time === '' ? meta : `${meta},`}</span>}
            {time !== '' && <time>{time}</time>}
          </span>
        )}
      </span>
      {label !== undefined ? <Badge tone={tone}>{label}</Badge> : href !== undefined && <Icon name="chevron" className="chevron" />}
    </>
  );
  return href === undefined ? (
    <div className="row">{body}</div>
  ) : (
    <a className="row" href={href}>
      {body}
    </a>
  );
}

/** 목록이 길면 앞의 몇 개만 보이고 나머지는 누르면 편다 */
export function More<T>({
  items,
  max = 5,
  children,
}: {
  readonly items: readonly T[];
  readonly max?: number;
  readonly children: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? items : items.slice(0, max)).map(children)}
      {!all && items.length > max && (
        <button className="btn plain" onClick={() => setAll(true)}>
          {items.length - max}건 더 보기
        </button>
      )}
    </>
  );
}

export function Empty({ children }: { readonly children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** 화면의 목록이 통째로 비었을 때. 무엇을 하면 채워지는지 적는다 */
export function Blank({ icon, children }: { readonly icon: IconName; readonly children: ReactNode }) {
  return (
    <div className="blank">
      <Icon name={icon} />
      {children}
    </div>
  );
}

export function Note({ tone = 'muted', children }: { readonly tone?: Tone; readonly children: ReactNode }) {
  return <div className={`note ${tone}`}>{children}</div>;
}

/** 읽는 중, 읽지 못함, 읽은 값. 앞 값이 있으면 오류가 나도 그 값을 계속 보인다 */
export function Loaded<T>({ from, children }: { readonly from: Polled<T>; readonly children: (data: T) => ReactNode }) {
  return (
    <>
      {from.error !== null && (
        <Note tone="fail">
          {from.error}{' '}
          <button className="link" onClick={() => void from.reload()}>
            새로고침
          </button>
        </Note>
      )}
      {from.data !== null ? children(from.data) : from.error === null && <div className="loading" role="status" aria-label="불러오는 중" />}
    </>
  );
}

export interface ActProps {
  readonly run: () => Promise<string | void>;
  readonly children: ReactNode;
  readonly kind?: 'main' | 'danger' | 'plain';
  /** 있으면 한 번 더 묻는다 */
  readonly ask?: string;
  readonly disabled?: boolean;
  /** 그림만 있는 버튼의 이름 */
  readonly label?: string;
}

/** 요청을 보내는 버튼. 보내는 동안 잠그고, 결과 글이나 오류를 알린다. */
export function Act({ run, children, kind = 'plain', ask, disabled = false, label }: ActProps) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const send = async (): Promise<void> => {
    setAsking(false);
    setBusy(true);
    try {
      const done = await run();
      if (typeof done === 'string') {
        toast(done);
      }
    } catch (e) {
      toast(errorText(e), 'fail');
    } finally {
      setBusy(false);
      refresh();
    }
  };
  // 물음 뒤에 이어 적은 설명은 작은 글로 나눠 보인다
  const [, question = '', detail = ''] = /^(.*?\?)\s*(.*)$/.exec(ask ?? '') ?? [];
  return (
    <>
      <button
        className={`btn ${kind}`}
        disabled={disabled || busy}
        aria-busy={busy}
        aria-label={label}
        onClick={() => (ask === undefined ? void send() : setAsking(true))}
      >
        {children}
      </button>
      {asking && (
        <Sheet title={question} close={() => setAsking(false)}>
          {detail !== '' && <p className="muted">{detail}</p>}
          <div className="sheet-actions">
            <button className="btn plain" onClick={() => setAsking(false)}>
              취소
            </button>
            <button className={`btn ${kind === 'danger' ? 'danger-fill' : 'main'}`} onClick={() => void send()}>
              {children}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** 화면 안의 탭(주소로 고른다) */
export function Tabs({
  items,
  current,
}: {
  readonly items: readonly { readonly href: string; readonly label: string }[];
  readonly current: string;
}) {
  return (
    <nav className="tabs">
      {items.map((t) => (
        <a key={t.href} href={t.href} aria-current={t.href === current ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}
