/**
 * 영상 기록의 모양 — 서버와 화면(`web/`)이 함께 쓴다. 이 파일은 아무것도 가져오지 않는다
 * (화면 빌드가 그대로 묶는다. 폴더 규칙은 `test/api-contract.test.ts`).
 *
 * Claude 는 파일을 쓰지 않고 맞춤 도구(`mcp__video__*`)로 이 기록을 남긴다. 화면은 기록을 칩·카드·타임라인 막대로 그린다.
 */

/** 사람이 검토하는 단계(기획 -> 대본 -> 장면). */
export const STAGES = ['PLAN', 'SCRIPT', 'SCENES'] as const;
export type StageName = (typeof STAGES)[number];

export const STAGE_LABELS: Readonly<Record<StageName, string>> = { PLAN: '기획', SCRIPT: '대본', SCENES: '장면' };

/** 단계 판의 상태. 현재 판은 SUPERSEDED 가 아닌 가장 높은 판이다. */
export const OUTPUT_STATUSES = ['DRAFT', 'APPROVED', 'SUPERSEDED', 'STALE'] as const;
export type OutputStatus = (typeof OUTPUT_STATUSES)[number];

/** 프로젝트 단계: 자료 분석 -> 기획 -> 대본 -> 장면 목록 -> 완료. */
export const PROJECT_STAGES = ['MATERIAL', 'PLAN', 'SCRIPT', 'SCENES', 'DONE'] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export const PROJECT_STAGE_LABELS: Readonly<Record<ProjectStage, string>> = {
  MATERIAL: '자료 분석',
  PLAN: '기획',
  SCRIPT: '대본',
  SCENES: '장면',
  DONE: '완료',
};

/** 영상 분류. 늘릴 때는 여기와 라벨 표, 프롬프트의 지침 표(`jobs/prompts.ts` 의 `CATEGORY_GUIDES`)에 더한다. */
export const CATEGORIES = ['LECTURE', 'TALK'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<Category, string>> = { LECTURE: '강의', TALK: '발표' };

/** 분류를 고르는 칸 아래의 한 줄 설명(화면). Claude 에게 가는 지침은 `jobs/prompts.ts` 에 있다. */
export const CATEGORY_HINTS: Readonly<Record<Category, string>> = {
  LECTURE: '개념 -> 예시 -> 정리 순서로, 차분히 가르치는 말투로 짭니다.',
  TALK: '문제 -> 제안 -> 근거 -> 맺음 순서로, 청중을 설득하는 발표로 짭니다.',
};

/** 프로젝트 설정: 분류(null = 분류 없음)와 목표 길이(초, null = Claude 가 정함). */
export interface ProjectSettings {
  readonly category: Category | null;
  readonly targetSec: number | null;
}

/**
 * 제작 방식. `AI` 는 승인한 대본으로 화면과 AI 음성을 만들고, `SHOOT` 는 장면 목록을 보고 사람이 찍어 완성 파일을 넣는다.
 * 고르기 전이면 null 이다.
 */
export const PRODUCTIONS = ['AI', 'SHOOT'] as const;
export type Production = (typeof PRODUCTIONS)[number];

export const PRODUCTION_LABELS: Readonly<Record<Production, string>> = { AI: 'AI 제작', SHOOT: '직접 촬영' };

export const ASSET_KINDS = ['MATERIAL', 'BRIEF'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_STATUSES = ['NEW', 'ANALYZING', 'DONE', 'FAILED'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/** 자료 종류(올리기 검사가 정한다). */
export type MaterialType = 'pdf' | 'pptx' | 'image';

export const QUESTION_STATUSES = ['OPEN', 'ANSWERED'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/** 작업 종류. `TOPICS` 부터 넷은 강의 영상(`lecture.ts`): 주제 나누기, 편의 대본과 화면 설계, 영상 만들기(서버만, Claude 없음), 유튜브 올리기. `PUBLISH` 는 업로드 앞의 공개 준비(`publish-kit.ts`), `SHORT` 는 쇼츠(`short.ts`). `CHAT` 은 프로젝트 채팅(`chat.ts`), `CHECK` 는 내용 검증(`check.ts`), `IDEAS` 는 주제 후보 찾기(`topic.ts`, 프로젝트에 속하지 않아 묶음이 0 이다), `NAMES` 는 재생목록 이름 추천(`playlist.ts`)이다. */
export const JOB_KINDS = [
  'MATERIAL',
  'PLAN',
  'SCRIPT',
  'SCENES',
  'REVISE',
  'TOPICS',
  'EPISODE',
  'RENDER',
  'PUBLISH',
  'SHORT',
  'UPLOAD',
  'CHAT',
  'CHECK',
  'REVIEW',
  'IDEAS',
  'NAMES',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_KIND_LABELS: Readonly<Record<JobKind, string>> = {
  MATERIAL: '자료 분석',
  PLAN: '기획',
  SCRIPT: '대본',
  SCENES: '장면',
  REVISE: '피드백 반영',
  TOPICS: '주제 나누기',
  EPISODE: '영상 대본',
  RENDER: '영상 생성',
  PUBLISH: '공개 준비',
  SHORT: '쇼츠',
  UPLOAD: '유튜브 업로드',
  CHAT: '채팅',
  CHECK: '내용 검증',
  REVIEW: '영상 검증',
  IDEAS: '주제 후보 추천',
  NAMES: '재생목록 이름 추천',
};

/** 자료의 한 자리: 자료 id 와 쪽/슬라이드 번호(이미지나 자료 전체면 null). */
export interface PageRef {
  readonly assetId: number;
  readonly page: number | null;
}

/** `save_material_notes` 가 남기는 자료 분석. */
export interface MaterialNotes {
  readonly summary: string;
  readonly keyPoints: readonly string[];
  readonly usefulSpots: readonly { readonly page: number | null; readonly note: string }[];
}

export interface PlanSection {
  /** 구성 id(영문·숫자·`-`). 다시 하기에서 같은 구성은 같은 id 를 쓴다 — 판 비교와 대본이 이 id 로 짝짓는다. */
  readonly id: string;
  readonly name: string;
  readonly seconds: number;
  readonly summary: string;
  /** 쓸 자료. */
  readonly materials: readonly PageRef[];
}

/** `save_plan` 이 남기는 기획. */
export interface PlanData {
  readonly title: string;
  readonly audience: string;
  readonly goal: string;
  /** 목표 길이(초). */
  readonly durationSec: number;
  readonly tone: string;
  readonly keyMessages: readonly string[];
  readonly sections: readonly PlanSection[];
  /**
   * 이 판을 만들 때의 프로젝트 설정. 서버가 저장할 때 찍는다(Claude 입력에는 없다). 0.3.0 앞에 만든 판에는 없다.
   * 판 비교(`stage/diff.ts`)에는 넣지 않는다.
   */
  readonly madeWith?: ProjectSettings;
}

export interface ScriptSection {
  /** 기획의 구성 id. */
  readonly id: string;
  readonly name: string;
  /** 구성에 배정한 초. */
  readonly seconds: number;
  readonly narration: string;
  readonly onScreenText: string;
  /** 내레이션 읽는 시간(초, 서버가 계산 — `stage/reading-time.ts`). */
  readonly readingSec: number;
  /** 읽는 시간이 배정한 초를 넘는가. */
  readonly overflow: boolean;
}

/** `save_script` 가 남기는 대본. */
export interface ScriptData {
  readonly sections: readonly ScriptSection[];
  /** 배정한 초의 합. */
  readonly totalSec: number;
  /** 읽는 시간의 합. */
  readonly readingTotalSec: number;
  /**
   * 읽는 시간을 잰 말하기 속도(초당 글자). 서버가 찍는다(Claude 입력에는 없다). 0.8.0 앞에 만든 판에는 없다(초당 7자).
   * 프로젝트의 말하기 속도를 바꾸면 그 프로젝트의 모든 대본 판을 새 속도로 다시 잰다.
   */
  readonly charsPerSec?: number;
}

/** 장면의 촬영/화면 종류. */
export const SHOT_TYPES = ['SHOOT', 'SCREEN', 'MATERIAL', 'GRAPHIC', 'STOCK', 'OTHER'] as const;
export type ShotType = (typeof SHOT_TYPES)[number];

export const SHOT_LABELS: Readonly<Record<ShotType, string>> = {
  SHOOT: '촬영',
  SCREEN: '화면 녹화',
  MATERIAL: '자료 화면',
  GRAPHIC: '그래픽·자막',
  STOCK: '스톡·이미지',
  OTHER: '기타',
};

export interface Scene {
  readonly no: number;
  readonly seconds: number;
  /** 화면 설명. */
  readonly visual: string;
  /** 내레이션 발췌. */
  readonly narration: string;
  /** 자료 출처. */
  readonly sources: readonly PageRef[];
  readonly shot: ShotType;
  readonly note: string;
  /** 대본의 구성 id(없을 수 있다). */
  readonly sectionId: string | null;
}

/** `save_scenes` 가 남기는 장면 목록. */
export interface ScenesData {
  readonly scenes: readonly Scene[];
  readonly totalSec: number;
}

export type StageData = PlanData | ScriptData | ScenesData;

/**
 * 피드백 항목의 열쇠(판 비교의 열쇠와 같다).
 * - 기획: `meta:title`·`meta:audience`·`meta:goal`·`meta:durationSec`·`meta:tone`, `message:<번호 1부터>`, `section:<구성 id>`
 * - 대본: `section:<구성 id>`
 * - 장면: `scene:<장면 번호>`
 */
export type ItemKey = string;

export interface FeedbackComment {
  readonly item: ItemKey;
  readonly text: string;
}

/** 검토 피드백: 전체 글 + 항목별 코멘트. */
export interface Feedback {
  readonly text: string;
  readonly comments: readonly FeedbackComment[];
  /** 남긴 시각(밀리초). */
  readonly at: number;
}

/** 판 사이 바뀐 항목. */
export interface VersionDiff {
  /** 비교한 앞 판(없으면 null — 첫 판). */
  readonly fromVersion: number | null;
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** 항목별 표시(바뀌지 않은 항목은 없다). 지운 항목은 앞 판에만 있다. */
  readonly items: Readonly<Record<ItemKey, 'added' | 'removed' | 'changed'>>;
}
