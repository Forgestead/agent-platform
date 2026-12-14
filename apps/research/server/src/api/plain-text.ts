/**
 * 기록 글을 다른 자리(문맥 프롬프트, 새 실험 아이디어 칸)에 평문으로 옮길 때 쓰는 함수. 서버와 화면이 함께 쓴다
 * (시험: server/test/plain-text.test.ts). 이 폴더의 규칙대로 아무것도 가져오지 않는다.
 */

/** 줄 앞의 마크다운 기호: 머리(`# `), 목록(`- `), 인용(`> `). 기호 뒤에 빈칸이 있을 때만(`#3`, `-0.05`, `>=` 는 글이다). */
const LINE_MARKS = /^\s*(?:#{1,6}\s+|-\s+|>(?:\s+|$))+/;

/** 줄 앞의 머리, 목록, 인용 기호와 굵게(`**`)를 뗀다. 줄바꿈은 그대로 둔다(한 줄로 접는 것은 부르는 쪽이 한다). */
export function stripMarkdown(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(LINE_MARKS, '').replace(/\*\*/g, ''))
    .join('\n');
}
