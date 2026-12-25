import { section } from '../research/texts.ts';

/** 계획 초안(조사가 쓴 문서)을 읽는다. 형식은 `research/prompts.ts` 의 `PLAN_FORMAT` 이 정한다. */

export interface DraftIssue {
  readonly title: string;
  readonly body: string;
}

export interface Draft {
  readonly title: string | null;
  readonly summary: string;
  readonly issues: readonly DraftIssue[];
}

/** 한 계획의 이슈 수 상한 */
export const MAX_PLAN_ISSUES = 20;
export const MAX_ISSUE_TITLE = 255;
export const MAX_ISSUE_BODY = 30_000;

const FENCE = /^\s*(```|~~~)/;
const ISSUE_HEAD = /^###\s+(?:\d+[.)]\s*)?(.+?)\s*$/;

/** 이슈를 하나도 찾지 못하면 `issues` 가 비어 있다. */
export function parseDraft(md: string): Draft {
  const issues: { title: string; lines: string[] }[] = [];
  let title: string | null = null;
  let inIssues = false;
  let fence: string | null = null;
  for (const line of md.split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1];
    if (mark !== undefined) {
      fence = fence === null ? mark : fence === mark ? null : fence;
    } else if (fence === null) {
      if (title === null && /^#\s+\S/.test(line)) {
        title = line.replace(/^#\s+/, '').trim();
        continue;
      }
      if (/^##\s/.test(line)) {
        inIssues = /^##\s+이슈\s*$/.test(line);
        continue;
      }
      const head = inIssues ? ISSUE_HEAD.exec(line) : null;
      if (head !== null) {
        issues.push({ title: head[1]!.slice(0, MAX_ISSUE_TITLE), lines: [] });
        continue;
      }
    }
    if (inIssues) {
      issues.at(-1)?.lines.push(line);
    }
  }
  return {
    title,
    summary: section(md, '요약'),
    issues: issues.slice(0, MAX_PLAN_ISSUES).map((i) => ({ title: i.title, body: i.lines.join('\n').trim().slice(0, MAX_ISSUE_BODY) })),
  };
}
