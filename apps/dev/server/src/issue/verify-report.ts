import { section } from './texts.ts';

/** 검증 결과의 모양과 글: 검사 1건, 보고, 리뷰어 판정 읽기. 순수 함수만 둔다. */

/** 검사 1건의 결과. */
export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly skipped: boolean;
  readonly output: string;
  readonly elapsedMs: number;
  /** 참이면 통과해도 자동으로 올리지 않고 사람이 본다(검사 설정이 바뀜). */
  readonly hold?: boolean;
}

/** 통과하지 못한 검증 결과(`verify_result`)의 첫머리. */
export const VERIFY_FAILED = '❌ 검증 실패';

export type CheckStatus = 'OK' | 'SKIP' | 'FAIL';

/** 리뷰어 판정. */
export type Verdict = 'PASS' | 'FAIL' | 'UNKNOWN';

export function checkStatus(c: Pick<Check, 'ok' | 'skipped'>): CheckStatus {
  return c.skipped ? 'SKIP' : c.ok ? 'OK' : 'FAIL';
}

export function allOk(checks: readonly Check[]): boolean {
  return checks.every((c) => c.ok || c.skipped);
}

/** 실제로 돌아 통과한 검사가 하나라도 있는지(건너뜀·「실행 불가」는 돈 것이 아니다). 리뷰 확인 자동의 조건이다. */
export function anyCheckPassed(checks: readonly Check[]): boolean {
  return checks.some((c) => c.ok && !c.skipped);
}

/** 검사 결과를 마크다운(알림함·대시보드 공용)으로. */
export function report(checks: readonly Check[]): string {
  let sb = '';
  for (const c of checks) {
    sb += `- [${checkStatus(c)}] ${c.name}`;
    if (!c.skipped) {
      sb += ` (${Math.trunc(c.elapsedMs / 1000)}s)`;
    }
    if (c.skipped || !c.ok) {
      sb += `\n${indent(c.output)}`;
    }
    sb += '\n';
  }
  return sb.trim();
}

/** `## 판정` 절의 첫 단어로 판정. 형식을 어겼으면 본문에서 PASS/FAIL 로 시작하는 줄을 찾고, 그래도 없으면 UNKNOWN. */
export function parseVerdict(text: string | null | undefined): Verdict {
  if (text == null || text.trim() === '') {
    return 'UNKNOWN';
  }
  const sec = section(text, '판정');
  const probe = sec === text.trim() ? '' : sec; // section 은 못 찾으면 전체를 돌려준다
  for (const src of [probe, text]) {
    for (const line of lines(src)) {
      const u = line
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, ' ')
        .trim();
      if (u.startsWith('PASS')) {
        return 'PASS';
      }
      if (u.startsWith('FAIL')) {
        return 'FAIL';
      }
    }
    if (probe !== '') {
      break; // 판정 절은 있는데 단어가 없음 → 전체에서 찾지 않는다
    }
  }
  return 'UNKNOWN';
}

export function indent(s: string | null | undefined): string {
  if (s == null || s.trim() === '') {
    return '';
  }
  return lines(s.trim())
    .map((l) => `    ${l}`)
    .join('\n');
}

/** 길면 앞부분만(잘랐다는 표시를 다음 줄에 단다). `texts.ts` 의 `abbreviate` 와 표시가 다르다. */
export function abbreviate(s: string | null | undefined, max: number): string {
  if (s == null) {
    return '';
  }
  return s.length <= max ? s : `${s.slice(0, max)}\n… (생략)`;
}

export function isBlank(s: string | null | undefined): boolean {
  return s == null || s.trim() === '';
}

/** 줄로 나눈다(`\n`·`\r\n`·`\r`). 끝의 줄바꿈 뒤에 빈 줄을 만들지 않고, 빈 글은 줄이 없다. */
export function lines(s: string): string[] {
  if (s === '') {
    return [];
  }
  const out = s.split(/\r\n|\r|\n/);
  if (out[out.length - 1] === '') {
    out.pop();
  }
  return out;
}
