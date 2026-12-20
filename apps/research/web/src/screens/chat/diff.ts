/** 줄 단위 비교의 한 줄: 같음(' '), 뺌('-'), 더함('+'). */
export interface DiffLine {
  readonly op: ' ' | '-' | '+';
  readonly text: string;
}

/** 이보다 줄이 많으면 LCS 를 세지 않고 앞을 모두 빼고 뒤를 모두 더한 것으로 본다(화면이 멈추지 않게). */
export const DIFF_MAX_LINES = 400;

function split(s: string): string[] {
  if (s === '') {
    return [];
  }
  const lines = s.split(/\r?\n/);
  // 끝 줄바꿈이 만드는 빈 줄 하나는 뺀다
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return lines;
}

/**
 * 바꾼 조각의 앞뒤 글을 줄 단위로 비교한다(가장 긴 공통 부분열). 같은 줄은 ' ', 앞에만 있는 줄은 '-', 뒤에만 있는 줄은 '+'.
 * 조각은 Claude 가 바꾼 자리만이라 짧다. 어느 쪽이든 {@link DIFF_MAX_LINES} 줄을 넘으면 통째로 빼고 더한다.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = split(before);
  const b = split(after);
  if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) {
    return [...a.map((text) => ({ op: '-' as const, text })), ...b.map((text) => ({ op: '+' as const, text }))];
  }
  // lcs[i][j] = a[i..], b[j..] 의 공통 부분열 길이
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ op: '-', text: a[i]! });
      i++;
    } else {
      out.push({ op: '+', text: b[j]! });
      j++;
    }
  }
  for (; i < a.length; i++) {
    out.push({ op: '-', text: a[i]! });
  }
  for (; j < b.length; j++) {
    out.push({ op: '+', text: b[j]! });
  }
  return out;
}

/** 더한 줄, 뺀 줄 수(파일 머리의 `+3 -1`). */
export function diffStat(lines: readonly DiffLine[]): { readonly added: number; readonly removed: number } {
  return { added: lines.filter((l) => l.op === '+').length, removed: lines.filter((l) => l.op === '-').length };
}
