/**
 * 낱말 단위 글 비교(「앞 판 나란히」). 띄어쓰기를 경계로 나눈 조각끼리 가장 긴 공통 부분열(LCS)로 맞춘다.
 * 띄어쓰기 조각도 함께 맞춰, 이어 붙이면 앞 글과 새 글이 그대로 나온다.
 * 조각 수의 곱이 `MAX_CELLS` 를 넘으면(아주 긴 글) 맞추지 않고 통째로 빠짐 + 새로로 돌려준다.
 */
export type DiffPart = { readonly kind: 'same' | 'del' | 'ins'; readonly text: string };

const MAX_CELLS = 250_000;

function tokens(text: string): string[] {
  return text.split(/(\s+)/).filter((t) => t !== '');
}

export function wordDiff(before: string, after: string): DiffPart[] {
  if (before === after) {
    return before === '' ? [] : [{ kind: 'same', text: before }];
  }
  const a = tokens(before);
  const b = tokens(after);
  if (a.length * b.length > MAX_CELLS) {
    return merge([
      { kind: 'del', text: before },
      { kind: 'ins', text: after },
    ]);
  }
  // lcs[i][j] = a[i..], b[j..] 의 공통 부분열 길이
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    }
  }
  const parts: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      parts.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) {
      parts.push({ kind: 'del', text: a[i++]! });
    } else {
      parts.push({ kind: 'ins', text: b[j++]! });
    }
  }
  while (i < a.length) {
    parts.push({ kind: 'del', text: a[i++]! });
  }
  while (j < b.length) {
    parts.push({ kind: 'ins', text: b[j++]! });
  }
  return merge(parts);
}

/** 같은 종류의 이웃 조각을 합치고, 빈 조각을 버린다. */
function merge(parts: readonly DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const p of parts) {
    if (p.text === '') {
      continue;
    }
    const last = out.at(-1);
    if (last !== undefined && last.kind === p.kind) {
      out[out.length - 1] = { kind: p.kind, text: last.text + p.text };
    } else {
      out.push(p);
    }
  }
  return out;
}

/** 앞 글(같음 + 빠짐)과 새 글(같음 + 새로)을 되살린다. 시험과 화면의 읽기 글에 쓴다. */
export function sides(parts: readonly DiffPart[]): { readonly before: string; readonly after: string } {
  return {
    before: parts
      .filter((p) => p.kind !== 'ins')
      .map((p) => p.text)
      .join(''),
    after: parts
      .filter((p) => p.kind !== 'del')
      .map((p) => p.text)
      .join(''),
  };
}
