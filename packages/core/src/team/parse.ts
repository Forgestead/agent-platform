import {
  AGENT_EFFORTS,
  AGENT_MODELS,
  type AgentLook,
  type AgentSpec,
  defaultLook,
  type Field,
  FIELDS,
  isBuiltin,
  LOOK_ICONS,
  LOOK_LIGHTS,
  TEAM_LIMITS,
  type TeamBook,
  type TeamSpec,
  type TeamSpot,
  type TeamStyle,
  ZONE_TONES,
  type ZoneSpec,
} from '../api/teams.ts';
import { InputError } from '../platform/input-error.ts';
import { BUILTIN_AGENTS } from './builtin.ts';

/**
 * 에이전트와 팀의 점검. 저장 요청({@link parseBook})은 하나라도 틀리면 `InputError` 로 거절하고, 저장된 파일({@link salvageBook})은
 * 읽을 수 있는 것만 살린다. 모르는 칸은 버린다.
 */
type Rec = Readonly<Record<string, unknown>>;

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** 하네스 항목의 이름. 개발 플랫폼의 스킬, MCP 이름을 모두 담는다. */
const PICK = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const STYLE: { readonly [K in keyof TeamStyle]: readonly TeamStyle[K][] } = {
  split: ['needed', 'even', 'all'],
  care: ['fast', 'balanced', 'thorough'],
  stuck: ['ask', 'important', 'decide'],
  report: ['result', 'summary', 'detail'],
};

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function oneOf<T extends string>(v: unknown, list: readonly T[], what: string): T {
  const found = list.find((x) => x === v);
  if (found === undefined) {
    throw new InputError(`${what}의 값을 확인하세요.`);
  }
  return found;
}

function text(v: unknown, max: number, what: string, filled = false): string {
  if (typeof v !== 'string' || v.length > max) {
    throw new InputError(`${what}: ${max}자까지 입력할 수 있습니다.`);
  }
  if (filled && v.trim() === '') {
    throw new InputError(`${what}: 내용을 입력하세요.`);
  }
  return v;
}

function ids(v: unknown, shape: RegExp, max: number, what: string): string[] {
  if (!Array.isArray(v) || v.length > max || !v.every((x): x is string => typeof x === 'string' && shape.test(x))) {
    throw new InputError(`${what}의 목록을 확인하세요(${max}개까지).`);
  }
  return [...new Set(v)];
}

function id(v: unknown): string {
  if (typeof v !== 'string' || !ID.test(v)) {
    throw new InputError('에이전트, 팀, 구역의 ID를 확인하세요.');
  }
  return v;
}

/** 이 칸이 생기기 전에 저장한 것에는 없다. */
function look(v: unknown, field: Field): AgentLook {
  if (v === undefined) {
    return defaultLook(field);
  }
  const rec = isRec(v) ? v : {};
  return { icon: oneOf(rec.icon, LOOK_ICONS, '아이콘'), light: oneOf(rec.light, LOOK_LIGHTS, '무늬') };
}

function spot(v: unknown): TeamSpot | null {
  if (v === undefined || v === null) {
    return null;
  }
  const { x, y } = isRec(v) ? v : {};
  const fits = (n: unknown): n is number => Number.isInteger(n) && Math.abs(n as number) <= TEAM_LIMITS.spot;
  if (!fits(x) || !fits(y)) {
    throw new InputError('팀이나 구역의 위치를 확인하세요.');
  }
  return { x, y };
}

function parseAgent(raw: unknown, builtin = false): AgentSpec {
  if (!isRec(raw)) {
    throw new InputError('에이전트의 형식을 확인하세요.');
  }
  const own = id(raw.id);
  if (isBuiltin(own) && !builtin) {
    throw new InputError('기본 에이전트는 수정할 수 없습니다. 복제해서 수정하세요.');
  }
  const field = oneOf<Field>(
    raw.field,
    FIELDS.map((f) => f.id),
    '전문 분야',
  );
  return {
    id: own,
    name: text(raw.name, TEAM_LIMITS.name, '에이전트 이름', true),
    summary: text(raw.summary, TEAM_LIMITS.summary, '하는 일'),
    field,
    look: look(raw.look, field),
    model: raw.model === null ? null : oneOf(raw.model, AGENT_MODELS, '모델'),
    effort: raw.effort === null ? null : oneOf(raw.effort, AGENT_EFFORTS, '추론 수준'),
    skills: ids(raw.skills, PICK, TEAM_LIMITS.picks, '스킬'),
    mcp: ids(raw.mcp, PICK, TEAM_LIMITS.picks, 'MCP'),
    guide: text(raw.guide, TEAM_LIMITS.guide, '지침'),
  };
}

function parseTeam(raw: unknown): TeamSpec {
  if (!isRec(raw) || !isRec(raw.style)) {
    throw new InputError('팀의 형식을 확인하세요.');
  }
  const { style } = raw;
  const lead = raw.lead === null ? null : id(raw.lead);
  return {
    id: id(raw.id),
    name: text(raw.name, TEAM_LIMITS.name, '팀 이름', true),
    lead,
    members: ids(raw.members, ID, TEAM_LIMITS.members, '팀원').filter((m) => m !== lead),
    style: {
      split: oneOf(style.split, STYLE.split, '일 나누기'),
      care: oneOf(style.care, STYLE.care, '꼼꼼함'),
      stuck: oneOf(style.stuck, STYLE.stuck, '막혔을 때'),
      report: oneOf(style.report, STYLE.report, '보고'),
    },
    note: text(raw.note, TEAM_LIMITS.note, '리더에게 하고 싶은 말'),
    at: spot(raw.at),
    zone: raw.zone === undefined || raw.zone === null ? null : id(raw.zone),
  };
}

function parseZone(raw: unknown): ZoneSpec {
  if (!isRec(raw)) {
    throw new InputError('구역의 형식을 확인하세요.');
  }
  return {
    id: id(raw.id),
    name: text(raw.name, TEAM_LIMITS.name, '구역 이름', true),
    tone: oneOf(raw.tone, ZONE_TONES, '구역의 색'),
    at: spot(raw.at),
  };
}

function unique(items: readonly { readonly id: string }[], max: number, what: string): void {
  if (items.length > max) {
    throw new InputError(`${what}: ${max}개까지 만들 수 있습니다.`);
  }
  if (new Set(items.map((x) => x.id)).size !== items.length) {
    throw new InputError(`${what}: 같은 ID가 두 번 들어 있습니다.`);
  }
}

/** 화면이 보낸 것. 팀이 가리키는 에이전트가 모두 있고, 검증 에이전트가 리더가 아니어야 한다. */
export function parseBook(raw: unknown): TeamBook {
  if (!isRec(raw) || !Array.isArray(raw.agents) || !Array.isArray(raw.teams)) {
    throw new InputError('에이전트와 팀의 형식을 확인하세요.');
  }
  const agents = raw.agents.map((a) => parseAgent(a));
  const teams = raw.teams.map(parseTeam);
  // 구역이 생기기 전에 열어 둔 화면은 보내지 않는다.
  const { zones: listed = [] } = raw;
  if (!Array.isArray(listed)) {
    throw new InputError('구역의 형식을 확인하세요.');
  }
  const zones = (listed as unknown[]).map(parseZone);
  unique(agents, TEAM_LIMITS.agents, '에이전트');
  unique(teams, TEAM_LIMITS.teams, '팀');
  unique(zones, TEAM_LIMITS.zones, '구역');
  const fields = fieldsOf([...BUILTIN_AGENTS, ...agents]);
  for (const t of teams) {
    if ([t.lead, ...t.members].some((m) => m !== null && !fields.has(m))) {
      throw new InputError(`「${t.name}」에 삭제된 에이전트가 있습니다.`);
    }
    if (t.lead !== null && fields.get(t.lead) === 'verify') {
      throw new InputError(`「${t.name}」: 검증 에이전트는 리더가 될 수 없습니다.`);
    }
    if (t.zone !== null && !zones.some((z) => z.id === t.zone)) {
      throw new InputError(`「${t.name}」이 들어 있던 구역이 삭제되었습니다.`);
    }
  }
  return { agents, teams, zones };
}

/**
 * 저장된 파일. 읽지 못한 항목은 `dropped` 로 알리고 나머지를 살린다. 하나가 틀렸다고 사람이 만든 것을 모두 잃지 않게.
 * `whole` 이면 기본 에이전트까지 적힌 것(플랫폼에 전달하는 파일)이라 거기 있는 에이전트만 안다.
 */
export function salvageBook(raw: unknown, dropped: (why: string) => void, whole = false): TeamBook {
  const keep = <T extends { readonly id: string }>(list: unknown, parse: (v: unknown) => T): T[] => {
    const out = new Map<string, T>();
    for (const item of Array.isArray(list) ? (list as unknown[]) : []) {
      try {
        const value = parse(item);
        out.set(value.id, value);
      } catch (e) {
        dropped((e as Error).message);
      }
    }
    return [...out.values()];
  };
  const rec = isRec(raw) ? raw : {};
  const agents = keep(rec.agents, (a) => parseAgent(a, whole));
  const fields = fieldsOf(whole ? agents : [...BUILTIN_AGENTS, ...agents]);
  const zones = keep(rec.zones, parseZone);
  const teams = keep(rec.teams, parseTeam).map((raw): TeamSpec => {
    const t = zones.some((z) => z.id === raw.zone) ? raw : { ...raw, zone: null };
    const members = t.members.filter((m) => fields.has(m));
    const lead = t.lead !== null && fields.has(t.lead) ? t.lead : null;
    return lead !== null && fields.get(lead) === 'verify' ? { ...t, lead: null, members: [lead, ...members] } : { ...t, lead, members };
  });
  return { agents, teams, zones };
}

function fieldsOf(agents: readonly AgentSpec[]): ReadonlyMap<string, Field> {
  return new Map(agents.map((a) => [a.id, a.field]));
}
