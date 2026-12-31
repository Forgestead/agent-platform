/** 「공개 준비」: 유튜브에 올리기 전에 고르고 다듬는 썸네일, 제목, 설명, 태그. 화면도 이 타입을 읽는다. */

/** 썸네일 문구의 한계: 작은 크기에서도 읽히게 짧은 두 줄까지. */
export const THUMB_LINES_MAX = 2;
export const THUMB_LINE_CHARS = 10;
export const KIT_CHOICES = 3;
/** 유튜브는 태그를 모두 합쳐 500자까지 받는다. 과목과 강의 이름이 더 붙으므로 남겨 둔다. */
export const KIT_TAGS_MAX = 15;
export const KIT_TAG_CHARS = 30;
export const KIT_TAGS_TOTAL = 350;
export const KIT_DESCRIPTION_MAX = 1000;

/** 후보에서 다시 만들 부분. */
export const KIT_PARTS = ['all', 'thumbnails', 'titles'] as const;
export type KitPart = (typeof KIT_PARTS)[number];

/** 썸네일의 문구와 바탕 장면. `**` 로 감싼 곳은 강조색이다. */
export interface ThumbnailDesign {
  /** 문구. 줄바꿈으로 두 줄까지. */
  readonly text: string;
  readonly sceneId: string;
  /** 바탕으로 쓸 박자(1부터). */
  readonly beat: number;
}

export interface ThumbnailChoice extends ThumbnailDesign {
  readonly why: string;
  /** 그린 그림의 이름(편 폴더의 `thumbs/` 안). */
  readonly file: string;
}

export interface TitleChoice {
  readonly title: string;
  readonly why: string;
}

/** 편에 남기는 공개 준비. */
export interface PublishKit {
  /** 완성 파일을 넣은 편은 바탕으로 쓸 장면이 없어 비어 있다. */
  readonly thumbnails: readonly ThumbnailChoice[];
  readonly titles: readonly TitleChoice[];
  readonly description: string;
  readonly tags: readonly string[];
  /** 고른 썸네일의 차례(0부터). null 이면 직접 넣은 그림이나 영상의 첫 그림이다. */
  readonly thumbnail: number | null;
  /** 고른 제목의 차례(0부터). */
  readonly title: number;
}

export interface ThumbnailView extends ThumbnailChoice {
  readonly url: string;
}

export interface PublishKitView extends Omit<PublishKit, 'thumbnails'> {
  readonly thumbnails: readonly ThumbnailView[];
  /** 직접 넣은 그림. 없으면 null. */
  readonly ownImageUrl: string | null;
}

/** 사람이 바꾸는 칸. 준 것만 바뀐다. */
export interface PublishKitPatch {
  readonly thumbnail?: number | null;
  readonly title?: number;
  /** 제목 후보의 글(차례대로 모두). */
  readonly titles?: readonly string[];
  readonly description?: string;
  readonly tags?: readonly string[];
}

/** 문구의 줄(강조 표시를 뺀 글). */
export function thumbLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replaceAll('**', '').trim())
    .filter((l) => l !== '');
}

/** 문구가 썸네일에 맞지 않으면 그 이유. */
export function thumbTextProblem(text: string): string | null {
  const lines = thumbLines(text);
  if (lines.length === 0) {
    return '썸네일 문구를 입력하세요.';
  }
  if (lines.length > THUMB_LINES_MAX || lines.some((l) => [...l].length > THUMB_LINE_CHARS)) {
    return `썸네일 문구는 ${THUMB_LINES_MAX}줄까지, 한 줄에 ${THUMB_LINE_CHARS}자까지입니다.`;
  }
  return null;
}

/** 태그가 유튜브의 한계에 맞지 않으면 그 이유. */
export function tagsProblem(tags: readonly string[]): string | null {
  if (tags.length > KIT_TAGS_MAX || tags.some((t) => [...t].length > KIT_TAG_CHARS) || tags.join('').length > KIT_TAGS_TOTAL) {
    return `태그는 ${KIT_TAGS_MAX}개까지, 하나에 ${KIT_TAG_CHARS}자까지, 모두 합쳐 ${KIT_TAGS_TOTAL}자까지입니다.`;
  }
  return null;
}
