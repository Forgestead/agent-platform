import type { ReactNode } from 'react';

import { ago } from '../lib/format.ts';
import type { HomeItem } from '../lib/home.ts';
import { PLATFORM_NAMES } from './hub-context.tsx';
import { Icon, Tile } from './icons.tsx';

const ON_PC = 'PC에서 확인하세요';
const Open = ({ href, className, children }: { readonly href: string | null; readonly className: string; readonly children: ReactNode }) =>
  href === null ? (
    <div className={className}>{children}</div>
  ) : (
    <a className={className} href={href}>
      {children}
    </a>
  );

/** 가장 먼저 볼 확인할 일 하나를 크게. `mixed` 는 여러 플랫폼이 섞인 홈에서 어디의 일인지 함께 적는다 */
export function TodoFirst({ item, mixed = false }: { readonly item: HomeItem; readonly mixed?: boolean }) {
  return (
    <Open href={item.href} className="todo-first">
      <span className="lead-tag" data-tint={item.platform}>
        <b>{item.ask}</b>
        <span>{mixed ? `${PLATFORM_NAMES[item.platform]}, ${ago(item.at)}` : ago(item.at)}</span>
      </span>
      <strong>{item.title}</strong>
      {mixed && item.place !== '' && item.place !== item.title && <small>{item.place}</small>}
      <span className={item.href === null ? 'muted' : 'btn main'}>{item.href === null ? ON_PC : '확인하기'}</span>
    </Open>
  );
}

/** 확인할 일 한 줄: 무슨 확인인지 작게, 제목을 크게. `tile` 은 여러 플랫폼이 섞인 목록에만 쓴다 */
export function TodoRow({ item, tile = false }: { readonly item: HomeItem; readonly tile?: boolean }) {
  return (
    <Open href={item.href} className="row">
      {tile && <Tile platform={item.platform} />}
      <span className="row-main">
        <span className="todo-ask" data-tint={item.platform}>
          {item.ask}
          <time>{item.href === null ? ON_PC : ago(item.at)}</time>
        </span>
        <span className="row-title">{item.title}</span>
      </span>
      {item.href !== null && <Icon name="chevron" className="chevron" />}
    </Open>
  );
}
