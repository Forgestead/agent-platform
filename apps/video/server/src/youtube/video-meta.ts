import { YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX } from '../api/lecture.ts';
import type { Chapter } from '../render/captions.ts';
import { chapterLines } from '../render/captions.ts';
import type { UploadMeta } from './youtube-client.ts';

export interface EpisodeMetaInput {
  readonly title: string;
  readonly goal: string;
  readonly number: number;
  /** 과목(재생목록) 이름. */
  readonly course: string;
  /** 강의(프로젝트) 이름. */
  readonly lecture: string;
  readonly chapters: readonly Chapter[];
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

/** 올릴 때의 제목, 설명(목표, 챕터, 과목과 편), 태그. */
export function episodeMeta(input: EpisodeMetaInput): UploadMeta {
  const parts = [input.goal.trim()];
  if (input.chapters.length > 0) {
    parts.push(chapterLines(input.chapters));
  }
  const where = input.course === input.lecture ? input.course : `${input.course}, ${input.lecture}`;
  parts.push(`${where} ${input.number}편`);
  parts.push('강의 정리 노트를 바탕으로 AI 음성과 코드로 그린 도식으로 만든 영상입니다.');
  const tags = [...new Set([input.course, input.lecture].map((t) => ytText(t).slice(0, 60)))];
  return { title: ytTitle(input.title), description: ytDescription(parts.join('\n\n')), tags };
}
