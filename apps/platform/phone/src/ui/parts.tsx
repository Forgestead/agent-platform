import type { HubPlatformId } from '@api/mobile.ts';
import { type ReactNode, useState } from 'react';

import { ago, type Tone } from '../lib/format.ts';
import type { HomeItem } from '../lib/home.ts';
import { errorText } from '../lib/hub.ts';
import type { Polled } from '../lib/poll.ts';
import { PLATFORM_NAMES } from './hub-context.tsx';
import { toast } from './toast.tsx';

export function Badge({ tone, children }: { readonly tone: Tone; readonly children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

/** 화면 머리: 돌아가기와 제목 */
export function Head({ title, back, children }: { readonly title: string; readonly back?: string; readonly children?: ReactNode }) {
  return (
    <header className="head">
      {back !== undefined && (
        <a className="back" href={back} aria-label="돌아가기">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Section({ title, aside, children }: { readonly title: string; readonly aside?: ReactNode; readonly children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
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
  readonly label?: string;
  readonly tone?: Tone;
  readonly at?: string | number | null;
}

/** 목록의 한 줄. 주소가 있으면 눌러서 연다 */
export function Row({ href, platform, title, meta, label, tone = 'muted', at }: RowProps) {
  const time = ago(at);
  const body = (
    <>
      <span className="row-main">
        <span className="row-title">{title}</span>
        {(platform !== undefined || meta !== undefined || time !== '') && (
          <span className="row-meta">
            {platform !== undefined && (
              <>
                <span className="tint" data-tint={platform}>
                  {PLATFORM_NAMES[platform]}
                </span>
                {', '}
              </>
            )}
            {[meta, time].filter((x) => x !== undefined && x !== '').join(', ')}
          </span>
        )}
      </span>
      {label !== undefined && <Badge tone={tone}>{label}</Badge>}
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

export function HomeRow({ item }: { readonly item: HomeItem }) {
  return (
    <Row
      href={item.href}
      title={item.title}
      platform={item.platform}
      meta={item.meta}
      label={item.label}
      tone={item.tone}
      at={item.at === Number.MAX_SAFE_INTEGER ? null : item.at}
    />
  );
}

export function Empty({ children }: { readonly children: ReactNode }) {
  return <p className="empty">{children}</p>;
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
}

/** 요청을 보내는 단추. 보내는 동안 잠그고, 결과 글이나 오류를 알린다. */
export function Act({ run, children, kind = 'plain', ask, disabled = false }: ActProps) {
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
    }
  };
  if (asking) {
    return (
      <div className="asking" role="group" aria-label={ask}>
        <span>{ask}</span>
        <button className={`btn ${kind === 'plain' ? 'main' : kind}`} onClick={() => void send()}>
          {children}
        </button>
        <button className="btn plain" onClick={() => setAsking(false)}>
          그만두기
        </button>
      </div>
    );
  }
  return (
    <button
      className={`btn ${kind}`}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={() => (ask === undefined ? void send() : setAsking(true))}
    >
      {busy ? '보내는 중' : children}
    </button>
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
