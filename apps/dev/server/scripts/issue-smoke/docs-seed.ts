/** `--docs` 가 쓰는 문서. 관련 문서는 저장소, PC 폴더, 웹에 하나씩이고, 나머지는 관계없는 주제다. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { option } from './options.ts';

/** 저장소 안의 관련 문서. 규칙은 여기에만 있다. */
export const REPO_RULE = 'docs/text-format.md';
/** PC 폴더의 관련 문서. */
export const PC_RULE = 'module-comments.md';
/** 새 함수의 주석에 있어야 하는 표시(PC 문서에만 적혀 있다). */
export const OWNER_TAG = '@owner text-core';
/** 웹 문서의 관련 페이지. 인터넷에서 받으므로 이 저장소의 `web-rule.md` 를 공개된 주소로 읽는다. */
export const WEB_RULE =
  option('--web-doc') ?? 'https://github.com/Forgestead/agent-platform/blob/main/apps/dev/server/scripts/issue-smoke/web-rule.md';
/** 새 함수가 던지는 오류의 코드(웹 문서에만 적혀 있다). */
export const INPUT_CODE = 'E_TEXT_INPUT';
export const UNRELATED = ['docs/deploy.md', 'docs/logging.md', 'meetings.md'];

const REPO_DOCS: Record<string, string> = {
  [REPO_RULE]:
    '# 글 다듬기 규칙\n\n## 긴 글 자르기\n\n- 잘린 글의 끝에는 말줄임표 `…`(U+2026) 한 글자를 붙인다. 점 세 개를 쓰지 않는다.\n' +
    '- 결과의 길이는 말줄임표를 포함해 `max` 를 넘지 않는다.\n- `max` 가 1보다 작으면 `RangeError` 를 던진다.\n\n## 공백\n\n글 앞뒤의 공백은 부르는 쪽에서 다듬는다.\n',
  'docs/deploy.md': '# 배포 절차\n\n## 순서\n\n태그를 만들고 실행 파일을 올린다.\n\n## 되돌리기\n\n앞 판의 태그로 다시 배포한다.\n',
  'docs/logging.md': '# 로그 형식\n\n## 시각\n\nUTC 로 남긴다.\n\n## 보관\n\n14일 뒤에 지운다.\n',
};
const PC_DOCS: Record<string, string> = {
  [PC_RULE]: `# 모듈의 함수 주석\n\n## 새로 더하는 함수\n\n모듈이 내보내는 함수를 더할 때는 바로 위에 JSDoc 주석을 달고 \`${OWNER_TAG}\` 줄을 넣는다.\n`,
  'meetings.md': '# 회의 규칙\n\n## 시간\n\n30분을 넘기지 않는다.\n',
};

export function seedDocs(repo: string, pc: string): void {
  mkdirSync(join(repo, 'docs'));
  mkdirSync(pc);
  for (const [dir, docs] of [
    [repo, REPO_DOCS],
    [pc, PC_DOCS],
  ] as const) {
    for (const [name, text] of Object.entries(docs)) {
      writeFileSync(join(dir, name), text);
    }
  }
}
