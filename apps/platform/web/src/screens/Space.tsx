import { TEAM_LIMITS, type TeamSpec, type TeamSpot, ZONE_TONES, type ZoneSpec, type ZoneTone } from '@forgestead/agent-core/api/teams.ts';
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

import { addZone, canLead, editZone, missingStarters, removeZone, restoreStarters, teamLine, tidyTeams } from '../lib/agents.ts';
import { around, type Box, dropTeam, layout, moveZone, type Space as Spots, ZONE_SIZE } from '../lib/team-layout.ts';
import type { CameraControl } from '../lib/use-camera.ts';
import { PLUS_ICON } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import type { Hands } from './Agents.tsx';
import { Cluster, teamField, tint } from './Cluster.tsx';

const MINUS_ICON = 'M5 12h14';
const ZONE_ICON = 'M8 4H5a1 1 0 0 0-1 1v3M16 4h3a1 1 0 0 1 1 1v3M8 20H5a1 1 0 0 1-1-1v-3M16 20h3a1 1 0 0 0 1-1v-3';
const TIDY_ICON = 'M4 4h7v7H4zM15 4h5v7h-5zM4 15h7v5H4zM15 15h5v5h-5z';

const TONE_LABEL: Readonly<Record<ZoneTone, string>> = {
  dev: '파랑',
  analyze: '주황',
  search: '청록',
  design: '보라',
  write: '분홍',
  lead: '회색',
};
/** 이보다 작게 보면 팀원의 이름을 읽을 수 없어 팀 이름만 키워 보인다. */
const FAR_ZOOM = 0.6;
const DOT_PX = 30;
const POP = { w: 264, h: 190 };

/** 끌고 있는 팀이나 구역과 움직인 거리. `zone` 은 팀을 놓을 구역 */
interface Moving {
  readonly kind: 'team' | 'zone';
  readonly id: string;
  readonly by: TeamSpot;
  readonly zone: string | null;
}

interface Props {
  readonly hands: Hands;
  readonly space: Spots;
  readonly camera: CameraControl;
  readonly stage: (el: HTMLElement | null) => void;
  /** 방금 저장한 팀. 보이는 곳까지 움직인다. */
  readonly saved: { readonly id: string } | null;
}

/** 팀이 놓인 넓은 공간. 빈 곳을 끌면 화면이, 팀과 구역을 끌면 그것이 움직인다. */
export function Space({ hands, space, camera, stage, saved }: Props) {
  const { book, change, grab } = hands;
  const { cam } = camera;
  const [moving, setMoving] = useState<Moving | null>(null);
  const [panning, setPanning] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const pinch = usePinch(camera, hands.cancel);
  const seen = useRef(saved);
  useEffect(() => {
    const box = saved === null ? undefined : space.teams.get(saved.id);
    if (seen.current !== saved && box !== undefined) {
      seen.current = saved;
      camera.see(box);
    }
  });

  const pan = (e: ReactPointerEvent): void => {
    setEditing(null);
    if (e.button === 1) {
      e.preventDefault();
    }
    const from = camera.current();
    grab(e, {
      onMove: (_, dx, dy) => {
        setPanning(true);
        camera.panTo({ x: from.x + dx, y: from.y + dy });
      },
      onEnd: () => setPanning(false),
    });
  };

  const zoneAt = (p: TeamSpot): string | null =>
    [...space.zones].find(([, b]) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h)?.[0] ?? null;

  const move = (e: ReactPointerEvent, kind: Moving['kind'], id: string): void => {
    if (e.button !== 0) {
      return;
    }
    const from = camera.point(e);
    const now = (at: PointerEvent): Moving => {
      const p = camera.point(at);
      return { kind, id, by: { x: p.x - from.x, y: p.y - from.y }, zone: kind === 'team' ? zoneAt(p) : null };
    };
    grab(e, {
      onMove: (at) => {
        setEditing(null);
        const show = (): void => setMoving(now(at));
        camera.follow(at, show);
        show();
      },
      onEnd: (at) => {
        camera.settle();
        setMoving(null);
        if (at !== null) {
          put(now(at));
        }
      },
    });
  };
  const put = ({ kind, id, by, zone }: Moving): void => {
    if (kind === 'zone') {
      change((b) => moveZone(b, id, by), '구역을 옮겼습니다.');
      return;
    }
    const was = book.teams.find((t) => t.id === id)!.zone;
    const box = space.teams.get(id)!;
    const name = (z: string | null): string => book.zones.find((x) => x.id === z)?.name ?? '';
    const at = { x: box.x + by.x, y: box.y + by.y };
    change(
      (b) => dropTeam(b, id, at, zone),
      zone === was ? '팀을 옮겼습니다.' : zone === null ? `「${name(was)}」에서 제외했습니다.` : `「${name(zone)}」에 추가했습니다.`,
    );
    // 겹치지 않게 비켜난 팀은 어디로 갔는지 보이게 한다.
    const placed = layout(dropTeam(book, id, at, zone)).teams.get(id)!;
    if (Math.hypot(placed.x - at.x, placed.y - at.y) > 1) {
      camera.see(placed);
    }
  };

  const shifted = (id: string, zone: string | null, b: Box): Box =>
    moving !== null && (moving.id === id || (moving.kind === 'zone' && moving.id === zone))
      ? { ...b, x: b.x + moving.by.x, y: b.y + moving.by.y }
      : b;
  const isMoving = (id: string, zone: string | null): boolean => moving !== null && (moving.id === id || moving.id === zone);

  const newZone = (): void => {
    const made = addZone(book, camera.middle(ZONE_SIZE));
    change(() => made.book, '구역을 추가했습니다.');
    setEditing(made.id);
    camera.see(layout(made.book).zones.get(made.id)!);
  };
  const tidy = (): void => {
    const next = tidyTeams(book);
    const spots = layout(next);
    change(() => next, '팀을 정렬했습니다.');
    camera.fitTo(around([...spots.teams.values(), ...spots.zones.values()]), true);
  };
  const fit = (): void => camera.fitTo(around([...space.teams.values(), ...space.zones.values()]), true);

  const edited = book.zones.find((z) => z.id === editing);
  const dot = DOT_PX * cam.z * (cam.z < 0.5 ? 2 : 1);
  const label = (b: Box): TeamSpot => ({ x: (b.x + 22) * cam.z + cam.x, y: b.y * cam.z + cam.y });
  return (
    <section
      ref={stage}
      className={`space ${camera.flying ? 'fly' : ''} ${panning ? 'pan' : ''} ${cam.z < FAR_ZOOM ? 'far' : ''}`}
      aria-label="팀"
      style={{ backgroundSize: `${dot}px ${dot}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }}
      onPointerDownCapture={pinch}
      onPointerDown={pan}
      onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
    >
      <div
        className="world"
        style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`, '--u': Math.max(1, 0.8 / cam.z) } as CSSProperties}
      >
        {book.zones.map((z) => {
          const b = shifted(z.id, null, space.zones.get(z.id)!);
          return (
            <div
              key={z.id}
              className={`zone ${isMoving(z.id, null) ? 'moving' : ''} ${moving?.zone === z.id ? 'can' : ''}`}
              data-zone={z.id}
              style={{ ...tint(z.tone), left: b.x, top: b.y, width: b.w, height: b.h }}
              onPointerDown={(e) => e.button === 0 && move(e, 'zone', z.id)}
            >
              {book.teams.some((t) => t.zone === z.id) ? null : <p className="m">팀을 끌어 넣으세요</p>}
            </div>
          );
        })}
        {book.teams.map((t) => {
          const box = space.teams.get(t.id)!;
          return (
            <Team
              key={t.id}
              t={t}
              at={shifted(t.id, t.zone, box)}
              hands={hands}
              moving={isMoving(t.id, t.zone)}
              onGrab={(e) => move(e, 'team', t.id)}
              onFocus={() => camera.see(box)}
            />
          );
        })}
      </div>
      {book.zones.map((z) => {
        const at = label(shifted(z.id, null, space.zones.get(z.id)!));
        const count = book.teams.filter((t) => t.zone === z.id).length;
        return (
          <button
            key={z.id}
            type="button"
            className={`zone-name ${z.id === editing ? 'on' : ''} ${isMoving(z.id, null) ? 'moving' : ''}`}
            aria-label={`${z.name} 구역 설정`}
            aria-expanded={z.id === editing}
            style={{ ...tint(z.tone), left: at.x, top: at.y - 33 }}
            onPointerDown={(e) => move(e, 'zone', z.id)}
            onClick={() => hands.dragged() || setEditing(z.id === editing ? null : z.id)}
          >
            <i />
            <b>{z.name}</b>
            {count === 0 ? null : <span>팀 {count}개</span>}
          </button>
        );
      })}
      {edited === undefined ? null : (
        <ZonePop key={edited.id} zone={edited} hands={hands} at={label(space.zones.get(edited.id)!)} onClose={() => setEditing(null)} />
      )}
      <div className="space-tip">
        <p className="m">플랫폼의 작업에는 아직 사용되지 않습니다.</p>
        {missingStarters(book).length === 0 ? null : (
          <button
            type="button"
            className="btn sm"
            onPointerDown={stop}
            onClick={() => change(restoreStarters, '기본 팀을 다시 추가했습니다.')}
          >
            기본 팀 다시 추가
          </button>
        )}
      </div>
      {book.teams.length + book.zones.length === 0 ? <p className="m no-team">아직 팀이 없습니다. 아래에서 팀을 추가하세요.</p> : null}
      <div className="bar tools" role="toolbar" aria-label="팀 도구" onPointerDown={stop}>
        <button type="button" className="primary" onClick={() => hands.show({ kind: 'team', id: null })}>
          <Icon d={PLUS_ICON} size={16} />팀 추가
        </button>
        <button type="button" onClick={newZone}>
          <Icon d={ZONE_ICON} size={16} />
          구역 추가
        </button>
        <button type="button" onClick={tidy}>
          <Icon d={TIDY_ICON} size={16} />
          자동 정렬
        </button>
      </div>
      <div className="bar zoom" role="toolbar" aria-label="화면 배율" onPointerDown={stop}>
        <button type="button" aria-label="축소" onClick={camera.zoomOut}>
          <Icon d={MINUS_ICON} size={16} />
        </button>
        <button type="button" className="pct" title="100%로 보기" onClick={() => camera.zoomTo(1)}>
          {Math.round(cam.z * 100)}%
        </button>
        <button type="button" aria-label="확대" onClick={camera.zoomIn}>
          <Icon d={PLUS_ICON} size={16} />
        </button>
        <i />
        <button type="button" onClick={fit}>
          전체 보기
        </button>
      </div>
    </section>
  );
}

const stop = (e: ReactPointerEvent): void => e.stopPropagation();

/** 두 손가락으로 확대하고 옮긴다. 두 번째 손가락이 닿으면 첫 손가락이 끌던 것은 그만둔다. */
function usePinch(camera: CameraControl, cancel: () => void): (e: ReactPointerEvent) => void {
  const fingers = useRef(new Map<number, { clientX: number; clientY: number }>());
  const events = useRef<AbortController | null>(null);
  useEffect(() => () => events.current?.abort(), []);
  return (e) => {
    if (e.pointerType !== 'touch') {
      return;
    }
    const on = fingers.current;
    on.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    if (on.size > 1) {
      e.stopPropagation();
      cancel();
    }
    if (events.current !== null) {
      return;
    }
    const done = new AbortController();
    events.current = done;
    const { signal } = done;
    const pair = () => {
      const [a, b] = [...on.values()];
      return a === undefined || b === undefined
        ? null
        : {
            clientX: (a.clientX + b.clientX) / 2,
            clientY: (a.clientY + b.clientY) / 2,
            gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
          };
    };
    addEventListener(
      'pointermove',
      (ev: PointerEvent) => {
        if (!on.has(ev.pointerId)) {
          return;
        }
        const was = pair();
        on.set(ev.pointerId, { clientX: ev.clientX, clientY: ev.clientY });
        const is = pair();
        if (was !== null && is !== null && was.gap > 0) {
          const { x, y, z } = camera.current();
          camera.panTo({ x: x + is.clientX - was.clientX, y: y + is.clientY - was.clientY });
          camera.zoomTo((z * is.gap) / was.gap, is);
        }
      },
      { signal },
    );
    const lift = (ev: PointerEvent): void => {
      on.delete(ev.pointerId);
      if (on.size === 0) {
        done.abort();
        events.current = null;
      }
    };
    addEventListener('pointerup', lift, { signal });
    addEventListener('pointercancel', lift, { signal });
  };
}

interface ZonePopProps {
  readonly zone: ZoneSpec;
  readonly hands: Hands;
  /** 구역 이름의 자리. 이 아래에 연다. */
  readonly at: TeamSpot;
  readonly onClose: () => void;
}

function ZonePop({ zone, hands: { change }, at, onClose }: ZonePopProps) {
  const [name, setName] = useState(zone.name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  const place = {
    left: `clamp(12px, ${at.x}px, calc(100% - ${POP.w + 12}px))`,
    top: `clamp(12px, ${at.y + 4}px, max(12px, calc(100% - ${POP.h}px)))`,
  };
  const remove = (): void => {
    onClose();
    change((b) => removeZone(b, zone.id), `「${zone.name}」 구역을 삭제했습니다.`);
  };
  return (
    <div className="zone-pop" role="dialog" aria-label="구역 설정" style={{ width: POP.w, ...place }} onPointerDown={stop}>
      <input
        ref={input}
        className="in"
        aria-label="구역 이름"
        placeholder="구역 이름을 입력하세요"
        maxLength={TEAM_LIMITS.name}
        value={name}
        onChange={(e) => {
          const next = e.target.value;
          setName(next);
          // 비운 채로는 저장하지 않는다. 앞의 이름이 남는다.
          if (next.trim() !== '') {
            change((b) => editZone(b, zone.id, { name: next.trim() }));
          }
        }}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && onClose()}
      />
      <div className="tones" role="group" aria-label="구역의 색">
        {ZONE_TONES.map((tone) => (
          <button
            key={tone}
            type="button"
            style={tint(tone)}
            aria-label={TONE_LABEL[tone]}
            aria-pressed={tone === zone.tone}
            onClick={() => change((b) => editZone(b, zone.id, { tone }))}
          />
        ))}
      </div>
      <footer>
        <button type="button" className="btn sm danger" title="안의 팀은 그대로 남습니다" onClick={remove}>
          구역 삭제
        </button>
        <button type="button" className="btn sm primary" onClick={onClose}>
          완료
        </button>
      </footer>
    </div>
  );
}

interface TeamProps {
  readonly t: TeamSpec;
  readonly at: TeamSpot;
  readonly hands: Hands;
  readonly moving: boolean;
  readonly onGrab: (e: ReactPointerEvent) => void;
  /** 키보드로 옮겨 왔을 때 */
  readonly onFocus: () => void;
}

function Team({ t, at, hands, moving, onGrab, onFocus }: TeamProps) {
  const { book, carry, take, show } = hands;
  const over = carry?.over?.team === t.id;
  const size =
    t.lead === null && t.members.length === 0 ? 'vacant' : t.members.length === 0 ? 'alone' : t.members.length === 1 ? 'duo' : '';
  const open = (): void => show({ kind: 'team', id: t.id });
  return (
    <article
      className={`tm ${size} ${over ? 'can' : ''} ${moving ? 'moving' : ''}`}
      data-team={t.id}
      aria-label={t.name}
      style={{ ...tint(teamField(book, t)), left: at.x, top: at.y }}
      onPointerDown={(e) => e.button === 0 && onGrab(e)}
      onFocus={(e) => e.target.matches(':focus-visible') && onFocus()}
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
        <Icon d={PLUS_ICON} size={16} />
      </button>
      {size === 'vacant' ? <p className="m hint">아래에서 에이전트를 끌어 올리세요</p> : null}
    </article>
  );
}

const SHAPES = 5;
/** 팀마다 조금 다른 둥근 모양. id 로 정해 다시 열어도 같다. */
const shape = (id: string): number => [...id].reduce((sum, c) => (sum * 7 + c.charCodeAt(0)) % 9973, 3) % SHAPES;
