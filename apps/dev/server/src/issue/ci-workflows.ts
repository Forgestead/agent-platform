import { isRecord } from './ci.ts';

/** 이 PR 에서 도는 워크플로 판정(트리거, 브랜치와 경로 거르기). 순수 함수만 둔다. */

/** PR 에 체크를 다는 워크플로 사건. `push` 는 봇이 PR 브랜치에 올리는 푸시(그 커밋의 체크가 PR 에 보인다). */
export type PrEvent = 'pull_request' | 'pull_request_target' | 'push';

export interface WorkflowFile {
  readonly path: string;
  readonly text: string;
}

/** `types` 를 적은 pull_request 워크플로가 이 PR 의 푸시로 도는 종류. */
const RUN_TYPES = new Set(['opened', 'synchronize', 'reopened']);

/**
 * 워크플로 파일 하나가 이 PR 에서 도는가(§2-1): `on` 의 세 모양(글·목록·객체), `types`·`branches`(-ignore)·`paths`(-ignore).
 * `branch` 는 거르기에 견줄 브랜치 — `pull_request`(`_target`)은 PR 의 base, `push` 는 푸시한 브랜치(PR head)다. `push` 에 `tags` 만 있고
 * `branches` 가 없으면 브랜치 푸시에는 돌지 않는다. `push` 의 `paths` 는 PR 전체의 바뀐 파일로 어림한다(푸시 하나의 차이가 아니다).
 * 못 읽는 YAML 은 돈다고 본다 — 체크가 안 생기면 10분 뒤 사람에게 간다(못 읽어서 CI 없음으로 치는 쪽보다 안전).
 */
export function workflowApplies(text: string, event: PrEvent, branch: string, changed: readonly string[]): boolean {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch {
    return true;
  }
  if (!isRecord(doc)) {
    return true;
  }
  // YAML 1.1 은 `on` 을 참(true)으로 읽는다 — 키가 "true" 가 된다
  const on = doc.on ?? doc.true;
  if (typeof on === 'string') {
    return on === event;
  }
  if (Array.isArray(on)) {
    return on.includes(event);
  }
  if (!isRecord(on) || !(event in on)) {
    return false;
  }
  const f = on[event];
  if (!isRecord(f)) {
    return true; // `pull_request:`(값 없음)
  }
  if (event !== 'push' && Array.isArray(f.types) && !f.types.some((t) => RUN_TYPES.has(String(t)))) {
    return false;
  }
  const byBranch = Array.isArray(f.branches) || Array.isArray(f['branches-ignore']);
  if (event === 'push' && !byBranch && (Array.isArray(f.tags) || Array.isArray(f['tags-ignore']))) {
    return false; // 태그 푸시에만 도는 워크플로
  }
  // 거르기는 「확실히 안 맞을 때」만 워크플로를 뺀다 — 모르는 패턴(`matchList` 의 null)은 도는 쪽으로 본다
  if (Array.isArray(f.branches) && matchList(f.branches, branch) === false) {
    return false;
  }
  if (Array.isArray(f['branches-ignore']) && matchList(f['branches-ignore'], branch) === true) {
    return false;
  }
  const paths = f.paths;
  if (Array.isArray(paths) && changed.every((p) => matchList(paths, p) === false)) {
    return false;
  }
  // 바꾼 파일이 0개면 every 가 참이라 「돌지 않음」 — GitHub 도 바꾼 파일이 없는 PR 에서 paths 거르기 워크플로를 돌리지 않는다
  const ignored = f['paths-ignore'];
  if (Array.isArray(ignored) && changed.every((p) => matchList(ignored, p) === true)) {
    return false;
  }
  return true;
}

/**
 * GitHub 거르기 목록: 앞에서부터 보고, `!` 로 시작하면 맞은 것을 뺀다. 돌려주는 값: 맞음 · 안 맞음 · null(모름).
 * 패턴 하나는 `Bun.Glob` 으로 보는데 GitHub 의 문법과 뜻이 갈리는 패턴(`globMatch` 의 null)은 맞는지 알 수 없다 — 그런 패턴이
 * 결과를 바꿀 수 있으면 null 이다. 부르는 쪽은 null 을 「워크플로가 돈다」로 읽는다: 잘못 「돈다」로 보면 기다리다 사람에게 가고,
 * 잘못 「안 돈다」로 보면 CI 가 있는 PR 을 「CI 없음」으로 읽는다.
 */
export function matchList(patterns: readonly unknown[], value: string): boolean | null {
  // 지금까지의 결과가 될 수 있는 값: 맞음(yes)·안 맞음(no). 둘 다면 모름
  let yes = false;
  let no = true;
  for (const raw of patterns) {
    const negated = typeof raw === 'string' && raw.startsWith('!');
    // 글이 아닌 항목(`- 1.0` 은 YAML 이 숫자 1 로 읽는다)은 원래 글자를 알 수 없다
    const m = typeof raw === 'string' ? globMatch(negated ? raw.slice(1) : raw, value) : null;
    if (m === false) {
      continue;
    }
    if (negated) {
      no = true;
      yes = m === null ? yes : false;
    } else {
      yes = true;
      no = m === null ? no : false;
    }
  }
  return yes && no ? null : yes;
}

/**
 * 패턴 하나가 값에 맞는가. GitHub 의 거르기 문법(`*`·`**`·`?`·`+`·`[]`·`!`)과 `Bun.Glob` 이 같은 뜻으로 읽는 패턴만 판정하고,
 * 뜻이 갈리는 것은 null(모름)이다(Bun 1.3 실측):
 * - `?`·`+` — GitHub 은 앞 글자의 반복 횟수(0~1회·1회 이상), glob 은 `?` 가 아무 한 글자·`+` 는 글자 그대로
 * - `{`·`}` — glob 의 묶음(`{a,b}`), GitHub 에는 없다
 * - `\` — 특수 문자 풀기의 범위가 같은지 재지 않았다
 * - `[…]` 안에 영문·숫자·`-` 가 아닌 것(`[!a]`·`[^a]` 는 glob 의 부정), 짝이 맞지 않는 `[`·`]`
 * - 경로 조각 하나를 통째로 차지하지 않는 `**`(`**.js`·`releases/**-alpha`) — GitHub 은 `/` 를 넘어 맞추고 glob 은 `*` 로 읽는다
 * - `!` 를 뗀 뒤에도 `!` 로 시작하는 패턴, 빈 패턴
 */
function globMatch(pattern: string, value: string): boolean | null {
  return globSyntaxUnknown(pattern) ? null : new Bun.Glob(pattern).match(value);
}

/**
 * `Bun.Glob` 과 GitHub 의 거르기 문법이 뜻을 달리 읽는 패턴인가(위 `globMatch` 의 목록). 자동 병합의 위험 경로(`merge-gate.ts`)도
 * 이것을 지나지 못한 줄은 저장하지 않는다 — 같은 패턴이 두 곳에서 다른 뜻이 되지 않게.
 */
export function globSyntaxUnknown(pattern: string): boolean {
  if (pattern === '' || pattern.startsWith('!') || /[?+{}\\]/.test(pattern)) {
    return true;
  }
  if (/[[\]]/.test(pattern.replace(/\[[A-Za-z0-9-]+\]/g, ''))) {
    return true;
  }
  return /\*{3}|[^/]\*\*|\*\*[^/]/.test(pattern);
}

/**
 * 이 PR 에서 도는 워크플로 경로: PR head 의 파일 중 `pull_request`(base 로 거름)나 `push`(PR 브랜치로 거름)로 도는 것 + base 의
 * 파일 중 `pull_request_target` 으로 도는 것(경로 중복 없이, head 쪽 먼저). `disabled`(꺼진 워크플로 경로)에 든 것만 뺀다 —
 * 켜진 목록으로 거르면 이 PR 이 처음 더한(아직 등록되지 않은) 워크플로가 빠져 CI 가 있는 PR 을 「CI 없음」으로 읽는다(N10).
 */
export function workflowsApplying(
  head: readonly WorkflowFile[],
  baseFiles: readonly WorkflowFile[],
  base: string,
  changed: readonly string[],
  disabled: ReadonlySet<string> | null,
  headBranch: string,
): string[] {
  const out: string[] = [];
  const add = (path: string): void => {
    if (!out.includes(path) && !(disabled?.has(path) ?? false)) {
      out.push(path);
    }
  };
  for (const w of head) {
    if (workflowApplies(w.text, 'pull_request', base, changed) || workflowApplies(w.text, 'push', headBranch, changed)) {
      add(w.path);
    }
  }
  for (const w of baseFiles) {
    if (workflowApplies(w.text, 'pull_request_target', base, changed)) {
      add(w.path);
    }
  }
  return out;
}
