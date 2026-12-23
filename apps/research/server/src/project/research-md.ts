/**
 * RESEARCH.md(연구 개요) 다루기. 파일 자체는 사람과 Claude 가 쓰고, 서버는 읽어서 한 줄과 요약을 뽑는다.
 */
export const RESEARCH_MD = 'RESEARCH.md';

/** 개요 요약의 길이(시스템 프롬프트 덧붙임에 넣는다). */
export const SUMMARY_CHARS = 1500;

/**
 * 「연구 질문」 한 줄: 제목에 「질문」이 든 절 아래 첫 글 줄(목록 기호, 굵게 표시는 뗀다). 없으면 null.
 */
export function extractQuestion(markdown: string): string | null {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s.*(질문|question)/i.test(l.trim()));
  if (start < 0) {
    return null;
  }
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) {
      return null;
    }
    const text = line
      .replace(/^([-*+]|\d+\.)\s+/, '')
      .replace(/^>\s*/, '')
      .replaceAll('**', '')
      .trim();
    if (text !== '' && !text.startsWith('<!--')) {
      return text.length > 300 ? `${text.slice(0, 299)}…` : text;
    }
  }
  return null;
}

/** 요약: 앞 {@link SUMMARY_CHARS}자. 넘치면 줄였다고 밝힌다. */
export function summarize(markdown: string, max = SUMMARY_CHARS): string {
  const text = markdown.trim();
  return text.length <= max ? text : `${text.slice(0, max)}\n…(뒤는 RESEARCH.md 를 읽는다)`;
}
