import type { AgentSpec } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS } from '@forgestead/agent-core/team/builtin.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { brain, findAgents } from '../lib/agents.ts';
import { PLUS_ICON } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Orb } from '../ui/orb.tsx';
import type { Hands } from './Agents.tsx';

const FIND_FROM = 20;
const PAGE_PX = 440;
const NEAR_END_PX = 4;

/** 팀에 넣을 에이전트. 내 에이전트가 먼저다. */
export function Dock({ hands }: { readonly hands: Hands }) {
  const { book, take, show } = hands;
  const [query, setQuery] = useState('');
  const mine = findAgents(book.agents, query);
  const base = findAgents(BUILTIN_AGENTS, query);
  const line = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const look = useCallback((): void => {
    const el = line.current!;
    const left = el.scrollLeft > NEAR_END_PX;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - NEAR_END_PX;
    setMore((was) => (was.left === left && was.right === right ? was : { left, right }));
  }, []);
  // 스크롤바가 없으므로 휠로도 옆으로 넘긴다.
  useEffect(() => {
    const el = line.current!;
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    const watch = new ResizeObserver(look);
    watch.observe(el);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      watch.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [look]);
  useEffect(look, [look, mine.length, base.length]);

  const item = (a: AgentSpec) => (
    <button
      key={a.id}
      type="button"
      className="dk"
      title={`${a.summary} (${brain(a)})`}
      onPointerDown={(e) => take(e, a, null)}
      onClick={() => show({ kind: 'agent', id: a.id })}
    >
      <Orb a={a} size={40} />
      <b>{a.name}</b>
    </button>
  );
  const turn = (to: -1 | 1) => (
    <button
      type="button"
      className={`turn ${to < 0 ? 'left' : 'right'}`}
      aria-label={to < 0 ? '이전 에이전트' : '다음 에이전트'}
      onClick={() => line.current?.scrollBy({ left: to * PAGE_PX, behavior: 'smooth' })}
    >
      <Icon d={to < 0 ? 'M14.5 6l-6 6 6 6' : 'M9.5 6l6 6-6 6'} size={18} />
    </button>
  );
  return (
    <section className="dock" aria-label="에이전트">
      <header>
        <h2>에이전트</h2>
        <p className="m">끌어서 팀에 넣으세요</p>
      </header>
      <div className="row">
        <div className={`line ${more.left ? 'more-l' : ''} ${more.right ? 'more-r' : ''}`} ref={line} onScroll={look}>
          <button type="button" className="dk add" onClick={() => show({ kind: 'agent', id: null })}>
            <i>
              <Icon d={PLUS_ICON} size={18} />
            </i>
            <b>에이전트 추가</b>
          </button>
          {book.agents.length + BUILTIN_AGENTS.length < FIND_FROM ? null : (
            <input
              className="in"
              type="search"
              aria-label="에이전트 찾기"
              placeholder="이름이나 스킬로 찾기"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {mine.map(item)}
          {mine.length > 0 && base.length > 0 ? <i className="sep" /> : null}
          {base.map(item)}
          {mine.length + base.length === 0 ? <p className="m">검색 결과가 없습니다.</p> : null}
        </div>
        {more.left ? turn(-1) : null}
        {more.right ? turn(1) : null}
      </div>
    </section>
  );
}
