import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 제품 틀(세 제품이 같게 두는 파일)이 있는 폴더. 제품은 `@forgestead/agent-core/product/template/<이름>` 으로 읽고,
 * `product-check.ts` 가 제품 저장소의 파일을 이 틀과 맞춰 본다.
 *
 * - `gitignore.txt`, `gitattributes.txt`: 제품 `.gitignore`, `.gitattributes` 에 꼭 있어야 하는 줄
 *   (점으로 시작하는 이름으로 두면 core 저장소 자신에 걸리므로 `.txt` 로 둔다)
 * - `pull_request_template.md`: `.github/pull_request_template.md`
 * - `ci.yml`: `.github/workflows/ci.yml`
 * - `claude-md-rules.md`: `.claude/rules/claude-md-rules.md`(core 자신의 같은 파일과 글자까지 같다)
 * - `CLAUDE.skeleton.md`: 제품 `CLAUDE.md` 의 절 이름과 순서(`CLAUDE.md` 로 두면 Claude Code 가 지침으로 싣는다)
 * - `tokens.css`: 화면 앱 `web/src/styles/ui.css` 맨 앞의 공통 토큰 두 블록
 */
export const TEMPLATE_DIR = join(import.meta.dir, 'template');

/** 틀 파일 이름. */
export type TemplateName =
  | 'gitignore.txt'
  | 'gitattributes.txt'
  | 'pull_request_template.md'
  | 'ci.yml'
  | 'claude-md-rules.md'
  | 'CLAUDE.skeleton.md'
  | 'tokens.css';

/** 틀 파일을 글로 읽는다. 줄 끝은 LF 로 맞춘다(Windows 체크아웃의 CRLF). */
export function readTemplate(name: TemplateName): string {
  return toLf(readFileSync(join(TEMPLATE_DIR, name), 'utf8'));
}

/** CRLF 를 LF 로 바꾼다. 줄 끝만 다른 두 파일을 같은 글로 본다. */
export function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}
