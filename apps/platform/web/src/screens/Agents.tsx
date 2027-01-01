import '../styles/agents.css';

import type { HarnessView } from '@api/agents.ts';
import { type AgentSpec, TEAM_LIMITS, type TeamBook, type TeamSpec, type TeamSpot } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS } from '@forgestead/agent-core/team/builtin.ts';
import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  agentOf,
  brain,
  canLead,
  findAgents,
  inTeam,
  join,
  leave,
  makeLead,
  missingStarters,
  moveTeam,
  restoreStarters,
  shift,
  teamLine,
  tidyTeams,
} from '../lib/agents.ts';
import { api } from '../lib/api.ts';
import { columns, LEAD_AT, placeTeams, TEAM_W, teamHeight } from '../lib/team-layout.ts';
import { type Change, useAgents } from '../lib/use-agents.ts';
import { useGrab } from '../lib/use-grab.ts';
import { PLUS_ICON } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Orb } from '../ui/orb.tsx';
import { AgentDialog } from './AgentDialog.tsx';
import { Cluster, teamField, tint } from './Cluster.tsx';
import { TeamDialog } from './TeamDialog.tsx';

/** 열린 창. `id` 가 null 이면 새로 만든다. */
type Open = { readonly kind: 'agent' | 'team'; readonly id: string | null } | null;
/** 놓을 자리. `team` 이 null 이면 팀 밖이다. */
interface Target {
  readonly team: string | null;
  readonly lead: boolean;
}
interface Carry extends TeamSpot {
  readonly a: AgentSpec;
  /** 끌어낸 팀. 아래 목록에서 끌었으면 null */
  readonly from: string | null;
  /** 놓아도 아무 일이 없는 자리면 null */
  readonly over: Target | null;
}

/** 에이전트를 관리하고 팀으로 묶는다. 묶은 팀을 쓰는 것은 플랫폼이다. */
export function Agents() {
  const { book, change, say, notice } = useAgents();
  const harness = useHarness();
  const [open, setOpen] = useState<Open>(null);
  const [carry, setCarry] = useState<Carry | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const { grab, dragged } = useGrab();
  const floor = useRef<HTMLDivElement>(null);
  const toast =
    notice === null ? null : (
      <div className="said" role="status">
        <span>{notice.text}</span>
        {notice.action === null ? null : (
          <button type="button" onClick={notice.action.run}>
            {notice.action.label}
          </button>
        )}
      </div>
    );
  if (book === null) {
    return <div className="agents">{toast}</div>;
  }

  const show = (next: Open): void => {
    if (!dragged()) {
      setOpen(next);
    }
  };
  const hands: Hands = {
    book,
    change,
    carry,
    grab,
    show,
    take: (e, a, from) =>
      grab(e, {
        onMove: (at) => {
          nudge(floor.current, at.clientY);
          setCarry({ a, from, x: at.clientX, y: at.clientY, over: targetAt(at) });
        },
        onEnd: (at) => {
          setCarry(null);
          const over = at === null ? null : targetAt(at);
          if (over !== null) {
            drop(book, change, say, a, from, over);
          }
        },
      }),
  };
  const agent = open?.kind === 'agent' && open.id !== null ? agentOf(book, open.id) : undefined;
  const team = open?.kind === 'team' && open.id !== null ? book.teams.find((t) => t.id === open.id) : undefined;
  const close = (): void => setOpen(null);
  return (
    <div className={`agents ${carry === null ? '' : 'carrying'}`}>
      <Floor hands={hands} floor={floor} added={added} />
      <Dock hands={hands} />
      {open?.kind === 'agent' && (open.id === null || agent !== undefined) ? (
        <AgentDialog key={open.id} book={book} agent={agent ?? null} harness={harness} change={change} onClose={close} />
      ) : open?.kind === 'team' && (open.id === null || team !== undefined) ? (
        <TeamDialog key={open.id} book={book} team={team ?? null} change={change} onClose={close} onAdded={setAdded} />
      ) : null}
      {carry === null ? null : (
        <div className="ghost" style={{ left: carry.x, top: carry.y }}>
          <Orb a={carry.a} size={58} />
        </div>
      )}
      {toast}
    </div>
  );
}

/** 스킬과 MCP 의 목록. 읽지 못하면 고른 것만 보인다. */
function useHarness(): HarnessView | null {
  const [view, set] = useState<HarnessView | null>(null);
  useEffect(() => {
    let gone = false;
    const read = (): void =>
      void api.agents.harness().then(
        (v) => gone || set(v),
        () => gone || set((v) => v ?? { ready: false, skills: [], mcp: [] }),
      );
    read();
    addEventListener('focus', read);
    return () => {
      gone = true;
      removeEventListener('focus', read);
    };
  }, []);
  return view;
}

/** 팀이 놓인 곳과 아래 목록이 함께 쓰는 것 */
interface Hands {
  readonly book: TeamBook;
  readonly change: Change;
  readonly carry: Carry | null;
  readonly grab: ReturnType<typeof useGrab>['grab'];
  readonly take: (e: ReactPointerEvent, a: AgentSpec, from: string | null) => void;
  readonly show: (open: Open) => void;
}

const LEAD_REACH_PX = 50;
const SCROLL_EDGE_PX = 48;
const SCROLL_STEP_PX = 14;

function targetAt({ clientX: x, clientY: y }: PointerEvent): Target | null {
  const el = document.elementFromPoint(x, y);
  const team = el?.closest<HTMLElement>('[data-team]');
  if (team === null || team === undefined) {
    return el?.closest('.floor, .dock') ? { team: null, lead: false } : null;
  }
  const box = team.getBoundingClientRect();
  const zoom = box.width / TEAM_W;
  return {
    team: team.dataset.team!,
    lead: Math.hypot((x - box.left) / zoom - LEAD_AT.x, (y - box.top) / zoom - LEAD_AT.y) < LEAD_REACH_PX,
  };
}

/** 위나 아래의 가장자리로 끌면 가려진 팀이 보이게 민다. */
function nudge(floor: HTMLElement | null, y: number): void {
  const box = floor?.getBoundingClientRect();
  if (floor === null || box === undefined || y > box.bottom) {
    return;
  }
  floor.scrollTop += y > box.bottom - SCROLL_EDGE_PX ? SCROLL_STEP_PX : y < box.top + SCROLL_EDGE_PX ? -SCROLL_STEP_PX : 0;
}

function drop(book: TeamBook, change: Change, say: (text: string) => void, a: AgentSpec, from: string | null, over: Target): void {
  const t = book.teams.find((x) => x.id === over.team);
  if (t === undefined) {
    const old = book.teams.find((x) => x.id === from);
    if (old !== undefined) {
      change((b) => leave(b, old.id, a.id), `「${old.name}」에서 제외했습니다.`);
    }
    return;
  }
  const moving = from !== null && from !== t.id;
  const put = (b: TeamBook): TeamBook => (moving ? shift(b, from, t.id, a.id) : join(b, t.id, a.id));
  if (over.lead && canLead(book, a.id)) {
    if (t.lead === a.id) {
      return;
    }
    if (!inTeam(t, a.id) && t.lead !== null && t.members.length >= TEAM_LIMITS.members) {
      say(`팀원은 ${TEAM_LIMITS.members}명까지 추가할 수 있습니다.`);
      return;
    }
    change(
      (b) => makeLead(moving ? leave(b, from, a.id) : b, t.id, a.id),
      t.lead === null ? `「${t.name}」에 추가했습니다.` : `「${t.name}」의 리더를 변경했습니다.`,
    );
  } else if (inTeam(t, a.id)) {
    if (over.lead) {
      say('검증 에이전트는 리더가 될 수 없습니다.');
    } else if (from !== t.id) {
      say(`이미 「${t.name}」에 있습니다.`);
    }
  } else if (t.members.length >= TEAM_LIMITS.members) {
    say(`팀원은 ${TEAM_LIMITS.members}명까지 추가할 수 있습니다.`);
  } else {
    change(put, over.lead ? '검증 에이전트는 리더가 될 수 없어 팀원으로 추가했습니다.' : `「${t.name}」에 추가했습니다.`);
  }
}

interface FloorProps {
  readonly hands: Hands;
  readonly floor: RefObject<HTMLDivElement | null>;
  /** 방금 더한 팀. 보이는 곳까지 민다. */
  readonly added: string | null;
}

/** 팀이 놓인 곳. 팀을 끌어 원하는 자리로 옮긴다. */
function Floor({ hands, floor, added }: FloorProps) {
  const { book, change } = hands;
  const [width, setWidth] = useState(0);
  const [moving, setMoving] = useState<(TeamSpot & { readonly id: string }) | null>(null);
  useLayoutEffect(() => {
    const el = floor.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, [floor]);
  useEffect(() => {
    if (added !== null) {
      floor.current?.querySelector(`[data-team="${added}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [added, floor]);

  // 팀 하나보다 좁은 화면(휴대폰)에서는 줄여서 보인다.
  const zoom = Math.min(1, width / TEAM_W);
  const spots = placeTeams(book.teams, Math.max(width, TEAM_W));
  const spotOf = (id: string): TeamSpot => (moving?.id === id ? moving : spots.get(id)!);
  const free = columns(width) > 1;
  const bottom = Math.max(0, ...book.teams.map((t) => spotOf(t.id).y + teamHeight(t.members.length)));
  const right = Math.max(0, ...book.teams.map((t) => spotOf(t.id).x + TEAM_W));
  const move = (e: ReactPointerEvent, t: TeamSpec): void => {
    const from = spots.get(t.id)!;
    const to = (dx: number, dy: number): TeamSpot => ({
      x: Math.round(Math.min(TEAM_LIMITS.spot, Math.max(0, from.x + dx))),
      y: Math.round(Math.min(TEAM_LIMITS.spot, Math.max(0, from.y + dy))),
    });
    const last = { current: from };
    hands.grab(e, {
      onMove: (_, dx, dy) => {
        last.current = to(dx, dy);
        setMoving({ id: t.id, ...last.current });
      },
      onEnd: (at) => {
        setMoving(null);
        if (at !== null) {
          change((b) => moveTeam(b, t.id, last.current, spots));
        }
      },
    });
  };
  const moved = free && book.teams.some((t) => t.at !== null);
  const lost = missingStarters(book).length > 0;
  return (
    <section className="floor-wrap" aria-label="팀">
      <header>
        <p className="m">에이전트를 끌거나 팀 이름을 눌러 팀에 넣으세요. 플랫폼의 작업에는 아직 사용되지 않습니다.</p>
        {lost ? (
          <button type="button" className="btn sm" onClick={() => change(restoreStarters, '기본 팀을 다시 추가했습니다.')}>
            기본 팀 다시 추가
          </button>
        ) : null}
        {moved ? (
          <button type="button" className="btn sm" onClick={() => change(tidyTeams, '팀을 가지런히 정리했습니다.')}>
            가지런히 정리
          </button>
        ) : null}
      </header>
      <div className="floor" ref={floor}>
        <div className="room" style={{ width: right, height: bottom, zoom }}>
          {width === 0
            ? null
            : book.teams.map((t) => (
                <Team
                  key={t.id}
                  t={t}
                  at={spotOf(t.id)}
                  hands={hands}
                  moving={moving?.id === t.id}
                  {...(free ? { onGrab: (e) => move(e, t) } : {})}
                />
              ))}
        </div>
        {book.teams.length === 0 ? <p className="m no-team">아직 팀이 없습니다. 아래에서 팀을 추가하세요.</p> : null}
      </div>
    </section>
  );
}

interface TeamProps {
  readonly t: TeamSpec;
  readonly at: TeamSpot;
  readonly hands: Hands;
  readonly moving: boolean;
  readonly onGrab?: (e: ReactPointerEvent) => void;
}

function Team({ t, at, hands, moving, onGrab }: TeamProps) {
  const { book, carry, take, show } = hands;
  const over = carry?.over?.team === t.id;
  const size =
    t.lead === null && t.members.length === 0 ? 'vacant' : t.members.length === 0 ? 'alone' : t.members.length === 1 ? 'duo' : '';
  const open = (): void => show({ kind: 'team', id: t.id });
  return (
    <article
      className={`tm ${size} ${over ? 'can' : ''} ${moving ? 'moving' : ''} ${onGrab === undefined ? '' : 'free'}`}
      data-team={t.id}
      aria-label={t.name}
      style={{ ...tint(teamField(book, t)), left: at.x, top: at.y }}
      onPointerDown={onGrab}
    >
      <div className={`pool s${shape(t.id)}`} />
      <Cluster
        book={book}
        t={t}
        hands={{
          onOpen: (a) => show({ kind: 'agent', id: a.id }),
          onGrab: (e, a) => take(e, a, t.id),
          away: carry?.from === t.id ? carry.a.id : null,
          onLead: over && carry.over?.lead === true && canLead(book, carry.a.id),
        }}
      />
      <button type="button" className="name" aria-label={`${t.name} 설정`} onClick={open}>
        <b>{t.name}</b>
        <span>{teamLine(book, t)}</span>
      </button>
      <button type="button" className="plus" aria-label={`${t.name}에 팀원 추가`} onClick={open}>
        <Icon d={PLUS_ICON} size={18} />
      </button>
      {size === 'vacant' ? <p className="m hint">아래에서 에이전트를 끌어 올리세요</p> : null}
    </article>
  );
}

const SHAPES = 5;
/** 팀마다 조금 다른 둥근 모양. id 로 정해 다시 열어도 같다. */
const shape = (id: string): number => [...id].reduce((sum, c) => (sum * 7 + c.charCodeAt(0)) % 9973, 3) % SHAPES;

const FIND_FROM = 20;

/** 팀에 넣을 에이전트. 내 에이전트가 먼저다. */
function Dock({ hands }: { readonly hands: Hands }) {
  const { book, take, show } = hands;
  const [query, setQuery] = useState('');
  const mine = findAgents(book.agents, query);
  const base = findAgents(BUILTIN_AGENTS, query);
  const item = (a: AgentSpec) => (
    <button
      key={a.id}
      type="button"
      className="dk"
      title={a.summary}
      onPointerDown={(e) => take(e, a, null)}
      onClick={() => show({ kind: 'agent', id: a.id })}
    >
      <Orb a={a} size={50} />
      <b>{a.name}</b>
      <span className="m">{brain(a)}</span>
    </button>
  );
  return (
    <section className="dock" aria-label="에이전트">
      <div className="acts">
        <h2>에이전트</h2>
        <button type="button" className="btn" onClick={() => show({ kind: 'agent', id: null })}>
          에이전트 추가
        </button>
        <button type="button" className="btn primary" onClick={() => show({ kind: 'team', id: null })}>
          팀 추가
        </button>
      </div>
      <div className="line">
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
    </section>
  );
}
