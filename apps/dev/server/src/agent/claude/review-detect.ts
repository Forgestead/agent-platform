import type { StreamMessage } from '@forgestead/agent-core/claude/stream.ts';

import type { ReviewLevel } from '../../api/agent.ts';
import type { ReviewPass } from '../coding-agent.ts';
import { countDenials, finalText, initOf, isRecord, resultOf, short, strings, toolResults, toolUses } from './review-messages.ts';
import { isCapped, parseFindings } from './review-parse.ts';

/**
 * 리뷰 한 차례의 스트림을 보고 「온전히 돌았는가」를 가린다(순수 함수). 리뷰가 조용히 헛돌았는데(명령을 부르지 않음·다른 범위를 읽음·
 * 파일 내용만 보고 답함) 그 결과를 「지적 없음」으로 읽으면 리뷰하지 않은 PR 이 통과한다 — 그래서 실제로 실행됐다는 증거를 스트림에서 찾는다.
 *
 * 조건과 메시지 모양은 Claude Code 2.1.337(SDK 0.3.336)에서 엔진과 같은 옵션으로 뜬 스트림을 보고 정했다
 * (고정 자료 `test/fixtures/review/*.json`). 공식 문서에 없는 계약이라 Claude Code 를 올리면 `bun run engine:smoke review` 로 다시 본다.
 */

export interface DetectContext {
  readonly level: ReviewLevel;
  /** 비교 기준(merge-base)의 전체 SHA. */
  readonly base: string;
  /** 작업트리 경로(여러 표기 가능 — 원문의 절대 경로를 상대 경로로 바꿀 때 쓴다). */
  readonly cwd: string | readonly string[];
}

/** 명령에서 기준 커밋으로 알아보는 최소 길이(전체 SHA 를 줄여 적은 것도 받는다). */
const BASE_PREFIX = 12;

const SKILL = 'code-review';

/** init 메시지에 `Skill` 도구와 `code-review` 명령이 있는가(없으면 이 Claude Code 로는 `/code-review` 를 부를 수 없다). init 이 없으면 null. */
export function codeReviewAvailable(messages: readonly StreamMessage[]): boolean | null {
  const init = initOf(messages);
  if (init === null) {
    return null;
  }
  return strings(init.tools).includes('Skill') && strings(init.slash_commands).includes(SKILL);
}

/**
 * `/code-review` 차례. `ran=true` 는 아래가 **모두** 맞을 때다:
 * 1. init 의 도구에 `Skill`, 명령에 `code-review`.
 * 2. 최상위에서 `Skill(code-review)` 를 정확히 한 번, 인자 `<수준> <base>...HEAD` 로 불렀다.
 * 3. 그 결과가 오류가 아니고 포크 실행의 결과(`success`·`commandName`·`status: 'forked'`·글 `result`)다.
 * 4. 그 호출에 묶인 작업이 이 범위(``Review target: `<base>...HEAD` ``)로 시작했고 끝났다(`completed`).
 * 5. 포크 안에서 이 범위의 diff 를 실제로 읽었다({@link readRangeDiff}).
 * 6. 원문이 읽힌다.
 */
export function detectCodeReview(messages: readonly StreamMessage[], context: DetectContext): ReviewPass {
  const { denials, toolErrors } = countDenials(messages);
  const fallbackRaw = finalText(messages);
  const fail = (why: string, raw: string | null = fallbackRaw, findings: ReviewPass['findings'] = null): ReviewPass => ({
    engine: 'code-review',
    ran: false,
    why,
    raw,
    findings,
    capped: findings !== null && isCapped(findings.length, 'code-review', context.level),
    denials,
    toolErrors,
  });

  // 1
  const init = initOf(messages);
  if (init === null) {
    return fail('리뷰 세션이 시작되지 않았습니다');
  }
  if (!strings(init.tools).includes('Skill')) {
    return fail('Skill 도구가 없습니다(슬래시 명령 꺼짐)');
  }
  if (!strings(init.slash_commands).includes(SKILL)) {
    return fail('이 Claude Code 에 /code-review 명령이 없습니다');
  }

  // 2
  const calls = toolUses(messages, null).filter((u) => u.name === 'Skill' && u.input.skill === SKILL);
  if (calls.length === 0) {
    return fail('/code-review 를 부르지 않았습니다');
  }
  if (calls.length > 1) {
    return fail(`/code-review 를 여러 번 불렀습니다(${calls.length}번)`);
  }
  const call = calls[0]!;
  const range = `${context.base}...HEAD`;
  if (call.input.args !== `${context.level} ${range}`) {
    return fail(
      `/code-review 의 인자가 다릅니다: ${short(typeof call.input.args === 'string' ? call.input.args : JSON.stringify(call.input.args ?? null), 80)}`,
    );
  }

  // 3
  const answer = toolResults(messages).get(call.id);
  if (answer === undefined) {
    return fail('/code-review 의 결과가 오지 않았습니다');
  }
  const forked = answer.toolUseResult;
  if (answer.isError || typeof forked === 'string') {
    return fail(`/code-review 가 오류로 끝났습니다: ${short(typeof forked === 'string' ? forked : answer.text, 160)}`);
  }
  if (
    !isRecord(forked) ||
    forked.success !== true ||
    forked.commandName !== SKILL ||
    forked.status !== 'forked' ||
    typeof forked.result !== 'string'
  ) {
    return fail('/code-review 의 결과 모양이 다릅니다(포크 실행이 아님)');
  }
  const raw = forked.result;
  const findings = parseFindings(raw, context.cwd);

  // 4
  const tasks = messages.filter((m) => m.type === 'system' && m.tool_use_id === call.id);
  const started = tasks.find((m) => m.subtype === 'task_started');
  if (started === undefined || typeof started.prompt !== 'string' || !started.prompt.startsWith(`Review target: \`${range}\``)) {
    return fail('/code-review 의 리뷰 대상이 이 PR 범위가 아닙니다', raw, findings);
  }
  if (!tasks.some((m) => m.subtype === 'task_notification' && m.status === 'completed')) {
    return fail('/code-review 작업이 끝나지 않았습니다', raw, findings);
  }

  // 5
  if (!readRangeDiff(messages, call.id, context.base)) {
    return fail('리뷰가 이 PR 범위의 diff 를 읽지 않았습니다', raw, findings);
  }

  // 6
  if (findings === null) {
    return fail('리뷰 결과를 읽지 못했습니다', raw);
  }
  return {
    engine: 'code-review',
    ran: true,
    why: null,
    raw,
    findings,
    capped: isCapped(findings.length, 'code-review', context.level),
    denials,
    toolErrors,
  };
}

/**
 * 내장 리뷰어·맞춤 규칙 차례(명령 없이 프롬프트로 시킨 리뷰). `ran=true` 는 결과가 오류가 아니고, 최상위에서 이 범위의 diff 를 실제로
 * 읽었고, 원문(마지막 답)이 읽힐 때다.
 */
export function detectDiffReview(messages: readonly StreamMessage[], engine: 'builtin' | 'rules', context: DetectContext): ReviewPass {
  const { denials, toolErrors } = countDenials(messages);
  const raw = finalText(messages);
  const findings = raw === null ? null : parseFindings(raw, context.cwd);
  const pass = (ran: boolean, why: string | null): ReviewPass => ({
    engine,
    ran,
    why,
    raw,
    findings,
    capped: findings !== null && isCapped(findings.length, engine, context.level),
    denials,
    toolErrors,
  });
  const result = resultOf(messages);
  if (result === null) {
    return pass(false, '리뷰 세션이 결과 없이 끝났습니다');
  }
  if (result.is_error === true || (typeof result.subtype === 'string' && result.subtype !== 'success')) {
    return pass(false, `리뷰 세션이 오류로 끝났습니다: ${short(raw ?? String(result.subtype ?? ''), 160)}`);
  }
  if (!readRangeDiff(messages, null, context.base)) {
    return pass(false, '리뷰가 이 PR 범위의 diff 를 읽지 않았습니다');
  }
  if (findings === null) {
    return pass(false, '리뷰 결과를 읽지 못했습니다');
  }
  return pass(true, null);
}

/**
 * 이 범위의 diff 를 실제로 읽었는가. `parent` 아래의 Bash 호출과 그 결과에서 증거를 찾는다(결과에 `diff --git ` 줄이 있어야 읽은 것이다 —
 * 큰 출력이 파일로 넘어가 미리보기만 온 `<persisted-output>` 도 그 줄이 보이면 된다). 둘 중 하나면 참:
 *
 * - **범위의 diff 전문**: 명령의 한 토막이 `git … diff` 이고 기준 커밋(전체 SHA 또는 앞 12자 이상)을 담고 통계만 보는 것
 *   (`--stat`·`--name-only` …)이 아니며, 결과에 `diff --git ` 줄이 있다.
 * - **범위를 통계로 확인 + HEAD 까지의 diff 전문**: 기준을 담은 `git diff … --stat` 의 결과(`N files changed`)가 있고, 다른 토막·다른 호출이
 *   `git diff <ref>...HEAD`(또는 `..HEAD`) 전문을 읽었다. medium 은 `git diff main...HEAD; git diff <base>...HEAD --stat` 처럼 읽기도 한다
 *   (실측 6번 중 1번). 그 diff 는 이 범위를 품는다 — 기본 브랜치에는 이 PR 의 커밋이 없으니 그쪽 merge-base 가 이 범위의 기준보다 뒤일 수
 *   없다(넘치는 쪽은 부르는 쪽이 「범위 밖」으로 가른다). `<ref>` 는 이름 있는 참조여야 한다({@link fromNamedRef} — `HEAD~1...HEAD` 나
 *   다른 SHA 에서 시작한 diff 는 이 PR 의 뒤쪽 커밋만 보인다).
 *
 * 참이 아닌 것(실측): `git diff <base>...HEAD --stat` 만 돌린 것, `git diff origin/HEAD...HEAD` 가 `fatal` 로 끝나고 통계만 나온 것,
 * diff 명령이 권한 거부로 돌지 않아 파일 내용만 읽은 것, 기본 브랜치와의 diff 만 읽고 이 범위는 보지 않은 것, 시험 파일을 빼고 읽어 빈 diff.
 *
 * 결과의 `is_error` 는 보지 않는다: 거부된 호출의 결과에는 diff 가 없고, diff 를 낸 뒤 뒤 토막이 실패한 호출은 읽은 것이다.
 */
export function readRangeDiff(messages: readonly StreamMessage[], parent: string | null, base: string): boolean {
  if (base.length < BASE_PREFIX) {
    return false;
  }
  const results = toolResults(messages);
  let rangeChecked = false;
  let fullRead = false;
  for (const use of toolUses(messages, parent)) {
    const answer = results.get(use.id);
    if (use.name !== 'Bash' || typeof use.input.command !== 'string' || answer === undefined) {
      continue;
    }
    const kinds = diffKinds(use.input.command, base);
    const patch = /^diff --git /m.test(answer.text);
    if (kinds.rangeFull && patch) {
      return true;
    }
    rangeChecked ||= kinds.rangeStat && /\d+ files? changed/.test(answer.text);
    fullRead ||= kinds.otherFull && patch;
  }
  return rangeChecked && fullRead;
}

const STAT_ONLY = /(?:^|\s)--(?:stat|shortstat|numstat|dirstat|summary|name-only|name-status|quiet|check)\b/;

const STAT_SUMMARY = /(?:^|\s)--(?:stat|shortstat)\b/;

const WITH_PATCH = /(?:^|\s)(?:-p|-u|--patch)(?:\s|$)/;

/** `<참조>...HEAD`(`..HEAD`)의 앞쪽 참조. */
const TO_HEAD = /(?:^|[\s'"])([^\s'"]+?)\.{2,3}HEAD(?=\s|$|['"])/g;

/** 이름으로 적은 참조에 쓰이는 글자만(`~`·`^`·`@{…}`·`$변수`·`$(…)` 가 든 것은 이름이 아니다). */
const REF_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** `HEAD` 와 git 이 스스로 옮기는 참조(`ORIG_HEAD`·`FETCH_HEAD`·`MERGE_HEAD` …). `origin/HEAD` 는 기본 브랜치라 여기 들지 않는다. */
const MOVING_REF = /^(?:[a-z]+_)*head(?![a-z0-9])/i;

const HEX_SHA = /^[0-9a-f]{7,}$/i;

/**
 * 「다른 기준에서 HEAD 까지」의 그 기준이 이름 있는 참조(`main`·`origin/HEAD`·`origin/develop` …)인가. 그런 diff 만 이 범위를 품는다고 본다.
 * `HEAD~1...HEAD`·`HEAD^..HEAD`·`<PR 중간 커밋 SHA>...HEAD` 는 이 PR 의 뒤쪽 커밋만 보인다 — 범위를 통계로만 확인하고 마지막 커밋의 diff 를
 * 읽은 리뷰를 온전하다고 하지 않는다. 이 범위의 기준 SHA 자신은 `rangeFull` 이 다룬다. 16진 글자만으로 된 7자 이상의 브랜치 이름은
 * SHA 와 가를 수 없어 받지 않는다(온전하지 않은 쪽으로 — 내장 리뷰어가 한 번 더 본다).
 */
function fromNamedRef(piece: string): boolean {
  for (const m of piece.matchAll(TO_HEAD)) {
    const ref = m[1]!;
    if (REF_NAME.test(ref) && !MOVING_REF.test(ref) && !HEX_SHA.test(ref)) {
      return true;
    }
  }
  return false;
}

/** 명령의 토막(`;`·`&&`·`||`·줄바꿈으로 나눈 것)들이 무엇을 내는가: 이 기준과의 diff 전문 / 이 기준과의 통계 / 이름 있는 다른 기준에서 HEAD 까지의 diff 전문. */
function diffKinds(command: string, base: string): { rangeFull: boolean; rangeStat: boolean; otherFull: boolean } {
  const prefix = base.slice(0, BASE_PREFIX);
  const kinds = { rangeFull: false, rangeStat: false, otherFull: false };
  for (const piece of command.split(/;|&&|\|\||\n/)) {
    // 파이프 뒤(`| head -400`)는 보지 않는다
    const head = piece.split('|')[0]!;
    if (!/\bgit\b.*\sdiff(?:\s|$)/.test(head)) {
      continue;
    }
    const full = !STAT_ONLY.test(head) || WITH_PATCH.test(head);
    if (head.includes(prefix)) {
      kinds.rangeFull ||= full;
      kinds.rangeStat ||= STAT_SUMMARY.test(head);
    } else {
      kinds.otherFull ||= full && fromNamedRef(head);
    }
  }
  return kinds;
}
