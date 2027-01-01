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

export interface AgentSpec {
  /** 바뀌지 않는다. 기본 에이전트는 {@link BUILTIN_PREFIX} 로 시작한다. */
  readonly id: string;
  readonly name: string;
  /** 하는 일 한 줄. 리더가 누구에게 맡길지 정할 때도 읽는다. */
  readonly summary: string;
  readonly field: Field;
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
}

/** 사람이 만든 에이전트와 팀. 기본 에이전트는 들어 있지 않다(`team/builtin.ts`). */
export interface TeamBook {
  readonly agents: readonly AgentSpec[];
  readonly teams: readonly TeamSpec[];
}

export const BUILTIN_PREFIX = 'base-';
export const isBuiltin = (id: string): boolean => id.startsWith(BUILTIN_PREFIX);

export const TEAM_LIMITS = { agents: 100, teams: 50, members: 20, picks: 50, name: 30, summary: 120, guide: 4000, note: 2000 } as const;

export const DEFAULT_STYLE: TeamStyle = { split: 'needed', care: 'balanced', stuck: 'important', report: 'summary' };
