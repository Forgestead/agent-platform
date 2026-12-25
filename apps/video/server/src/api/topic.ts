/** 주제 후보: 보드의 맨 앞에 쌓아 두고, 고르면 프로젝트가 된다. */

export const TOPIC_SOURCES = ['PERSON', 'CLAUDE'] as const;
export type TopicSource = (typeof TOPIC_SOURCES)[number];

export interface TopicView {
  readonly id: number;
  readonly title: string;
  /** 다룰 내용이나 떠오른 이유(사람이 적거나 Claude 가 적는다). */
  readonly note: string;
  readonly source: TopicSource;
  readonly createdAt: number;
}

/** 후보 추천을 요청할 때 적는 방향의 길이. */
export const TOPIC_HINT_MAX_CHARS = 300;
/** 쌓아 둘 수 있는 후보의 수. */
export const TOPICS_MAX = 50;
export const TOPIC_NOTE_MAX_CHARS = 1000;
