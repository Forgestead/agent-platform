import { YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX } from '../api/lecture.ts';
import type { Chapter } from '../render/captions.ts';
import { chapterLines } from '../render/captions.ts';
import type { UploadMeta } from './youtube-client.ts';

export interface EpisodeMetaInput {
  readonly title: string;
  /** 설명의 본문(공개 준비의 설명, 없으면 편의 목표). */
  readonly goal: string;
  /** 공개 준비의 태그. 과목과 강의 이름 앞에 온다. */
  readonly tags?: readonly string[];
  readonly number: number;
  /** 과목(재생목록) 이름. */
  readonly course: string;
  /** 강의(프로젝트) 이름. */
  readonly lecture: string;
  readonly chapters: readonly Chapter[];
  /** 사람이 넣은 완성 파일의 이름. AI 가 만든 영상이면 null. */
  readonly ownFile: string | null;
}

/** 유튜브는 제목, 설명의 `<`, `>` 를 받지 않는다(invalidTitle, invalidDescription). */
export function ytText(text: string): string {
  return text.replaceAll('<', '‹').replaceAll('>', '›');
}

export function ytTitle(title: string): string {
  const clean = ytText(title.replace(/\s+/g, ' ').trim());
  return [...clean].slice(0, YT_TITLE_MAX).join('');
}

/** 설명이 5000바이트(UTF-8)를 넘으면 글자 단위로 자른다. */
export function ytDescription(text: string): string {
  const clean = ytText(text);
  const enc = new TextEncoder();
  if (enc.encode(clean).length <= YT_DESCRIPTION_MAX_BYTES) {
    return clean;
  }
  let out = '';
  let bytes = 0;
  for (const ch of clean) {
    const n = enc.encode(ch).length;
    if (bytes + n > YT_DESCRIPTION_MAX_BYTES) {
      break;
    }
    out += ch;
    bytes += n;
  }
  return out;
}

const MIMES: Readonly<Record<string, string>> = { mov: 'video/quicktime', webm: 'video/webm' };

/** 영상 하나(강의의 편이 아닌)를 올릴 때의 제목, 설명, 태그. 사람이 만든 완성 파일이면 AI 표시를 하지 않는다. */
export function singleMeta(input: {
  readonly title: string;
  /** 설명의 본문(공개 준비의 설명, 없으면 편의 목표). */
  readonly goal: string;
  /** 공개 준비의 태그. 과목과 강의 이름 앞에 온다. */
  readonly tags?: readonly string[];
  readonly course: string | null;
  readonly chapters: readonly Chapter[];
  readonly ownFile: string | null;
}): UploadMeta {
  const parts = [input.goal.trim()];
  if (input.chapters.length > 0) {
    parts.push(chapterLines(input.chapters));
  }
  if (input.ownFile === null) {
    parts.push('AI 음성과 코드로 그린 화면으로 만든 영상입니다.');
  }
  return {
    title: ytTitle(input.title),
    description: ytDescription(parts.join('\n\n')),
    tags: tagsOf(input.tags, input.course === null ? [] : [input.course]),
    ...madeBy(input.ownFile),
  };
}

/** 쉼표는 유튜브가 태그를 나누는 글자라 뺀다. */
function tagsOf(picked: readonly string[] = [], names: readonly string[]): string[] {
  return [...new Set([...picked, ...names].map((t) => ytText(t).replaceAll(',', ' ').slice(0, 60)))];
}

function madeBy(ownFile: string | null): Pick<UploadMeta, 'synthetic' | 'mime'> {
  return { synthetic: ownFile === null, mime: MIMES[ownFile?.split('.').at(-1) ?? ''] ?? 'video/mp4' };
}

/** 강의의 편을 올릴 때의 제목, 설명(목표, 챕터, 과목과 편), 태그. */
export function episodeMeta(input: EpisodeMetaInput): UploadMeta {
  const parts = [input.goal.trim()];
  if (input.chapters.length > 0) {
    parts.push(chapterLines(input.chapters));
  }
  const where = input.course === input.lecture ? input.course : `${input.course}, ${input.lecture}`;
  parts.push(`${where} ${input.number}편`);
  if (input.ownFile === null) {
    parts.push('강의 정리 노트를 바탕으로 AI 음성과 코드로 그린 도식으로 만든 영상입니다.');
  }
  const tags = tagsOf(input.tags, [input.course, input.lecture]);
  return { title: ytTitle(input.title), description: ytDescription(parts.join('\n\n')), tags, ...madeBy(input.ownFile) };
}
