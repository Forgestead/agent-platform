/** 품질 시험의 결과 파일과 견주기. */

/** 두 결과의 차이를 만드는 것. */
export interface EvalSettings {
  readonly version: string;
  readonly commit: string;
  readonly model: string;
  readonly effort: string;
  /** 「자동 검사」 */
  readonly gate: boolean;
  /** 「코드 관례」. 이 칸이 생기기 전의 결과에는 없다(쓰지 않았다). */
  readonly conventions?: boolean;
  /** 검증이 떨어졌을 때 다시 고치는 상한. */
  readonly retries: number;
}

/**
 * `stopped` = 하네스가 리뷰 확인까지 가지 못했다(실패로 센다).
 * `void` = 사용량 한도나 채점 도구 문제로 결과가 없다(세지 않는다).
 */
export type Outcome = 'pass' | 'fail' | 'stopped' | 'void';

export interface EvalRun {
  readonly issue: string;
  readonly round: number;
  readonly outcome: Outcome;
  /** 채점에서 실패한 단계나 멈춘 까닭. */
  readonly why: string | null;
  /** 하네스의 최종 검증이 통과라고 했는가. 검증까지 가지 못했으면 null. */
  readonly verified: boolean | null;
  /** 검증 뒤 다시 고친 횟수. */
  readonly refixes: number;
  readonly seconds: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

export interface EvalResult {
  readonly settings: EvalSettings;
  readonly runs: readonly EvalRun[];
}

export interface Summary {
  readonly runs: number;
  readonly voids: number;
  readonly passed: number;
  /** 검증은 통과라고 했는데 채점에서 떨어졌다. */
  readonly missed: number;
  /** 채점은 통과인데 검증이 막았다. */
  readonly blocked: number;
  /** 아래는 한 번의 평균. 센 것이 없으면 0. */
  readonly refixes: number;
  readonly seconds: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

export function summarize(runs: readonly EvalRun[]): Summary {
  const counted = runs.filter((r) => r.outcome !== 'void');
  const mean = (of: (r: EvalRun) => number) => (counted.length === 0 ? 0 : counted.reduce((n, r) => n + of(r), 0) / counted.length);
  return {
    runs: counted.length,
    voids: runs.length - counted.length,
    passed: counted.filter((r) => r.outcome === 'pass').length,
    missed: counted.filter((r) => r.outcome === 'fail' && r.verified === true).length,
    blocked: counted.filter((r) => r.outcome === 'pass' && r.verified === false).length,
    refixes: mean((r) => r.refixes),
    seconds: mean((r) => r.seconds),
    tokensIn: mean((r) => r.tokensIn),
    tokensOut: mean((r) => r.tokensOut),
  };
}

const LINES: readonly (readonly [string, (s: Summary) => string])[] = [
  ['통과', (s) => (s.runs === 0 ? '없음' : `${s.passed}/${s.runs} (${Math.round((s.passed / s.runs) * 100)}%)`)],
  ['검증이 놓침', (s) => `${s.missed}`],
  ['검증이 잘못 막음', (s) => `${s.blocked}`],
  ['다시 고침(평균)', (s) => s.refixes.toFixed(1)],
  ['시간(평균)', (s) => `${Math.round(s.seconds)}초`],
  ['입력 토큰(평균)', (s) => `${Math.round(s.tokensIn / 1000)}k`],
  ['출력 토큰(평균)', (s) => `${Math.round(s.tokensOut / 1000)}k`],
  ['세지 않음', (s) => `${s.voids}`],
];

/** 결과 하나 또는 둘을 나란히 적는다. 둘이면 양쪽에 다 있는 이슈만 견준다. */
export function report(results: readonly EvalResult[]): string {
  const issues = [...new Set(results.flatMap((r) => r.runs.map((x) => x.issue)))].sort();
  const shared = issues.filter((i) => results.every((r) => r.runs.some((x) => x.issue === i)));
  const left = issues.filter((i) => !shared.includes(i));
  const all = results.map((r) => summarize(r.runs.filter((x) => shared.includes(x.issue))));
  const rows = [
    ['설정', ...results.map((r) => settingsText(r.settings))],
    ...LINES.map(([name, text]) => [name, ...all.map(text)]),
    ...shared.map((i) => [
      i,
      ...results.map((r) => {
        const s = summarize(r.runs.filter((x) => x.issue === i));
        return `${s.passed}/${s.runs}`;
      }),
    ]),
  ];
  const table = ['|  | ' + results.map((_, i) => (results.length === 1 ? '결과' : i === 0 ? '앞' : '뒤')).join(' | ') + ' |'];
  table.push(`|${'---|'.repeat(results.length + 1)}`, ...rows.map((r) => `| ${r.join(' | ')} |`));
  if (left.length > 0) {
    table.push('', `한쪽에만 있어 뺀 이슈: ${left.join(', ')}`);
  }
  return table.join('\n');
}

function settingsText(s: EvalSettings): string {
  return `${s.version} ${s.commit}, ${s.model}/${s.effort}, 자동 검사 ${s.gate ? '켬' : '끔'}, 코드 관례 ${s.conventions === true ? '있음' : '없음'}, 다시 고침 ${s.retries}회까지`;
}

/** 세션 이벤트의 `토큰 in=<수> out=<수>` 를 더한다. */
export function sumTokens(messages: readonly (string | null)[]): { tokensIn: number; tokensOut: number } {
  let tokensIn = 0;
  let tokensOut = 0;
  for (const m of messages) {
    for (const [, i, o] of (m ?? '').matchAll(/토큰 in=(\d+) out=(\d+)/g)) {
      tokensIn += Number(i);
      tokensOut += Number(o);
    }
  }
  return { tokensIn, tokensOut };
}
