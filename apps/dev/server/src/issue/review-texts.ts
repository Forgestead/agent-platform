import { listUpTo5 } from './pr-reasons.ts';
import { abbreviate } from './text-util.ts';

/** PR 리뷰(3.6.0)의 순수 함수: 까닭, 시험/설정 경로 판정, PR 코멘트에 싣는 글. */

// ---------------------------------------------------------------- PR 리뷰(3.6.0): 까닭 · 경로 판정 · PR 코멘트에 싣는 글

/** 이 head 는 이미 리뷰했고 지적이 있었다 — 같은 커밋을 다시 리뷰하지 않는다(사람이 「병합」을 누른 뒤의 재확인 등). */
export function reasonReviewed(count: number): string {
  return `리뷰 지적 ${count}건 — 이미 리뷰한 커밋, 사람 확인`;
}

/** 이 head 의 리뷰는 온전히 돌지 않았다 — 같은 커밋을 다시 리뷰하지 않는다. */
export function reasonReviewedBroken(why: string | null | undefined): string {
  const w = (why ?? '').trim();
  return `리뷰가 온전하지 않았던 커밋 — 다시 리뷰하지 않음, 사람 확인${w === '' ? '' : `: ${abbreviate(w, 200)}`}`;
}

/** 리뷰가 온전히 돌지 않았다(리뷰 세션 오류·시간 초과·결과를 읽지 못함·규칙 검토 실패 …) — 판정 없이 사람에게. */
export function reasonReviewBroken(why: string | null | undefined): string {
  const w = (why ?? '').trim();
  return `리뷰가 온전히 돌지 않음${w === '' ? '' : `: ${abbreviate(w, 200)}`} — 사람 확인`;
}

/** 리뷰할 작업트리가 PR head 가 아니거나(`null`) 안 올린 변경이 남아 있다 — PR 에 없는 코드를 리뷰하지 않는다. */
export function reasonReviewTree(local: readonly string[] | null): string {
  return local === null
    ? '리뷰하지 않음 — 작업트리가 PR head 와 다름(「피드백」으로 다시 맞추거나 GitHub 에서 확인하세요)'
    : `리뷰하지 않음 — 작업트리에 안 올린 변경이 남음: ${listUpTo5(local)}`;
}

/** PR 이 리뷰 세션의 설정·지침 파일을 바꿨다 — 리뷰어를 약하게 만들 수 있으니 리뷰를 돌리지 않고 사람이 본다. */
export function reasonReviewConfig(files: readonly string[]): string {
  return `리뷰 설정 파일이 바뀜(${listUpTo5(files)}) — 자동 리뷰를 건너뜀, 사람 확인`;
}

export function reasonReviewTooBig(lines: number, max: number): string {
  return `변경이 커서 리뷰하지 않음(${lines}줄, 상한 ${max}줄) — 사람 확인`;
}

export function reasonReviewFixMax(max: number): string {
  return `리뷰 지적 — 자동 수정 ${max}회를 다 씀`;
}

export function reasonReviewRebuttal(text: string): string {
  return `리뷰 지적에 반박 — 사람 판단: ${abbreviate(text, 300)}`;
}

/**
 * 시험 폴더 조각. `/code-review` low 가 빼는 목록을 다 알 수 없어 넓게 잡는다(PR #33 리뷰: 넓을수록 관문은 low 가 읽지 않았을 수 있는 파일이
 * 있다고 보고 medium 으로 돌리거나 보류한다 — 좁으면 low 가 읽지 않은 파일을 읽었다고 본다).
 */
const TEST_DIRS: ReadonlySet<string> = new Set([
  'test',
  'tests',
  'spec',
  '__tests__',
  'fixtures',
  '__fixtures__',
  'testdata',
  '__mocks__',
  '__snapshots__',
]);

function pathParts(path: string): string[] {
  return path
    .replaceAll('\\', '/')
    .split('/')
    .filter((p) => p !== '' && p !== '.');
}

/**
 * low 수준의 리뷰가 읽지 않는 경로인가(시험 파일): `test/`·`tests/`·`spec/`·`__tests__/`·`fixtures/`·`testdata/` 아래,
 * 또는 이름이 `*_test.*`·`*.test.*`·`*.spec.*`·`test.*`·`tests.*`·`spec.*`·`specs.*`·`test_*.*`(3.9.1: 루트 `test.js` 를
 * low 리뷰는 건너뛰는데 여기서 빠져 관문이 통과시켰다, 실측). 범위 파일이 모두 이런 경로면 low 는 아무것도 보지 않으니 medium 으로 올려 돌린다.
 * 대소문자는 가리지 않는다(넓게 잡는 쪽이 안전하다 — 잘못 잡아도 더 넓게 보는 수준으로 돌 뿐이다).
 */
export function isTestPath(path: string): boolean {
  const parts = pathParts(path).map((p) => p.toLowerCase());
  const name = parts.pop();
  if (name === undefined) {
    return false;
  }
  return (
    parts.some((p) => TEST_DIRS.has(p)) ||
    /(_test|\.test|\.spec)\.[^.]/.test(name) ||
    /^(tests?|specs?)\.[^.]/.test(name) ||
    /^test_[^.]+\.[^.]/.test(name) ||
    name.endsWith('.snap')
  );
}

const REVIEW_CONFIG_NAMES: ReadonlySet<string> = new Set(['claude.md', 'claude.local.md', 'agents.md', 'review.md', '.gitattributes']);

/**
 * 리뷰 세션이 읽는 설정·지침 파일인가: `.claude` 조각이 든 경로(폴더·링크 자신 포함), `CLAUDE.md`·`CLAUDE.local.md`·`AGENTS.md`·`REVIEW.md`,
 * `.gitattributes`(diff 를 숨길 수 있다 — `*.ts -diff`). 어느 깊이든, 대소문자를 가리지 않고(macOS·Windows 에서는 `claude.md` 도 같은 파일이다).
 * PR 이 이런 파일을 바꾸면 리뷰어가 그 PR 이 쓴 지침을 따르게 되므로 리뷰를 돌리지 않는다.
 */
export function isReviewConfigPath(path: string): boolean {
  const parts = pathParts(path).map((p) => p.toLowerCase());
  const name = parts.at(-1);
  return name !== undefined && (parts.includes('.claude') || REVIEW_CONFIG_NAMES.has(name));
}

/** PR 코멘트 표의 「지적」 칸에 싣는 요약의 길이 상한(첫 문장을 이 길이에서 자른다). */
export const COMMENT_SUMMARY_MAX = 160;

const HOME_PATHS: readonly RegExp[] = [/\/(?:Users|home)\/[^/\s]+/g, /[A-Za-z]:[\\/]Users[\\/][^\\/\s]+/g];
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]]+/gi;
/** 줄바꿈·탭을 포함한 제어 문자(자리표시로 쓰는 NUL 포함) */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;
const ZWSP = '​';

/** 글에서 이 PC 의 절대 경로(준 뿌리들 + 사용자 홈 꼴)를 `…` 로 바꾼다. 긴 뿌리부터(겹치는 표기 — `/private/var` 와 `/var`). */
function stripRoots(text: string, roots: readonly string[]): string {
  let t = text;
  const all = roots.flatMap((r) => [r, r.replaceAll('\\', '/')]).filter((r) => r.length > 1);
  for (const root of [...new Set(all)].sort((a, b) => b.length - a.length)) {
    t = t.replaceAll(root, '…');
  }
  for (const re of HOME_PATHS) {
    t = t.replace(re, '…');
  }
  return t;
}

/** 비밀 꼴을 가린 자리에 남기는 글. */
const MASKED = '[가림]';

/**
 * 꼴이 정해진 비밀: 개인 키 블록(끝 표시가 없으면 글 끝까지), GitHub 토큰(`ghp_`·`gho_`·`ghu_`·`ghs_`·`ghr_`·`github_pat_`),
 * `sk-ant-…`·`sk-…` 키, Slack 토큰(`xoxb-` …), AWS 접근 키 id(`AKIA…`). 모두 되짚기가 길이에 비례하게 썼다(한 자리에서 한 번 훑는다).
 */
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}(?![0-9A-Z])/g,
];
/** 꼴이 정해지지 않은 비밀의 후보: 영숫자와 base64 글자(`+/_-`)가 32자 넘게 이어진 덩어리(뒤의 `=` 채움까지). */
const LONG_RUN = /[A-Za-z0-9+/_-]{32,}={0,2}/g;

/**
 * 긴 덩어리가 비밀로 보이는가 — 보통 글·파일 경로를 가리지 않으려는 어림이다.
 * - 구분 글자 없이 32자 넘게 이어진 조각에 숫자가 셋 넘게 있다: 16진 덩어리(해시·키 — 40자 git SHA 도 가린다), base32·영숫자 키.
 *   긴 식별자(`handleUserAuthenticationTokenRefresh`)는 숫자가 드물어 걸리지 않는다.
 * - 또는 40자 이상이고 글자 갈래가 자주 바뀐다(`classChangeRatio` 0.45 이상): base64 덩어리(`/`·`+` 로 조각이 끊기는 것까지).
 *   낱말을 이은 경로·식별자(`src/test/java/com/acme/OAuth2LoginControllerTest`)·낙타 표기 식별자는 0.35 아래라 걸리지 않는다.
 */
function looksSecret(run: string): boolean {
  if (run.split(/[+/_=-]+/).some((piece) => piece.length >= 32 && (piece.match(/\d/g)?.length ?? 0) >= 3)) {
    return true;
  }
  return run.length >= 40 && classChangeRatio(run) >= 0.45;
}

/**
 * 이웃한 영숫자 두 글자의 갈래(대문자·소문자·숫자)가 다른 비율(구분 글자를 사이에 둔 짝은 세지 않는다).
 * 무작위 base64 는 0.65 안팎(40자에서 표준편차 0.08)이고, 낱말을 이은 경로·식별자는 낱말마다 한두 번만 바뀐다(0.2~0.35).
 */
function classChangeRatio(run: string): number {
  let pairs = 0;
  let changes = 0;
  let prev = 0;
  for (let i = 0; i < run.length; i++) {
    const c = run.charCodeAt(i);
    const cls = c >= 48 && c <= 57 ? 1 : c >= 65 && c <= 90 ? 2 : c >= 97 && c <= 122 ? 3 : 0;
    if (cls !== 0 && prev !== 0) {
      pairs++;
      if (cls !== prev) {
        changes++;
      }
    }
    prev = cls;
  }
  return pairs === 0 ? 0 : changes / pairs;
}

/**
 * 글 안의 비밀 꼴을 `[가림]` 으로 바꾼다 — PR 코멘트처럼 사람 확인 없이 공개되는 글에 쓴다(`commentSafe`·`commentPath`).
 * 리뷰 세션은 읽기 전용이지만 이 PC 의 파일을 읽을 수 있어, 주입된 지시가 토큰을 지적 요약에 인용하게 만들 수 있다. 꼴로 거르는 것이라
 * 완전하지 않다(짧은 비밀·낱말로 된 비밀번호는 못 가린다) — 사고를 줄이는 막이다. 화면에만 보이는 원문·요약에는 쓰지 않는다.
 */
export function maskSecrets(text: string): string {
  let t = text;
  for (const shape of SECRET_SHAPES) {
    t = t.replace(shape, MASKED);
  }
  return t.replace(LONG_RUN, (run) => (looksSecret(run) ? MASKED : run));
}

/** 첫 문장으로 치는 가장 짧은 길이 — 이보다 앞에서 끊기는 마침 부호(`e.g. `·`1. `)는 넘긴다. */
const SENTENCE_MIN = 8;

/** 첫 문장(마침 부호 뒤에 공백이나 끝이 오는 자리까지). 그런 자리가 없으면 글 전체. */
function firstSentence(text: string): string {
  for (const m of text.matchAll(/[.!?。](?=\s|$)/g)) {
    const end = m.index + 1;
    if (end >= SENTENCE_MIN) {
      return text.slice(0, end);
    }
  }
  return text;
}

/**
 * 모델이 쓴 글(리뷰 지적의 요약)을 PR 코멘트 표의 한 칸에 실을 수 있게 무른다 — 그 글은 사람 확인 없이 공개 PR 에 게시된다.
 * - 첫 문장만, `max` 자까지. 줄바꿈·제어 문자는 공백으로.
 * - 이 PC 의 절대 경로(`roots` — 홈·작업 디렉터리, 그리고 `/Users/<이름>` 꼴)는 `…` 로.
 * - `@이름`(알림이 간다)·`#숫자`·`GH-숫자`(다른 이슈에 역링크)는 폭 없는 공백을 끼워 끊는다.
 * - 그림·링크 문법(`![`·`](`)은 괄호를 무르고, `http(s)://` 주소는 코드 스팬으로(그림은 GitHub 의 프록시가 그 주소를 부른다 — 글이 밖으로 나간다).
 * - `<`·`>`·`&` 는 엔티티로(HTML 을 끼워 넣지 못하게), `|` 는 `\|`(표가 깨지지 않게), 백틱은 `'` 로(코드 스팬을 열어 위의 무름을 비켜 가지 못하게).
 * - 비밀 꼴(토큰·키·긴 16진/base64 덩어리)은 `[가림]` 으로(`maskSecrets`) — 자르기 전에 가린다(잘린 토큰의 앞부분이 남지 않게).
 */
export function commentSafe(text: string | null | undefined, roots: readonly string[] = [], max: number = COMMENT_SUMMARY_MAX): string {
  let t = maskSecrets(
    stripRoots(text ?? '', roots)
      .replace(CONTROL_CHARS, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  t = firstSentence(t);
  if (t.length > max) {
    t = `${t.slice(0, max)}…`;
  }
  const urls: string[] = [];
  t = t.replace(URL_IN_TEXT, (url) => {
    urls.push(url);
    return `\u0000${urls.length - 1}\u0000`;
  });
  t = t
    .replaceAll('`', "'")
    .replaceAll('\\', '\\\\')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('@', `@${ZWSP}`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/\bGH-(?=\d)/gi, (m) => `${m}${ZWSP}`)
    .replaceAll('![', '!\\[')
    .replaceAll('](', ']\\(');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codeSpan(urls[Number(i)] ?? ''));
}

/**
 * 글을 코드 스팬으로(표 칸 안) — 백틱·제어 문자를 빼고 `|` 를 무른다. 코드 스팬 안에서는 멘션·링크·HTML 이 먹지 않는다.
 * `\` 는 `/` 로 바꾼다: 코드 스팬 안의 `\` 는 무를 수 없고, `…\` 바로 뒤에 무른 `\|` 가 오면 표가 `\\` 를 한 짝으로 읽어 칸이 갈린다.
 */
export function codeSpan(text: string): string {
  const t = text.replace(CONTROL_CHARS, ' ').replaceAll('`', '').replaceAll('\\', '/').replaceAll('|', '\\|').trim();
  return t === '' ? '' : `\`${t}\``;
}

/**
 * PR 코멘트에 싣는 파일 경로: 이 PC 의 절대 경로를 지우고 코드 스팬으로. 줄 번호가 있으면 `경로:줄`.
 * 경로 칸도 모델이 쓴 글이다(범위 밖 지적의 경로는 범위 파일과 맞춰 보지도 않는다) — 비밀 꼴을 가린다.
 */
export function commentPath(file: string, line: number | null, roots: readonly string[] = []): string {
  const path = maskSecrets(stripRoots(file, roots).replaceAll('\\', '/'));
  return codeSpan(line === null ? path : `${path}:${line}`);
}
