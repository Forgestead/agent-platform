/**
 * 검사 출력에서 실패를 한 줄씩 뽑아 수정 전과 견준다. 순수 함수만 둔다.
 *
 * 줄 번호와 걸린 시간, 폴더는 지우고 견준다 — 위에 한 줄을 더하면 원래 있던 오류의 줄 번호도 바뀐다. 같은 글이 여럿일 수 있어 개수로 센다.
 */

/** 아는 도구의 실패 한 줄. 없는 도구를 더할 때는 진짜 출력으로 본다 — 시험 이름을 잡지 못하면 새 실패를 옛 실패로 본다. */
const KNOWN: readonly RegExp[] = [
  // Maven(javac, Surefire), Gradle(시험), Cargo(시험)
  /^\[ERROR\]\s+\S/,
  /\bFAILED$/,
  // `파일:줄: error: …` 로 적는 도구: javac, kotlinc, mypy, pyright, gcc, clang, phpcs
  /\.\w+:\d+(:\d+)?(:| -) (fatal )?error(:| -)/,
  // tsc, MSBuild
  /\berror [A-Z]{2,}\d+:/,
  // ESLint, Jest, Vitest, Mocha, bun, node, RSpec, PHPUnit
  /^\s*\d+:\d+\s+error\s/,
  /^\s*●\s+\S/,
  /^\s*FAIL\s+\S/,
  /^\s*\d+\)\s+\S/,
  /^\(fail\)\s/,
  /^\s*[✖⨯]\s+\S/,
  /^not ok\s/,
  // Gradle 이 의존성을 받지 못함
  /^\s*> Could not \S/,
  // pytest, Pest, unittest. 앱이 남긴 `ERROR …` 로그를 실패로 보지 않게 뒤에 올 것까지 본다
  /^(FAILED|ERROR) \S+\.py(::|\s|$)/,
  /^\s+FAILED\s+\S/,
  /^(FAIL|ERROR): \S+ \(/,
  // ruff, flake8
  /\.pyi?:\d+:\d+: \S/,
  // go vet, go build, go test
  /^(vet: )?\S+\.go:\d+:\d+: \S/,
  /^\s*--- FAIL: \S/,
  /^panic: /,
  // rustc
  /^error(\[E\d+\])?: \S/,
  // minitest, RuboCop, RSpec 이 읽지 못한 파일
  /^[A-Z][\w:]*#test_\S/,
  /\.\w+:\d+:\d+: [CWEFR]: \S/,
  /^An error occurred while loading \S/,
  // PHPStan, PHP
  /\.php:\d+:\S/,
  /^PHP (Fatal|Parse) error: /,
  // dotnet test
  /^\s*Failed \S.* \[[^\]]*\d m?s\]$/,
];

/** 실패가 아니라 안내인 줄. */
const NOISE =
  /^\[ERROR\]\s+(Tests run:|Failures:\s*$|Errors:\s*$|Failed to execute goal|There (are|were) test failures|Please refer to|To see the full|Re-run Maven|For more information|After correcting|See .* for the individual|See dump files|COMPILATION ERROR|-> \[|\[Help|mvn |Failed to (load|run) )|^\s*✖\s+\d+ problems?|^> Task .* FAILED$|BUILD FAILED|^error: (could not compile|aborting due to|test failed, to rerun|\d+ targets? failed)|^\s*\d+\) (Failure|Error):$/;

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
    .replace(/\b0x[0-9a-f]+\b/gi, '0x')
    .replace(/[[(](< )?[\d.]+ ?(ms|s|m)( [\d.]+ ?(ms|s))*[\])]/g, '')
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
