import type { TitleChoice } from './publish-kit.ts';

/**
 * 이야기: 편의 대본과 화면을 쓰기 전에 먼저 짜는 제목, 질문, 반전(있을 때만), 결론과 말의 초안. 노트를 보지 않은 다른 에이전트가 시청자로서
 * 읽고 나갈 것 같은 곳을 짚으면 고친다. 화면도 이 타입을 읽으므로 같은 폴더의 파일만 가져온다.
 */

export const STORY_TITLES = 3;
export const STORY_TITLE_MAX = 60;
/** 사람이 적는 경험의 글자 수. */
export const EXPERIENCE_MAX = 500;
/** 시청자의 지적을 반영하는 횟수. 말뿐이라 화면을 만든 뒤에 고치는 것보다 싸다. */
export const AUDIENCE_FIXES_MAX = 2;

export const AUDIENCE_KINDS = ['SLOW', 'LOST', 'PREDICTABLE', 'UNPAID'] as const;
export type AudienceKind = (typeof AUDIENCE_KINDS)[number];

export const AUDIENCE_KIND_LABELS: Readonly<Record<AudienceKind, string>> = {
  SLOW: '늘어짐',
  LOST: '이해하기 어려움',
  PREDICTABLE: '뻔함',
  UNPAID: '답이 약함',
};

/** 말의 한 덩이. 장면 하나의 바탕이 된다. */
export interface StoryPart {
  readonly id: string;
  /** 그동안 화면에서 벌어지는 일. */
  readonly show: string;
  readonly say: string;
}

export interface StoryDraft {
  /** 첫 제목에 대본을 맞춘다. */
  readonly titles: readonly TitleChoice[];
  readonly question: string;
  /** 주제에 어울리는 것이 없으면 null. */
  readonly twist: string | null;
  readonly answer: string;
  readonly parts: readonly StoryPart[];
}

export interface AudienceFinding {
  readonly part: string;
  /** 나가고 싶어진 말(있는 그대로). */
  readonly quote: string;
  readonly kind: AudienceKind;
  readonly reason: string;
  readonly suggestion: string;
}

export interface Audience {
  readonly summary: string;
  /** 반영하고도 남은 지적. */
  readonly findings: readonly AudienceFinding[];
  readonly fixed: readonly AudienceFinding[];
}

export interface Story extends StoryDraft {
  /** 시청자 점검을 끝내지 못했으면 null. */
  readonly audience: Audience | null;
}

export type StoryView = Omit<Story, 'parts'>;

/** 존댓말이 아닌 말투(「~다.」)로 끝난 문장들. */
export function plainSentences(say: string): string[] {
  return (say.match(/[^.!?\n]+[.!?]?/g) ?? []).map((s) => s.trim()).filter((s) => /(?<!니)다[.!?]?$/.test(s));
}

/** 수업의 차례로 지은 제목인가(「1주차」, 「3강」). 수강생이 아니면 누를 이유가 없다. */
export function classOrderTitle(title: string): boolean {
  return /\d+\s*(?:주\s*차|강(?![가-힣])|교시)/.test(title);
}
