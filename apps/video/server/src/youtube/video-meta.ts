import { YT_DESCRIPTION_MAX_BYTES, YT_TITLE_MAX } from '../api/lecture.ts';
import type { Chapter } from '../render/captions.ts';
import { chapterLines } from '../render/captions.ts';
import type { UploadMeta } from './youtube-client.ts';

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

/** 유튜브에 올릴 때의 제목, 설명, 태그. 차례 번호와 묶음 이름은 적지 않는다. 사람이 만든 완성 파일이면 AI 표시를 하지 않는다. */
export function videoMeta(input: {
  readonly title: string;
  /** 설명의 본문(공개 준비의 설명, 없으면 편의 목표). */
  readonly goal: string;
  /** 공개 준비의 태그. 재생목록 이름 앞에 온다. */
  readonly tags?: readonly string[];
  /** 재생목록 이름. 재생목록에 넣지 않는 쇼츠면 null. */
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
