import { type AgentSpec, BUILTIN_PREFIX, DEFAULT_STYLE, type TeamSpec } from '../api/teams.ts';

/**
 * 기본 에이전트와 처음 넣어 주는 팀. 화면과 서버가 함께 쓴다(서버 코드를 가져오지 않는다).
 * 에이전트의 id 는 사람이 만든 팀이 가리키므로 바꾸거나 지우지 않는다.
 */
type Seed = Pick<AgentSpec, 'id' | 'name' | 'summary' | 'field' | 'model' | 'effort' | 'guide'> & Partial<AgentSpec>;

const agent = (seed: Seed): AgentSpec => ({ skills: [], mcp: [], ...seed, id: BUILTIN_PREFIX + seed.id });

export const BUILTIN_AGENTS: readonly AgentSpec[] = [
  agent({
    id: 'lead',
    name: '팀 리더',
    summary: '할 일을 나누고 누가 맡을지 정합니다',
    field: 'lead',
    model: 'opus',
    effort: 'high',
    guide: '할 일을 한 사람이 끝낼 수 있는 크기로 나누고, 맡길 때 목표와 끝났다고 볼 기준을 함께 적는다.\n직접 만들지 않는다.',
  }),
  agent({
    id: 'design',
    name: '설계자',
    summary: '이슈를 분석하고 수정 계획을 세웁니다',
    field: 'design',
    model: 'opus',
    effort: 'high',
    skills: ['regression-test', 'new-dependency'],
    guide: '지금 코드에서 확인한 것과 추측을 나누어 적는다.\n있는 구조를 먼저 쓰고, 바꿀 범위를 가장 작게 잡는다.',
  }),
  agent({
    id: 'dev',
    name: '개발자',
    summary: '계획대로 코드를 수정하고 테스트합니다',
    field: 'dev',
    model: 'sonnet',
    effort: 'medium',
    skills: ['regression-test', 'new-dependency'],
    guide: '저장소의 기존 이름과 구조를 따른다.\n계획에 없는 수정은 하지 않고, 필요하면 이유를 남긴다.',
  }),
  agent({
    id: 'front',
    name: '프론트엔드',
    summary: '화면과 사용자 동작을 구현합니다',
    field: 'dev',
    model: 'sonnet',
    effort: 'medium',
    skills: ['regression-test', 'new-dependency'],
    guide: '있는 컴포넌트와 스타일을 먼저 쓴다.\n불러오는 중, 비어 있음, 실패한 상태와 키보드 사용을 함께 처리한다.',
  }),
  agent({
    id: 'back',
    name: '백엔드',
    summary: 'API와 서버 로직을 구현합니다',
    field: 'dev',
    model: 'opus',
    effort: 'medium',
    skills: ['regression-test', 'new-dependency'],
    guide: '입력 검증, 권한, 트랜잭션 범위를 확인한다.\n응답의 모양을 바꾸면 쓰는 곳도 함께 고친다.',
  }),
  agent({
    id: 'dba',
    name: 'DBA',
    summary: '테이블, 인덱스, 쿼리를 맡습니다',
    field: 'dev',
    model: 'opus',
    effort: 'high',
    guide: '스키마 변경은 마이그레이션으로 만들고, 기존 데이터와 잠금에 주는 영향을 적는다.\n실제 데이터베이스에는 직접 실행하지 않는다.',
  }),
  agent({
    id: 'scout',
    name: '조사원',
    summary: '문헌과 웹에서 자료를 찾습니다',
    field: 'search',
    model: 'sonnet',
    effort: 'medium',
    guide: '주장마다 출처를 적고 원문에서 확인한다.\n찾지 못한 것은 찾지 못했다고 적는다.',
  }),
  agent({
    id: 'research',
    name: '연구원',
    summary: '가설을 세우고 실험을 실행합니다',
    field: 'analyze',
    model: 'opus',
    effort: 'high',
    guide: '실험 전에 무엇을 확인하는지와 판정 기준을 적는다.\n예상과 다른 결과도 그대로 남긴다.',
  }),
  agent({
    id: 'analyst',
    name: '분석가',
    summary: '실험 결과를 계산하고 해석합니다',
    field: 'analyze',
    model: 'opus',
    effort: 'high',
    guide: '수치마다 어떤 파일에서 어떻게 계산했는지 남긴다.\n자료가 보여 주는 것보다 강하게 해석하지 않는다.',
  }),
  agent({
    id: 'writer',
    name: '작가',
    summary: '원고와 대본을 작성합니다',
    field: 'write',
    model: 'opus',
    effort: 'medium',
    guide: '근거가 있는 내용만 쓴다.\n쉬운 말로 짧게 쓰고, 처음 나오는 용어는 풀어 쓴다.',
  }),
  agent({
    id: 'publish',
    name: '공개 담당',
    summary: '제목, 설명, 썸네일 문구를 준비합니다',
    field: 'write',
    model: 'sonnet',
    effort: 'low',
    guide: '내용에 없는 것을 약속하지 않는다.\n제목만 읽어도 무엇을 얻는지 알 수 있게 쓴다.',
  }),
  agent({
    id: 'tester',
    name: '테스트 검토자',
    summary: '수정한 코드를 처음 보는 눈으로 확인합니다',
    field: 'verify',
    model: 'opus',
    effort: 'medium',
    skills: ['regression-test', 'new-dependency'],
    guide: '만든 에이전트의 설명을 믿지 말고 바뀐 코드와 실행 결과로 판단한다.\n문제마다 일어나는 상황과 위치를 적는다.',
  }),
  agent({
    id: 'verify',
    name: '검증자',
    summary: '주장과 근거가 맞는지 확인합니다',
    field: 'verify',
    model: 'opus',
    effort: 'high',
    guide: '주장을 근거의 원문과 하나씩 맞춰 본다.\n확인하지 못한 것은 통과시키지 않는다.',
  }),
];

const team = (id: string, name: string, lead: string, members: readonly string[], style: Partial<TeamSpec['style']> = {}): TeamSpec => ({
  id: BUILTIN_PREFIX + id,
  name,
  lead: BUILTIN_PREFIX + lead,
  members: members.map((m) => BUILTIN_PREFIX + m),
  style: { ...DEFAULT_STYLE, ...style },
  note: '',
});

/** 처음 한 번 넣는다. 넣은 뒤에는 사용자의 것이라 수정하거나 삭제할 수 있다. */
export const STARTER_TEAMS: readonly TeamSpec[] = [
  team('web', '웹 개발팀', 'lead', ['front', 'back', 'dba', 'tester'], { care: 'thorough' }),
  team('basic', '기본 개발팀', 'design', ['dev', 'tester']),
  team('quick', '빠른 수정팀', 'dev', [], { care: 'fast', report: 'result' }),
  team('paper', '논문팀', 'lead', ['research', 'scout', 'analyst', 'writer', 'verify'], { care: 'thorough', report: 'detail' }),
  team('movie', '영상 제작팀', 'lead', ['scout', 'writer', 'publish', 'verify'], { report: 'result' }),
];
