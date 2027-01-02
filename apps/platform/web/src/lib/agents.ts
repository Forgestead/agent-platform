import {
  type AgentEffort,
  type AgentSpec,
  DEFAULT_STYLE,
  FIELDS,
  isBuiltin,
  TEAM_LIMITS,
  type TeamBook,
  type TeamSpec,
  type TeamSpot,
  type TeamStyle,
  ZONE_TONES,
  type ZoneSpec,
} from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';

import { dropTeam, freeSpot, freeze, layout, TEAM_W, teamHeight, ZONE_SIZE } from './team-layout.ts';

/** 에이전트와 팀을 바꾸는 규칙. 모두 새 값을 돌려주고 앞의 값은 그대로 둔다(되돌리기가 앞의 값을 다시 저장한다). */

export const EFFORT_LABEL: Readonly<Record<AgentEffort, string>> = { low: '낮음', medium: '보통', high: '높음' };

interface Trait<K extends keyof TeamStyle> {
  readonly key: K;
  readonly label: string;
  /** 고르는 이름과, 리더가 그렇게 하겠다고 말하는 글 */
  readonly options: readonly { readonly id: TeamStyle[K]; readonly label: string; readonly say: string }[];
}
type AnyTrait = { [K in keyof TeamStyle]: Trait<K> }[keyof TeamStyle];

/** 리더의 성격. `say` 를 차례로 이으면 두 문장이 된다. */
export const TRAITS: readonly AnyTrait[] = [
  {
    key: 'split',
    label: '일 나누기',
    options: [
      { id: 'needed', label: '필요한 사람만', say: '꼭 필요한 팀원에게만 맡기고' },
      { id: 'even', label: '골고루', say: '팀원에게 골고루 나누고' },
      { id: 'all', label: '모두 함께', say: '모든 팀원과 함께 진행하고' },
    ],
  },
  {
    key: 'care',
    label: '꼼꼼함',
    options: [
      { id: 'fast', label: '빠르게', say: '빠르게 끝냅니다.' },
      { id: 'balanced', label: '균형 있게', say: '속도와 품질을 함께 챙깁니다.' },
      { id: 'thorough', label: '꼼꼼하게', say: '하나하나 꼼꼼하게 확인합니다.' },
    ],
  },
  {
    key: 'stuck',
    label: '막혔을 때',
    options: [
      { id: 'ask', label: '바로 묻기', say: '막히면 바로 물어보고,' },
      { id: 'important', label: '중요하면 묻기', say: '중요한 결정만 물어보고,' },
      { id: 'decide', label: '스스로 정하기', say: '막혀도 스스로 정하고,' },
    ],
  },
  {
    key: 'report',
    label: '보고',
    options: [
      { id: 'result', label: '결론만', say: '결론만 짧게 보고합니다.' },
      { id: 'summary', label: '요약해서', say: '핵심을 요약해 보고합니다.' },
      { id: 'detail', label: '자세히', say: '과정까지 자세히 보고합니다.' },
    ],
  },
];

const picked = (style: TeamStyle, key: keyof TeamStyle) => TRAITS.find((t) => t.key === key)!.options.find((o) => o.id === style[key])!;

/** 팀 이름 아래의 한 줄: 「필요한 사람만, 꼼꼼하게」. 확인할 에이전트가 없으면 함께 적는다. */
export function teamLine(book: TeamBook, t: TeamSpec): string {
  return [
    picked(t.style, 'split').label,
    picked(t.style, 'care').label,
    ...(t.lead === null || verified(book, t) ? [] : ['검증 없음']),
  ].join(', ');
}

export function styleSay(style: TeamStyle): string {
  return TRAITS.map((t) => picked(style, t.key).say).join(' ');
}

export const fieldLabel = (a: AgentSpec): string => FIELDS.find((f) => f.id === a.field)!.label;

/** 「opus 높음」. 정하지 않은 것은 플랫폼의 설정을 따른다. */
export function brain(a: AgentSpec): string {
  const effort = a.effort === null ? null : EFFORT_LABEL[a.effort];
  return a.model === null ? (effort === null ? '자동' : `자동 ${effort}`) : [a.model, effort].filter((x) => x !== null).join(' ');
}

/** 내 에이전트가 먼저다. */
export const allAgents = (book: TeamBook): readonly AgentSpec[] => [...book.agents, ...BUILTIN_AGENTS];
export const agentOf = (book: TeamBook, id: string): AgentSpec | undefined => allAgents(book).find((a) => a.id === id);
export const inTeam = (t: TeamSpec, id: string): boolean => t.lead === id || t.members.includes(id);

/** 이름, 하는 일, 분야, 스킬에서 찾는다. */
export function findAgents(list: readonly AgentSpec[], query: string): readonly AgentSpec[] {
  const q = query.trim().toLowerCase();
  return q === ''
    ? list
    : list.filter((a) => [a.name, a.summary, fieldLabel(a), ...a.skills, ...a.mcp].some((text) => text.toLowerCase().includes(q)));
}

/** 검증 에이전트가 있는가. 없으면 개발은 빌드와 테스트만 하고 사람이 확인한다. */
export const verified = (book: TeamBook, t: TeamSpec): boolean => t.members.some((m) => agentOf(book, m)?.field === 'verify');

export const canLead = (book: TeamBook, id: string): boolean => agentOf(book, id)?.field !== 'verify';

const patchTeam = (book: TeamBook, id: string, change: (t: TeamSpec) => TeamSpec): TeamBook => ({
  ...book,
  teams: book.teams.map((t) => (t.id === id ? change(t) : t)),
});

/** 창에서 고친 팀을 저장한다. 처음 보는 팀이면 더한다. 창을 열어 둔 사이에 삭제된 에이전트는 뺀다. */
export function putTeam(book: TeamBook, t: TeamSpec): TeamBook {
  const gone = [t.lead, ...t.members].filter((m) => m !== null && agentOf(book, m) === undefined);
  const next = gone.reduce<TeamSpec>((left, id) => without(book, left, id!), t);
  return {
    ...book,
    teams: book.teams.some((x) => x.id === t.id) ? book.teams.map((x) => (x.id === t.id ? next : x)) : [...book.teams, next],
  };
}

/**
 * 창에서 고친 팀을 저장하고 자리를 정한다. 새로 만들었거나 구역을 바꿨으면 그 구역(밖이면 `near` 가까이)의 빈자리에 놓는다.
 */
export function saveTeam(book: TeamBook, t: TeamSpec, near: TeamSpot): TeamBook {
  const before = book.teams.find((x) => x.id === t.id);
  const zone = book.zones.some((z) => z.id === t.zone) ? t.zone : null;
  const shown = layout(book);
  if (before !== undefined && before.zone === zone) {
    return putTeam(book, { ...t, zone });
  }
  const size = { x: 0, y: 0, w: TEAM_W, h: teamHeight(t.members.length) };
  const at = freeSpot(shown, size, zone === null ? near : null, zone, t.id);
  const next = putTeam(freeze(book, shown), { ...t, zone: before?.zone ?? null, at });
  return dropTeam(next, t.id, at, zone);
}

/** 자동 정렬: 늘어놓은 자리를 적는다. 구역에 든 팀은 그 구역에 남는다. */
export function tidyTeams(book: TeamBook): TeamBook {
  const loose: TeamBook = {
    ...book,
    teams: book.teams.map((t) => ({ ...t, at: null })),
    zones: book.zones.map((z) => ({ ...z, at: null })),
  };
  return freeze(loose, layout(loose));
}

/** 이름을 바로 바꿀 수 있게 임시 이름으로 만든다. 색은 차례로 돌아간다. */
export function addZone(book: TeamBook, near: TeamSpot): { readonly book: TeamBook; readonly id: string } {
  const shown = layout(book);
  const zone: ZoneSpec = {
    id: newId(),
    name: '새 구역',
    tone: ZONE_TONES[book.zones.length % ZONE_TONES.length]!,
    at: freeSpot(shown, ZONE_SIZE, near, null),
  };
  const next = freeze(book, shown);
  return { book: { ...next, zones: [...next.zones, zone] }, id: zone.id };
}

export const editZone = (book: TeamBook, id: string, patch: Partial<Pick<ZoneSpec, 'name' | 'tone'>>): TeamBook => ({
  ...book,
  zones: book.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)),
});

/** 안의 팀은 보이던 자리에 남는다. */
export function removeZone(book: TeamBook, id: string): TeamBook {
  const next = freeze(book, layout(book));
  return {
    ...next,
    zones: next.zones.filter((z) => z.id !== id),
    teams: next.teams.map((t) => (t.zone === id ? { ...t, zone: null } : t)),
  };
}

/** 리더가 없는 팀에 처음 들어온 에이전트는 리더가 된다(검증 에이전트는 빼고). 이미 있거나 꽉 찼으면 그대로다. */
export function join(book: TeamBook, teamId: string, id: string): TeamBook {
  return patchTeam(book, teamId, (t) => {
    if (inTeam(t, id)) {
      return t;
    }
    if (t.lead === null && canLead(book, id)) {
      return { ...t, lead: id };
    }
    return t.members.length >= TEAM_LIMITS.members ? t : { ...t, members: [...t.members, id] };
  });
}

/** 리더를 빼면 다음으로 리더가 될 수 있는 팀원이 잇는다. */
export function leave(book: TeamBook, teamId: string, id: string): TeamBook {
  return patchTeam(book, teamId, (t) => without(book, t, id));
}

function without(book: TeamBook, t: TeamSpec, id: string): TeamSpec {
  if (t.lead !== id) {
    return { ...t, members: t.members.filter((m) => m !== id) };
  }
  const lead = t.members.find((m) => canLead(book, m)) ?? null;
  return { ...t, lead, members: t.members.filter((m) => m !== lead) };
}

/** 앞의 리더는 팀원으로 남는다. */
export function makeLead(book: TeamBook, teamId: string, id: string): TeamBook {
  return patchTeam(book, teamId, (t) =>
    t.lead === id || !canLead(book, id)
      ? t
      : { ...t, lead: id, members: [...(t.lead === null ? [] : [t.lead]), ...t.members.filter((m) => m !== id)] },
  );
}

const newId = (): string => `my-${crypto.randomUUID().slice(0, 13)}`;

export const blankTeam = (): TeamSpec => ({
  id: newId(),
  name: '',
  lead: null,
  members: [],
  style: DEFAULT_STYLE,
  note: '',
  at: null,
  zone: null,
});

export function removeTeam(book: TeamBook, id: string): TeamBook {
  return { ...book, teams: book.teams.filter((t) => t.id !== id) };
}

/** 삭제해서 없는 처음 팀 */
export const missingStarters = (book: TeamBook): readonly TeamSpec[] => STARTER_TEAMS.filter((s) => !book.teams.some((t) => t.id === s.id));
export const restoreStarters = (book: TeamBook): TeamBook => ({ ...book, teams: [...book.teams, ...missingStarters(book)] });

/** 이름은 사람이 짓게 비워 둔다. */
export const blankAgent = (): AgentSpec => ({
  id: newId(),
  name: '',
  summary: '',
  field: 'dev',
  look: { icon: 'spark', light: 'dawn' },
  model: null,
  effort: null,
  skills: [],
  mcp: [],
  guide: '',
});

export const copyName = (name: string): string => `${name.slice(0, TEAM_LIMITS.name - 3)} 사본`;
/** 팀의 복제. 같은 구역의 빈자리에 놓인다. */
export const copyTeam = (t: TeamSpec): TeamSpec => ({ ...t, id: newId(), name: copyName(t.name), at: null });
export const copyOf = (a: AgentSpec): AgentSpec => ({ ...a, id: newId(), name: copyName(a.name) });

/** 창에서 고친 에이전트를 저장한다. 처음 보는 에이전트면 더한다. */
export function putAgent(book: TeamBook, a: AgentSpec): TeamBook {
  return book.agents.some((x) => x.id === a.id) ? editAgent(book, a.id, a) : { ...book, agents: [a, ...book.agents] };
}

/** 에이전트를 한 팀에서 다른 팀으로 옮긴다. */
export const shift = (book: TeamBook, from: string, to: string, id: string): TeamBook => leave(join(book, to, id), from, id);

/** 검증으로 바꾸면 이끌던 팀에서는 팀원이 된다. 검증하는 에이전트가 일을 나누면 독립된 검증이 아니다. */
export function editAgent(book: TeamBook, id: string, patch: Partial<Omit<AgentSpec, 'id'>>): TeamBook {
  const next: TeamBook = { ...book, agents: book.agents.map((a) => (a.id === id && !isBuiltin(id) ? { ...a, ...patch } : a)) };
  return canLead(next, id) ? next : { ...next, teams: next.teams.map((t) => (t.lead === id ? demote(next, t, id) : t)) };
}

export function removeAgent(book: TeamBook, id: string): TeamBook {
  const agents = book.agents.filter((a) => a.id !== id);
  return { ...book, agents, teams: book.teams.map((t) => without(book, t, id)) };
}

/** 이끌던 에이전트를 팀원으로 바꾼다. */
function demote(book: TeamBook, t: TeamSpec, id: string): TeamSpec {
  const rest = without(book, t, id);
  return { ...rest, members: [...rest.members, id] };
}
