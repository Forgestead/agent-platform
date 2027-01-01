import type { TeamSpec, TeamSpot } from '@forgestead/agent-core/api/teams.ts';

/** 팀이 놓이는 자리와 팀 안의 자리. 모두 px 이고, 팀 안의 자리는 그 팀의 왼쪽 위에서 잰다. */
export const TEAM_W = 404;
export const LEAD_AT: TeamSpot = { x: 202, y: 142 };
const EDGE = 12;
const MAX_STEP = 464;
const ROW = 326;
/** 줄이 딱 맞지 않게 열마다 조금씩 내린다. */
const DROP = [0, 18, 34] as const;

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
    return { x: LEAD_AT.x + Math.cos(rad) * 150, y: LEAD_AT.y + Math.sin(rad) * 114 };
  });
  const rest = Array.from({ length: Math.max(0, count - RING) }, (_, i) => ({
    x: 82 + (i % PER_ROW) * 80,
    y: 346 + Math.floor(i / PER_ROW) * 88,
  }));
  return [...ring, ...rest];
}

export function teamHeight(count: number): number {
  return count <= RING ? 316 : 346 + Math.ceil((count - RING) / PER_ROW) * 88;
}

type Placed = TeamSpot & { readonly h: number };
const overlaps = (a: Placed, b: Placed): boolean => Math.abs(a.x - b.x) < TEAM_W - 14 && a.y < b.y + b.h - 16 && b.y < a.y + a.h - 16;

/** 사람이 옮긴 팀은 그 자리에, 나머지는 빈자리에 차례로 놓는다. 한 줄에 하나만 들어가는 좁은 화면에서는 옮긴 자리를 쓰지 않는다. */
export function placeTeams(teams: readonly Pick<TeamSpec, 'id' | 'at' | 'members'>[], width: number): ReadonlyMap<string, TeamSpot> {
  const cols = columns(width);
  const step = cols === 1 ? 0 : Math.min(MAX_STEP, (width - EDGE * 2 - TEAM_W) / (cols - 1));
  const left = Math.max(0, (width - TEAM_W - step * (cols - 1)) / 2);
  const placed = new Map<string, Placed>();
  const waiting = teams.filter((t) => {
    if (t.at !== null && cols > 1) {
      placed.set(t.id, { ...t.at, h: teamHeight(t.members.length) });
      return false;
    }
    return true;
  });
  for (const t of waiting) {
    const h = teamHeight(t.members.length);
    let spot: Placed;
    let i = 0;
    do {
      const row = Math.floor(i / cols);
      const col = i % cols;
      const aside = cols > 1 && row % 2 === 1 ? Math.min(32, left) : 0;
      spot = { x: Math.round(left + step * col + aside), y: row * ROW + (cols > 1 ? DROP[col % DROP.length]! : 0), h };
      i++;
    } while ([...placed.values()].some((p) => overlaps(p, spot)));
    placed.set(t.id, spot);
  }
  return new Map([...placed].map(([id, { x, y }]) => [id, { x, y }]));
}

export function columns(width: number): number {
  return Math.max(1, Math.floor((width - EDGE) / (TEAM_W + EDGE)));
}
