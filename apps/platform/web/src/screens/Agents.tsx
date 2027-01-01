import '../styles/agents.css';

import type { HarnessView } from '@api/agents.ts';
import { type AgentSpec, TEAM_LIMITS, type TeamBook, type TeamSpec } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS } from '@forgestead/agent-core/team/builtin.ts';
import { type DragEvent, type ReactNode, useEffect, useState } from 'react';

import {
  addAgent,
  addTeam,
  agentOf,
  brain,
  canLead,
  editTeam,
  findAgents,
  inTeam,
  join,
  leave,
  makeLead,
  missingStarters,
  removeTeam,
  restoreStarters,
  styleLine,
  verified,
} from '../lib/agents.ts';
import { api } from '../lib/api.ts';
import { type Change, useAgents } from '../lib/use-agents.ts';
import { CLOSE_ICON, Face, PLUS_ICON, TRASH_ICON } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Draft } from '../ui/draft.tsx';
import { AgentPanel } from './AgentPanel.tsx';
import { LeaderPanel } from './LeaderPanel.tsx';

type Open = { readonly kind: 'agent'; readonly id: string } | { readonly kind: 'lead'; readonly team: string } | null;

/** 에이전트를 관리하고 팀으로 묶는다. 묶은 팀을 쓰는 것은 플랫폼이다. */
export function Agents() {
  const { book, change, say, notice } = useAgents();
  const harness = useHarness();
  const [open, setOpen] = useState<Open>(null);
  const [drag, setDrag] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.isComposing) {
        setOpen(null);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const clone = (from?: AgentSpec): void => {
    const id = { current: '' };
    change(
      (b) => {
        const made = addAgent(b, from);
        id.current = made.id;
        return made.book;
      },
      from === undefined ? '에이전트를 추가했습니다.' : `「${from.name}」 에이전트를 복제했습니다.`,
    );
    setOpen({ kind: 'agent', id: id.current });
  };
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
  const hands: Hands = { book, change, say, open, setOpen, drag, setDrag };
  const agent = open?.kind === 'agent' ? agentOf(book, open.id) : undefined;
  const team = open?.kind === 'lead' ? book.teams.find((t) => t.id === open.team) : undefined;
  const lead = team === undefined || team.lead === null ? undefined : agentOf(book, team.lead);
  const close = (): void => setOpen(null);
  return (
    <div className={`agents ${agent !== undefined || lead !== undefined ? 'with-drawer' : ''}`}>
      <Pool hands={hands} onAdd={() => clone()} />
      <Board hands={hands} />
      {agent !== undefined ? (
        <AgentPanel key={agent.id} a={agent} book={book} harness={harness} change={change} onClone={() => clone(agent)} onClose={close} />
      ) : team !== undefined && lead !== undefined ? (
        <LeaderPanel
          key={team.id}
          t={team}
          lead={lead}
          book={book}
          change={change}
          onAgent={() => setOpen({ kind: 'agent', id: lead.id })}
          onClose={close}
        />
      ) : null}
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

/** 목록과 팀이 함께 쓰는 것 */
interface Hands {
  readonly book: TeamBook;
  readonly change: Change;
  readonly say: (text: string) => void;
  readonly open: Open;
  readonly setOpen: (open: Open) => void;
  /** 끌고 있는 에이전트 */
  readonly drag: string | null;
  readonly setDrag: (id: string | null) => void;
}

interface GrabProps {
  readonly a: AgentSpec;
  readonly hands: Hands;
  readonly className: string;
  readonly children: ReactNode;
}

/** 누르면 설정이 열리고 끌 수 있는 에이전트. Firefox 는 button 을 끌지 못해 div 로 둔다. */
function Grab({ a, hands: { open, setOpen, setDrag }, className, children }: GrabProps) {
  const show = (): void => setOpen({ kind: 'agent', id: a.id });
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      className={`${className} ${open?.kind === 'agent' && open.id === a.id ? 'on' : ''}`}
      title={a.summary}
      onClick={show}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          show();
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', a.name);
        e.dataTransfer.effectAllowed = 'copy';
        setDrag(a.id);
      }}
      onDragEnd={() => setDrag(null)}
    >
      {children}
    </div>
  );
}

function Pool({ hands, onAdd }: { readonly hands: Hands; readonly onAdd: () => void }) {
  const [query, setQuery] = useState('');
  const mine = findAgents(hands.book.agents, query);
  const base = findAgents(BUILTIN_AGENTS, query);
  const list = (title: string, agents: readonly AgentSpec[]) =>
    agents.length === 0 ? null : (
      <>
        <h3>{title}</h3>
        {agents.map((a) => (
          <Grab key={a.id} a={a} hands={hands} className="pa">
            <Face a={a} size="sm" />
            <span className="b">
              <b>{a.name}</b>
              <span className="m">
                {brain(a)}
                {a.skills.length === 0 ? '' : `, 스킬 ${a.skills.length}개`}
              </span>
            </span>
          </Grab>
        ))}
      </>
    );
  return (
    <section className="pool" aria-label="에이전트">
      <header>
        <h2>에이전트</h2>
        <button type="button" className="btn sm" onClick={onAdd}>
          에이전트 추가
        </button>
      </header>
      <input
        className="in"
        type="search"
        aria-label="에이전트 찾기"
        placeholder="이름이나 스킬로 찾기"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="ls">
        {list('내 에이전트', mine)}
        {list('기본 에이전트', base)}
        {mine.length + base.length === 0 ? <p className="m">검색 결과가 없습니다.</p> : null}
      </div>
    </section>
  );
}

function Board({ hands }: { readonly hands: Hands }) {
  const { book, change, setOpen } = hands;
  const add = (): void => {
    change((b) => addTeam(b).book, '팀을 추가했습니다.');
    setOpen(null);
  };
  return (
    <section className="board" aria-label="팀">
      <header>
        <div>
          <h2>팀</h2>
          <p className="m">에이전트를 끌어 팀에 놓으세요. 지금은 팀을 만들어 두는 단계이며, 플랫폼의 작업에는 아직 사용되지 않습니다.</p>
        </div>
        {missingStarters(book).length === 0 ? null : (
          <button type="button" className="btn sm" onClick={() => change(restoreStarters, '기본 팀을 다시 추가했습니다.')}>
            기본 팀 다시 추가
          </button>
        )}
        <button type="button" className="btn sm primary" onClick={add}>
          팀 추가
        </button>
      </header>
      <div className="teams">
        {book.teams.map((t) => (
          <Team key={t.id} t={t} hands={hands} />
        ))}
        <button type="button" className="new-team" onClick={add}>
          <Icon d={PLUS_ICON} size={22} />팀 추가
        </button>
      </div>
    </section>
  );
}

function Team({ t, hands }: { readonly t: TeamSpec; readonly hands: Hands }) {
  const { book, change, say, open, setOpen, drag, setDrag } = hands;
  const [over, setOver] = useState<'team' | 'lead' | null>(null);
  const lead = t.lead === null ? undefined : agentOf(book, t.lead);

  const drop = (asLead: boolean): void => {
    const a = drag === null ? undefined : agentOf(book, drag);
    setDrag(null);
    setOver(null);
    if (a === undefined) {
      return;
    }
    if (asLead && canLead(book, a.id)) {
      change((b) => makeLead(b, t.id, a.id), t.lead === a.id ? undefined : `「${t.name}」의 리더를 변경했습니다.`);
    } else if (inTeam(t, a.id)) {
      say(asLead ? '검증 에이전트는 리더가 될 수 없습니다.' : `이미 「${t.name}」에 있습니다.`);
    } else if (t.members.length >= TEAM_LIMITS.members) {
      say(`팀원은 ${TEAM_LIMITS.members}명까지 추가할 수 있습니다.`);
    } else {
      change(
        (b) => join(b, t.id, a.id),
        asLead ? '검증 에이전트는 리더가 될 수 없어 팀원으로 추가했습니다.' : `「${t.name}」에 추가했습니다.`,
      );
    }
  };
  const zone = (where: 'team' | 'lead') => ({
    onDragOver: (e: DragEvent) => {
      if (drag !== null) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setOver(where);
      }
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      drop(where === 'lead');
    },
  });
  const on = drag === null ? null : over;
  return (
    <article
      className={`team ${on === 'team' ? 'can' : ''}`}
      aria-label={t.name}
      {...zone('team')}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOver(null);
        }
      }}
    >
      <header>
        <Draft
          className="ttl"
          label="팀 이름"
          value={t.name}
          max={TEAM_LIMITS.name}
          required
          onSave={(name) => change((b) => editTeam(b, t.id, { name }))}
        />
        {lead === undefined || verified(book, t) ? null : (
          <span className="m" title="결과를 확인할 검증 에이전트가 없습니다.">
            검증 없음
          </span>
        )}
        <button
          type="button"
          className="plain quiet"
          aria-label={`${t.name} 삭제`}
          onClick={() => change((b) => removeTeam(b, t.id), '팀을 삭제했습니다.')}
        >
          <Icon d={TRASH_ICON} size={16} />
        </button>
      </header>
      {lead === undefined ? (
        <div className={`lead none ${on === 'lead' ? 'can' : ''}`} {...zone('lead')}>
          <span className="face lg" />
          <span className="m">리더를 끌어 놓으세요</span>
        </div>
      ) : (
        <button
          type="button"
          className={`lead ${on === 'lead' ? 'can' : ''} ${open?.kind === 'lead' && open.team === t.id ? 'on' : ''}`}
          onClick={() => setOpen({ kind: 'lead', team: t.id })}
          {...zone('lead')}
        >
          <Face a={lead} size="lg" />
          <span className="b">
            <b>
              {lead.name} <span className="m">리더</span>
            </b>
            <span className="style">{styleLine(t.style)}</span>
          </span>
        </button>
      )}
      <div className="mem">
        {t.members.map((id) => {
          const a = agentOf(book, id)!;
          return (
            <div key={id} className="tw">
              <Grab a={a} hands={hands} className="tl">
                <Face a={a} size="md" />
                <b>{a.name}</b>
                <small>{brain(a)}</small>
              </Grab>
              <button
                type="button"
                className="rm quiet"
                aria-label={`${t.name}에서 ${a.name} 제외`}
                onClick={() => change((b) => leave(b, t.id, id), `「${t.name}」에서 제외했습니다.`)}
              >
                <Icon d={CLOSE_ICON} size={10} />
              </button>
            </div>
          );
        })}
        {t.members.length === 0 ? (
          <p className="drop-here">{lead === undefined ? '에이전트를 끌어 놓으세요' : '리더가 혼자 진행합니다'}</p>
        ) : null}
      </div>
    </article>
  );
}
