/**
 * 검사 출력에서 실패를 한 줄씩 뽑아 수정 전과 견준다. 순수 함수만 둔다.
 *
 * 줄 번호와 걸린 시간, 폴더는 지우고 견준다 — 위에 한 줄을 더하면 원래 있던 오류의 줄 번호도 바뀐다. 같은 글이 여럿일 수 있어 개수로 센다.
 */

/** 아는 도구의 실패 한 줄: Maven(javac, Surefire), Gradle(javac, 시험), tsc, ESLint, Jest, Vitest, Mocha, bun, node. */
const KNOWN: readonly RegExp[] = [
  /^\[ERROR\]\s+\S/,
  /\bFAILED$/,
  /\.(java|kt|groovy):\d+: error:/,
  /\berror TS\d+:/,
  /^\s*\d+:\d+\s+error\s/,
  /^\s*●\s+\S/,
  /^\s*FAIL\s+\S/,
  /^\s*\d+\)\s+\S/,
  /^\(fail\)\s/,
  /^\s*✖\s+\S/,
  /^not ok\s/,
  /^\s*> Could not \S/, // Gradle 이 의존성을 받지 못함
];

/** 실패가 아니라 안내인 줄. */
const NOISE =
  /^\[ERROR\]\s+(Tests run:|Failures:\s*$|Errors:\s*$|Failed to execute goal|There (are|were) test failures|Please refer to|To see the full|Re-run Maven|For more information|After correcting|See .* for the individual|See dump files|COMPILATION ERROR|-> \[|\[Help|mvn |Failed to (load|run) )|^\s*✖\s+\d+ problems?|^> Task .* FAILED$|BUILD FAILED/;

const GENERIC = /\b(error|errors|fail|failed|failure|exception)\b|오류|실패/i;

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export interface FailureLine {
  /** 견주는 글(줄 번호, 시간, 폴더를 뺀 것). */
  readonly key: string;
  /** 보여 주는 글. */
  readonly text: string;
}

/** 출력의 실패 줄. 아는 도구의 줄이 하나도 없으면 「error」 같은 말이 든 줄. */
export function failureLines(output: string, root: string): FailureLine[] {
  const lines = output
    .replace(ANSI, '')
    .replaceAll('\\', '/')
    .split(/\r\n|\r|\n/)
    .map((l) => l.replaceAll(`${root.replaceAll('\\', '/')}/`, ''));
  const known: FailureLine[] = [];
  let file = '';
  for (const l of lines) {
    if (/^\S.*\.(js|jsx|ts|tsx|vue|mjs|cjs|mts|cts)$/.test(l)) {
      file = `${l}: `; // ESLint 는 파일 이름을 한 줄에 적고 그 아래에 오류를 적는다
    }
    if (KNOWN.some((re) => re.test(l)) && !NOISE.test(l)) {
      const text = /^\s*\d+:\d+\s+error\s/.test(l) ? file + l.trim() : l.trim();
      known.push({ key: normalize(text), text });
    }
  }
  if (known.length > 0) {
    return known;
  }
  return lines.filter((l) => GENERIC.test(l) && !NOISE.test(l)).map((l) => ({ key: normalize(l), text: l.trim() }));
}

function normalize(line: string): string {
  return line
    .replace(/@[0-9a-f]{4,}\b/gi, '@')
    .replace(/\d+/g, '0')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 수정 전에는 없던 실패(같은 글이면 늘어난 개수만큼). */
export function newFailures(before: readonly FailureLine[], after: readonly FailureLine[]): FailureLine[] {
  const left = new Map<string, number>();
  for (const f of before) {
    left.set(f.key, (left.get(f.key) ?? 0) + 1);
  }
  return after.filter((f) => {
    const n = left.get(f.key) ?? 0;
    left.set(f.key, n - 1);
    return n <= 0;
  });
}
