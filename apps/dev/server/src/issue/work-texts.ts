import { section } from './text-util.ts';

/** 이슈 에이전트의 순수 함수: 작업 유형, 브랜치 이름, 커밋 제목, 참고 저장소 표기 해석. */

const WORK_TYPE_ALIAS: Readonly<Record<string, string>> = {
  기능: 'feature',
  feat: 'feature',
  버그: 'fix',
  수정: 'fix',
  리팩토링: 'refactor',
  리팩터링: 'refactor',
  문서: 'doc',
  docs: 'doc',
  긴급: 'hotfix',
  핫픽스: 'hotfix',
};

/** `## 작업 유형` 절의 첫 낱말(feature·fix·refactor·doc·hotfix, 한글 표기도 받는다). 없으면 null. */
export function parseWorkType(design: string | null | undefined, allowed: readonly string[]): string | null {
  if (design == null) {
    return null;
  }
  const sec = section(design, '작업 유형');
  if (sec === design.trim()) {
    return null; // 절 없음
  }
  const first = (
    sec
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l !== '') ?? ''
  ).toLowerCase();
  for (const token of first.split(/[^a-z0-9가-힣]+/)) {
    if (token === '') {
      continue;
    }
    const type = Object.hasOwn(WORK_TYPE_ALIAS, token) ? WORK_TYPE_ALIAS[token]! : token;
    if (allowed.includes(type)) {
      return type;
    }
  }
  return null;
}

/**
 * 푸시할 브랜치 이름 정하기: 원격에 같은 이름이 있으면(사람이 쓰는 중이거나 다시 실행) 덮지 않고 `-ai`,
 * 그것도 있으면 `-ai-r<MMddHHmm>`(이 PC 의 시각)으로 구분한다.
 */
export async function uniqueBranch(
  branch: string,
  remoteExists: (branch: string) => boolean | Promise<boolean>,
  now: Date,
): Promise<string> {
  if (!(await remoteExists(branch))) {
    return branch;
  }
  const alt = `${branch}-ai`;
  if (!(await remoteExists(alt))) {
    return alt;
  }
  const two = (n: number) => String(n).padStart(2, '0');
  return `${alt}-r${two(now.getMonth() + 1)}${two(now.getDate())}${two(now.getHours())}${two(now.getMinutes())}`;
}

const COMMIT_TYPES = 'feat|fix|docs|style|refactor|test|chore';
const CONVENTIONAL = new RegExp(`^(${COMMIT_TYPES})(\\([^)]*\\))?!?:\\s.*$`, 'i');
const LOOSE_TYPE = new RegExp(`^(${COMMIT_TYPES})(\\([^)]*\\))?\\s*[:：]\\s*`, 'i');

/** 커밋 첫 줄을 컨벤션(`feat|fix|docs|style|refactor|test|chore: 제목`)으로. 타입이 없으면 작업 유형에서 미루어 붙인다. */
export function conventionalTitle(title: string | null | undefined, workType: string | null | undefined): string {
  const t = (title ?? '').trim();
  if (CONVENTIONAL.test(t)) {
    return t;
  }
  return `${commitTypeFor(workType)}: ${t.replace(LOOSE_TYPE, '')}`;
}

/** 작업 유형 → 커밋 타입(feature→feat, doc→docs, refactor→refactor, 그 밖은 fix). */
export function commitTypeFor(workType: string | null | undefined): string {
  switch (workType ?? '') {
    case 'feature':
      return 'feat';
    case 'refactor':
      return 'refactor';
    case 'doc':
      return 'docs';
    default:
      return 'fix';
  }
}

/**
 * 커밋 메시지에 이 이슈를 닫는 GitHub 낱말(Closes·Fixes·Resolves·Implements #n)이 있는지.
 * 번호만 언급했거나(`Refs #1`) 다른 번호의 앞부분과 겹치면(`#12` 안의 `#1`) 닫는 것으로 치지 않는다.
 */
export function closesIssue(message: string | null | undefined, iid: number): boolean {
  if (message == null || !Number.isSafeInteger(iid)) {
    return false;
  }
  return new RegExp(`\\b(clos(e[sd]?|ing)|fix(e[sd]|ing)?|resolv(e[sd]?|ing)|implement(s|ed|ing)?):?\\s+#${iid}(?!\\d)`, 'i').test(message);
}

/** 피드백 문장에서 `작업 유형: xxx` / `유형: xxx` 부분만 뽑는다(없으면 빈 글). 영문 유형에 붙은 조사(「hotfix로」)는 뗀다. */
export function feedbackTypeLine(feedback: string | null | undefined): string {
  if (feedback == null) {
    return '';
  }
  return /(?:작업\s*)?유형\s*[:：]\s*([A-Za-z]+|[가-힣]+)/.exec(feedback)?.[1] ?? '';
}

export function lastLine(s: string | null | undefined): string {
  if (s == null || s.trim() === '') {
    return '(변경 없음)';
  }
  const lines = s.trim().split('\n');
  return lines[lines.length - 1]!.trim();
}

/** 참고 저장소 한 건. `branch` 가 null 이면 그 프로젝트의 기본 브랜치. */
export interface ReferenceRepo {
  readonly path: string;
  readonly branch: string | null;
}

const HEADING = /^\s*#{1,6}\s*(.*)$/;
const REPO_MENTION =
  /`?([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)`?(?:\s*(?:@([A-Za-z0-9_./-]+)|\*\*([A-Za-z0-9_./-]+)\*\*|([A-Za-z0-9_./-]+)\s*브랜치))?/g;
const FILE_LIKE =
  /\.(java|md|xml|yml|yaml|jsp|js|jsx|ts|tsx|gradle|kt|properties|py|go|rs|rb|php|cs|csproj|toml|json|txt|lock|sql|html|css|scss|sh)$/;

/**
 * 이슈 본문의 「참고 저장소」 절에서 `owner/repo`(+ 브랜치)를 뽑는다. 브랜치 표기는 `` `owner/repo` **main** ``,
 * `owner/repo@main`, `owner/repo main 브랜치` 를 받는다.
 * 절 제목은 「참고 저장소」나 `reference repo` 가 든 마크다운 제목이고, 다음 제목 전까지를 본다.
 */
export function parseReferenceRepos(description: string | null | undefined): ReferenceRepo[] {
  const out: ReferenceRepo[] = [];
  if (description == null || description.trim() === '') {
    return out;
  }
  let inSection = false;
  for (const line of description.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const title = heading[1]!.toLowerCase();
      inSection = title.includes('참고 저장소') || title.includes('참고저장소') || title.includes('reference repo');
      continue;
    }
    if (!inSection) {
      continue;
    }
    for (const m of line.matchAll(REPO_MENTION)) {
      const path = m[1]!;
      if (path.includes('..') || path.endsWith('.')) {
        continue; // `resources/.../dsl` 같은 생략 표기
      }
      if (
        FILE_LIKE.test(path) ||
        path.startsWith('src/') ||
        path.startsWith('docs/') ||
        path.startsWith('jobs/') ||
        path.startsWith('http')
      ) {
        continue; // 파일 경로·URL 은 저장소가 아니다
      }
      if (!out.some((r) => r.path === path)) {
        out.push({ path, branch: m[2] ?? m[3] ?? m[4] ?? null });
      }
    }
  }
  return out;
}
