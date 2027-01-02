/** 에이전트와 팀의 모양. 이 파일은 아무것도 가져오지 않는다(화면 묶음에 서버 코드가 딸려 가지 않게). */

/**
 * 전문 분야. 아이콘 색을 정하고, 플랫폼은 이것으로 에이전트가 맡을 일과 도구 권한을 정한다(예: 연구의 「조사」는 웹만, 「분석」은 셸만).
 * 에이전트의 지침으로 권한을 넓힐 수는 없다.
 */
export type Field = 'lead' | 'design' | 'dev' | 'search' | 'analyze' | 'write' | 'verify';

export const FIELDS: readonly { readonly id: Field; readonly label: string; readonly about: string }[] = [
  { id: 'lead', label: '진행', about: '할 일을 나누고 담당을 정합니다.' },
  { id: 'design', label: '설계', about: '분석하고 계획을 세웁니다.' },
  { id: 'dev', label: '개발', about: '코드를 수정하고 실행합니다.' },
  { id: 'search', label: '조사', about: '문헌과 웹에서 자료를 찾습니다.' },
  { id: 'analyze', label: '분석', about: '실험을 실행하고 결과를 계산합니다.' },
  { id: 'write', label: '글쓰기', about: '원고, 대본, 소개 글을 작성합니다.' },
  { id: 'verify', label: '검증', about: '다른 에이전트의 결과를 확인합니다. 만드는 일과 리더는 맡지 않습니다.' },
];

export const AGENT_MODELS = ['fable', 'opus', 'sonnet', 'haiku'] as const;
export type AgentModel = (typeof AGENT_MODELS)[number];
export const AGENT_EFFORTS = ['low', 'medium', 'high'] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number];

/** 에이전트의 모습: 선 아이콘과 그 뒤의 무늬. 색은 전문 분야가 정한다. 그림은 화면이 그린다. */
export const LOOK_ICONS = [
  'compass',
  'layers',
  'code',
  'window',
  'server',
  'data',
  'leaf',
  'flask',
  'search',
  'chart',
  'pen',
  'send',
  'list',
  'shield',
  'spark',
  'bolt',
] as const;
export type LookIcon = (typeof LOOK_ICONS)[number];
export const LOOK_LIGHTS = ['dawn', 'tide', 'ring', 'fold'] as const;
export type LookLight = (typeof LOOK_LIGHTS)[number];
export interface AgentLook {
  readonly icon: LookIcon;
  readonly light: LookLight;
}

const FIELD_ICON: Readonly<Record<Field, LookIcon>> = {
  lead: 'compass',
  design: 'layers',
  dev: 'code',
  search: 'search',
  analyze: 'chart',
  write: 'pen',
  verify: 'shield',
};
/** 모습을 고르기 전에 만든 에이전트의 모습 */
export const defaultLook = (field: Field): AgentLook => ({ icon: FIELD_ICON[field], light: 'dawn' });

export interface AgentSpec {
  /** 바뀌지 않는다. 기본 에이전트는 {@link BUILTIN_PREFIX} 로 시작한다. */
  readonly id: string;
  readonly name: string;
  /** 하는 일 한 줄. 리더가 누구에게 맡길지 정할 때도 읽는다. */
  readonly summary: string;
  readonly field: Field;
  readonly look: AgentLook;
  /** null 이면 그 일을 하는 플랫폼의 설정을 따른다. */
  readonly model: AgentModel | null;
  readonly effort: AgentEffort | null;
  /** 하네스 목록(contract `harness.ts`)의 id. 목록에 없는 것은 쓰는 쪽이 건너뛴다. */
  readonly skills: readonly string[];
  readonly mcp: readonly string[];
  readonly guide: string;
}

/** 리더의 성격. 같은 에이전트도 팀마다 다르게 이끌 수 있어 팀에 둔다. */
export interface TeamStyle {
  readonly split: 'needed' | 'even' | 'all';
  readonly care: 'fast' | 'balanced' | 'thorough';
  readonly stuck: 'ask' | 'important' | 'decide';
  readonly report: 'result' | 'summary' | 'detail';
}

export interface TeamSpot {
  readonly x: number;
  readonly y: number;
}

export interface TeamSpec {
  readonly id: string;
  readonly name: string;
  /** 아직 정하지 않았으면 null. 검증 에이전트는 리더가 될 수 없다. */
  readonly lead: string | null;
  /** 리더를 뺀 팀원 */
  readonly members: readonly string[];
  readonly style: TeamStyle;
  /** 리더에게 하고 싶은 말 */
  readonly note: string;
  /** 사람이 화면에서 옮겨 둔 자리(px, 왼쪽과 위는 음수). null 이면 화면이 정한다. */
  readonly at: TeamSpot | null;
  /** 들어 있는 구역. 없으면 null */
  readonly zone: string | null;
}

/** 구역의 색. 전문 분야의 색을 함께 쓴다. */
export const ZONE_TONES = ['dev', 'analyze', 'search', 'design', 'write', 'lead'] as const satisfies readonly Field[];
export type ZoneTone = (typeof ZONE_TONES)[number];

/** 팀을 목적별로 모아 보는 곳. 화면에만 쓰고 플랫폼에는 전달하지 않는다. 크기는 안의 팀에 맞춰 화면이 정한다. */
export interface ZoneSpec {
  readonly id: string;
  readonly name: string;
  readonly tone: ZoneTone;
  /** 비어 있을 때의 자리. 팀이 들어 있으면 팀의 자리를 따른다. */
  readonly at: TeamSpot | null;
}

/** 사람이 만든 에이전트와 팀. 기본 에이전트는 들어 있지 않다(`team/builtin.ts`). */
export interface TeamBook {
  readonly agents: readonly AgentSpec[];
  readonly teams: readonly TeamSpec[];
  readonly zones: readonly ZoneSpec[];
}

export const BUILTIN_PREFIX = 'base-';
export const isBuiltin = (id: string): boolean => id.startsWith(BUILTIN_PREFIX);

export const TEAM_LIMITS = {
  agents: 100,
  teams: 50,
  zones: 30,
  members: 20,
  picks: 50,
  name: 30,
  summary: 120,
  guide: 4000,
  note: 2000,
  /** 자리의 한계. 위아래와 좌우로 모두 */
  spot: 20_000,
} as const;

export const DEFAULT_STYLE: TeamStyle = { split: 'needed', care: 'balanced', stuck: 'important', report: 'summary' };
