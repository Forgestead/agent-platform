import '../styles/agents.css';

import type { HarnessView } from '@api/agents.ts';
import { type AgentSpec, TEAM_LIMITS, type TeamBook, type TeamSpot } from '@forgestead/agent-core/api/teams.ts';
import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useState } from 'react';

import { agentOf, canLead, inTeam, join, leave, makeLead, shift } from '../lib/agents.ts';
import { api } from '../lib/api.ts';
import { around, layout, LEAD_AT, TEAM_SIZE, TEAM_W } from '../lib/team-layout.ts';
import { type Change, useAgents } from '../lib/use-agents.ts';
import { useCamera } from '../lib/use-camera.ts';
import { useGrab } from '../lib/use-grab.ts';
import { Orb } from '../ui/orb.tsx';
import { AgentDialog } from './AgentDialog.tsx';
import { Dock } from './Dock.tsx';
import { Space } from './Space.tsx';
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
  const [saved, setSaved] = useState<{ readonly id: string } | null>(null);
  const { grab, dragged, cancel } = useGrab();
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const space = useMemo(() => (book === null ? null : layout(book)), [book]);
  const bounds = useMemo(() => (space === null ? null : around([...space.teams.values(), ...space.zones.values()])), [space]);
  const camera = useCamera(stage, bounds);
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
  if (book === null || space === null) {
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
    cancel,
    dragged,
    show,
    take: (e, a, from) => {
      if (e.button !== 0) {
        return;
      }
      grab(e, {
        onMove: (at) => {
          const show = (): void => setCarry({ a, from, x: at.clientX, y: at.clientY, over: targetAt(at) });
          camera.follow(at, show);
          show();
        },
        onEnd: (at) => {
          camera.settle();
          setCarry(null);
          const over = at === null ? null : targetAt(at);
          if (over !== null) {
            drop(book, change, say, a, from, over);
          }
        },
      });
    },
  };
  const agent = open?.kind === 'agent' && open.id !== null ? agentOf(book, open.id) : undefined;
  const team = open?.kind === 'team' && open.id !== null ? book.teams.find((t) => t.id === open.id) : undefined;
  const close = (): void => setOpen(null);
  return (
    <div className={`agents ${carry === null ? '' : 'carrying'}`}>
      <Space hands={hands} space={space} camera={camera} stage={setStage} saved={saved} />
      <Dock hands={hands} />
      {open?.kind === 'agent' && (open.id === null || agent !== undefined) ? (
        <AgentDialog key={open.id} book={book} agent={agent ?? null} harness={harness} change={change} onClose={close} />
      ) : open?.kind === 'team' && (open.id === null || team !== undefined) ? (
        <TeamDialog
          key={open.id}
          book={book}
          team={team ?? null}
          change={change}
          near={() => camera.middle(TEAM_SIZE)}
          onClose={close}
          onSaved={(id) => setSaved({ id })}
        />
      ) : null}
      {carry === null ? null : (
        <div className="ghost" style={{ left: carry.x, top: carry.y }}>
          <Orb a={carry.a} size={46} />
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
export interface Hands {
  readonly book: TeamBook;
  readonly change: Change;
  readonly carry: Carry | null;
  readonly grab: ReturnType<typeof useGrab>['grab'];
  readonly cancel: () => void;
  readonly dragged: () => boolean;
  readonly take: (e: ReactPointerEvent, a: AgentSpec, from: string | null) => void;
  readonly show: (open: Open) => void;
}

const LEAD_REACH_PX = 40;

function targetAt({ clientX: x, clientY: y }: PointerEvent): Target | null {
  const el = document.elementFromPoint(x, y);
  const team = el?.closest<HTMLElement>('[data-team]');
  if (team === null || team === undefined) {
    return el?.closest('.space, .dock') ? { team: null, lead: false } : null;
  }
  const box = team.getBoundingClientRect();
  const zoom = box.width / TEAM_W;
  return {
    team: team.dataset.team!,
    lead: Math.hypot((x - box.left) / zoom - LEAD_AT.x, (y - box.top) / zoom - LEAD_AT.y) < LEAD_REACH_PX,
  };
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
