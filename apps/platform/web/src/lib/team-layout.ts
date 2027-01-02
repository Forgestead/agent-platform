import { TEAM_LIMITS, type TeamBook, type TeamSpec, type TeamSpot } from '@forgestead/agent-core/api/teams.ts';

/** 팀과 구역이 놓이는 자리와 팀 안의 자리. 모두 px 이고, 팀 안의 자리는 그 팀의 왼쪽 위에서 잰다. */
export const TEAM_W = 320;
export const LEAD_AT: TeamSpot = { x: 160, y: 112 };
/** 구역의 선과 안의 팀 사이 */
const PAD = 26;
/** 자동 정렬이 구역과 팀 사이에 두는 거리 */
const GAP = 44;
/** 구역 이름이 들어갈 만큼 위아래로 더 둔다. */
const LABEL = 46;
const EMPTY_ZONE = { w: 380, h: 290 };
const COLUMN = 340;
/** 자동 정렬이 맞추는 가로와 세로의 비율 */
const RATIO = 2;

/** 리더를 도는 선 위의 각도(아래가 90도). 팀원 수마다 이름이 겹치지 않는 값 */
const ANGLES: readonly (readonly number[])[] = [
  [],
  [90],
  [138, 42],
  [166, 90, 14],
  [172, 118, 62, 8],
  [180, 134, 90, 46, 0],
  [194, 150, 110, 70, 30, -14],
  [200, 160, 124, 90, 56, 20, -20],
];
const RING = ANGLES.length - 1;
const PER_ROW = 4;

/** 팀원이 서는 자리. 일곱을 넘으면 아래에 줄을 더한다. */
export function seats(count: number): readonly TeamSpot[] {
  const ring = ANGLES[Math.min(count, RING)]!.map((deg) => {
    const rad = (deg * Math.PI) / 180;
    return { x: LEAD_AT.x + Math.cos(rad) * 122, y: LEAD_AT.y + Math.sin(rad) * 92 };
  });
  const rest = Array.from({ length: Math.max(0, count - RING) }, (_, i) => ({
    x: 52 + (i % PER_ROW) * 72,
    y: 282 + Math.floor(i / PER_ROW) * 70,
  }));
  return [...ring, ...rest];
}

export function teamHeight(count: number): number {
  return count <= RING ? 256 : 280 + Math.ceil((count - RING) / PER_ROW) * 70;
}

export interface Box extends TeamSpot {
  readonly w: number;
  readonly h: number;
}
/** 지금 보이는 자리 */
export interface Space {
  readonly teams: ReadonlyMap<string, Box>;
  readonly zones: ReadonlyMap<string, Box>;
}

const teamBox = (t: TeamSpec, at: TeamSpot): Box => ({ x: at.x, y: at.y, w: TEAM_W, h: teamHeight(t.members.length) });
const near = (a: Box, b: Box, gap = 0): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** 여럿을 모두 담는 네모. 없으면 null */
export function around(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) {
    return null;
  }
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** 구역은 안의 팀을 감싼다. 비었으면 정해 둔 크기로 제자리에 있다. */
function zoneBox(at: TeamSpot, inside: readonly Box[]): Box {
  const all = around(inside);
  return all === null ? { x: at.x, y: at.y, ...EMPTY_ZONE } : { x: all.x - PAD, y: all.y - PAD, w: all.w + PAD * 2, h: all.h + PAD * 2 };
}

/** 사람이 둔 자리는 그대로, 자리가 없는 것은 빈 곳에 놓는다. 아무것도 둔 적이 없으면 보기 좋게 늘어놓는다. */
export function layout(book: TeamBook): Space {
  if ([...book.teams, ...book.zones].every((x) => x.at === null)) {
    return arrange(book);
  }
  const teams = new Map<string, Box>();
  for (const t of book.teams) {
    if (t.at !== null) {
      teams.set(t.id, teamBox(t, t.at));
    }
  }
  const zones = (): Map<string, Box> =>
    new Map(
      book.zones.flatMap((z) => {
        const inside = book.teams.filter((t) => t.zone === z.id).flatMap((t) => teams.get(t.id) ?? []);
        return z.at === null && inside.length === 0 ? [] : [[z.id, zoneBox(z.at ?? { x: 0, y: 0 }, inside)] as const];
      }),
    );
  for (const t of book.teams) {
    if (!teams.has(t.id)) {
      const spot = freeSpot({ teams, zones: zones() }, teamBox(t, { x: 0, y: 0 }), null, t.zone);
      teams.set(t.id, teamBox(t, spot));
    }
  }
  const placed = zones();
  for (const z of book.zones) {
    if (!placed.has(z.id)) {
      const at = freeSpot({ teams, zones: placed }, { ...EMPTY_ZONE, x: 0, y: 0 }, null, null);
      placed.set(z.id, { ...EMPTY_ZONE, ...at });
    }
  }
  return { teams, zones: placed };
}

const RINGS = 60;
const RING_STEP = 56;

/**
 * 가까운 빈자리. `from` 이 없으면 구역 안에서는 그 구역, 밖에서는 처음에서 찾는다.
 * 구역 안에 둘 때는 다른 팀만 피하고, 밖에 둘 때는 구역도 피한다.
 */
export function freeSpot(space: Space, size: Box, from: TeamSpot | null, zone: string | null, skip: string | null = null): TeamSpot {
  const home = zone === null ? undefined : space.zones.get(zone);
  const o = from ?? (home === undefined ? { x: 0, y: 0 } : { x: home.x + PAD, y: home.y + PAD });
  const others = [
    ...[...space.teams].filter(([id]) => id !== skip).map(([, b]) => b),
    ...(zone === null ? [...space.zones].filter(([id]) => id !== skip).map(([, b]) => b) : []),
  ];
  const gap = zone === null ? 30 : 4;
  for (let ring = 0; ring < RINGS; ring++) {
    for (let i = 0; i < (ring === 0 ? 1 : 16); i++) {
      const turn = (i * Math.PI) / 8;
      const at = { x: Math.round(o.x + Math.cos(turn) * ring * RING_STEP), y: Math.round(o.y + Math.sin(turn) * ring * RING_STEP) };
      if (!others.some((b) => near({ ...size, ...at }, b, gap))) {
        return at;
      }
    }
  }
  return o;
}

/** 구역 안을 먼저 정리하고, 구역과 구역 밖의 팀을 {@link RATIO} 에 가깝게 빈틈없이 놓는다. */
function arrange(book: TeamBook): Space {
  const local = new Map<string, TeamSpot>();
  const zones = book.zones.map((z) => {
    const inside = book.teams.filter((t) => t.zone === z.id);
    const cols = inside.length < 3 ? Math.max(1, inside.length) : inside.length < 7 ? 2 : 3;
    // 줄이 딱 맞지 않게 열마다 조금씩 내린다.
    const next = Array.from({ length: cols }, (_, c) => PAD + c * 16);
    for (const [i, t] of inside.entries()) {
      const c = i % cols;
      local.set(t.id, { x: PAD + c * COLUMN, y: next[c]! });
      next[c]! += teamHeight(t.members.length) + 14;
    }
    const all = around(inside.map((t) => teamBox(t, local.get(t.id)!)));
    return { id: z.id, ...(all === null ? EMPTY_ZONE : { w: all.w + PAD * 2, h: all.h + PAD * 2 }) };
  });
  const loose = book.teams.filter((t) => t.zone === null).map((t) => ({ id: t.id, w: TEAM_W, h: teamHeight(t.members.length) }));
  const put: (Box & { readonly id: string })[] = [];
  for (const item of [...zones.sort((a, b) => b.w * b.h - a.w * a.h), ...loose]) {
    const corners = put.flatMap((p) => [
      { x: p.x + p.w + GAP, y: p.y },
      { x: p.x, y: p.y + p.h + GAP },
      { x: p.x + p.w + GAP, y: 0 },
      { x: 0, y: p.y + p.h + GAP },
    ]);
    const fits = (corners.length === 0 ? [{ x: 0, y: 0 }] : corners)
      .map((at) => ({ ...item, ...at }))
      .filter((b) => !put.some((p) => near(b, p, GAP - 1)));
    const cost = (b: Box): number => {
      const all = around([...put, b])!;
      return Math.max(all.w, all.h * RATIO) + (b.x + b.y * RATIO) / 1000;
    };
    put.push(fits.reduce((best, b) => (cost(b) < cost(best) ? b : best)));
  }
  const at = new Map(put.map((p) => [p.id, p]));
  const teams = new Map(
    book.teams.map((t) => {
      const home = at.get(t.zone ?? t.id)!;
      const inner = local.get(t.id) ?? { x: 0, y: 0 };
      return [t.id, teamBox(t, { x: home.x + inner.x, y: home.y + inner.y })] as const;
    }),
  );
  return { teams, zones: new Map(book.zones.map((z) => [z.id, at.get(z.id)!])) };
}

const clamp = (n: number): number => Math.round(Math.min(TEAM_LIMITS.spot, Math.max(-TEAM_LIMITS.spot, n)));
const spotOf = (b: TeamSpot): TeamSpot => ({ x: clamp(b.x), y: clamp(b.y) });

/** 지금 보이는 자리를 모두 적는다. 하나를 옮겼다고 나머지가 움직이지 않게. */
export function freeze(book: TeamBook, space: Space): TeamBook {
  return {
    ...book,
    teams: book.teams.map((t) => ({ ...t, at: spotOf(space.teams.get(t.id)!) })),
    zones: book.zones.map((z) => ({ ...z, at: spotOf(space.zones.get(z.id)!) })),
  };
}

/** 겹치지 않을 때까지 가장 짧은 쪽으로 비키는 거리 */
function away(b: Box, from: Box, gap: number): TeamSpot {
  const ways = [
    { x: from.x + from.w + gap - b.x, y: 0 },
    { x: from.x - gap - b.w - b.x, y: 0 },
    { x: 0, y: from.y + from.h + gap + LABEL - b.y },
    { x: 0, y: from.y - gap - LABEL - b.h - b.y },
  ];
  return ways.reduce((best, w) => (Math.abs(w.x + w.y) < Math.abs(best.x + best.y) ? w : best));
}

const shiftBox = (b: TeamSpot, by: TeamSpot): TeamSpot => spotOf({ x: b.x + by.x, y: b.y + by.y });

/** 구역이 커지거나 옮겨져 닿은 다른 구역과 구역 밖의 팀을 비키게 한다. 자리가 모두 적힌 것을 받는다. */
function makeRoom(book: TeamBook, zone: string): TeamBook {
  let next = book;
  const done = new Set([zone]);
  const waiting = [zone];
  for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
    const from = layout(next).zones.get(id)!;
    const now = layout(next);
    for (const z of next.zones) {
      const b = now.zones.get(z.id)!;
      if (!done.has(z.id) && near(b, from, 16)) {
        const by = away(b, from, 40);
        next = slideZone(next, z.id, by);
        done.add(z.id);
        waiting.push(z.id);
      }
    }
    next = {
      ...next,
      teams: next.teams.map((t) => {
        const b = now.teams.get(t.id)!;
        return t.zone === null && near(b, from, 8) ? { ...t, at: shiftBox(b, away(b, from, 24)) } : t;
      }),
    };
  }
  return next;
}

/** 구역을 안의 팀과 함께 민다. */
function slideZone(book: TeamBook, id: string, by: TeamSpot): TeamBook {
  return {
    ...book,
    zones: book.zones.map((z) => (z.id === id ? { ...z, at: shiftBox(z.at!, by) } : z)),
    teams: book.teams.map((t) => (t.zone === id ? { ...t, at: shiftBox(t.at!, by) } : t)),
  };
}

/** 구역을 옮긴다. 안의 팀이 함께 움직인다. */
export function moveZone(book: TeamBook, id: string, by: TeamSpot): TeamBook {
  return makeRoom(slideZone(freeze(book, layout(book)), id, by), id);
}

/** 이만큼 덮으면 다른 팀 위에 놓은 것으로 본다. */
const COVER = { x: 262, y: 190 };

/** 팀을 구역(또는 구역 밖)에 놓는다. 다른 팀을 덮으면 가까운 빈자리로, 구역에 걸치면 구역 밖으로 비킨다. */
export function dropTeam(book: TeamBook, id: string, at: TeamSpot, zone: string | null): TeamBook {
  const before = layout(book);
  const fixed = freeze(book, before);
  const t = book.teams.find((x) => x.id === id)!;
  const box = teamBox(t, at);
  const covers = book.teams.some((o) => {
    const b = before.teams.get(o.id)!;
    return o.id !== id && o.zone === zone && Math.abs(b.x - at.x) < COVER.x && Math.abs(b.y - at.y) < COVER.y;
  });
  let spot: TeamSpot = at;
  const put = (): TeamBook => ({
    ...fixed,
    teams: fixed.teams.map((x) => (x.id === id ? { ...x, zone, at: spotOf(spot) } : x)),
  });
  // 나가고 난 구역은 줄어 있으므로, 옮긴 뒤의 구역을 피한다.
  const zones = layout(put()).zones;
  if (covers) {
    spot = freeSpot({ teams: before.teams, zones }, box, at, zone, id);
  } else if (zone === null) {
    for (const b of zones.values()) {
      const mine = { ...box, ...spot };
      if (near(mine, b, 8)) {
        const by = away(mine, b, 24);
        spot = { x: spot.x + by.x, y: spot.y + by.y };
      }
    }
  }
  return zone === null ? put() : makeRoom(put(), zone);
}

/** 새로 놓을 자리를 찾을 때의 크기 */
export const ZONE_SIZE: Box = { x: 0, y: 0, ...EMPTY_ZONE };
export const TEAM_SIZE: Box = { x: 0, y: 0, w: TEAM_W, h: teamHeight(0) };
