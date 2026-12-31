/**
 * AI 가 설계한 3D 장면의 움직임 식. 셈만 할 수 있는 작은 언어라, 코드를 실행하지 않고 여기서 읽어 계산한다
 * (`eval`, `Function` 을 쓰지 않는다). 서버의 검사와 브라우저의 그리개가 같은 것을 쓴다.
 *
 * 값: 수, `t`(장면 시작부터 초), `i`(몇 번째, 0부터), `n`(개수), `pi`. 셈: `+ - * / %`, 비교(맞으면 1, 아니면 0), 괄호.
 */
export interface Vars {
  readonly t: number;
  readonly i: number;
  readonly n: number;
  /** 샷의 일이 일어난 뒤 흐른 초. 아직이면 음수. */
  readonly since: (shot: string) => number;
  /** `go` 를 셈할 때마다 그 샷과, 움직임이 끝나는 때(일이 일어난 뒤 초). 길이를 잴 때만 준다. */
  readonly onGo?: (shot: string, end: number) => void;
}
export type Expr = number | string;
export type Compute = (v: Vars) => number;

export class ExprError extends Error {}

const MAX_CHARS = 240;
const MAX_DEPTH = 24;

const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, a === b ? (x < a ? 0 : 1) : (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const wrap = (a: number, b: number) => (b === 0 ? 0 : a - b * Math.floor(a / b));
const random = (x: number) => {
  const v = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** 함수의 이름과 인자 수. */
const CALLS: Readonly<Record<string, readonly [number, (...a: number[]) => number]>> = {
  sin: [1, Math.sin],
  cos: [1, Math.cos],
  abs: [1, Math.abs],
  floor: [1, Math.floor],
  sqrt: [1, (a) => Math.sqrt(Math.max(0, a!))],
  exp: [1, Math.exp],
  rnd: [1, (a) => random(a!)],
  min: [2, Math.min],
  max: [2, Math.max],
  pow: [2, (a, b) => Math.pow(a!, b!)],
  mod: [2, (a, b) => wrap(a!, b!)],
  mix: [3, (a, b, k) => a! + (b! - a!) * k!],
  clamp: [3, (x, a, b) => Math.max(a!, Math.min(b!, x!))],
  smooth: [3, (a, b, x) => smooth(a!, b!, x!)],
  if: [3, (c, a, b) => (c! !== 0 ? a! : b!)],
};
export const FUNCTIONS: readonly string[] = [...Object.keys(CALLS), 'since', 'go'];
const VALUES: Readonly<Record<string, Compute>> = { t: (v) => v.t, i: (v) => v.i, n: (v) => v.n, pi: () => Math.PI };
/** 샷 이름으로 쓸 수 없는 말. */
export const RESERVED: ReadonlySet<string> = new Set([...FUNCTIONS, ...Object.keys(VALUES)]);

const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([a-z][a-z0-9_]*)|(<=|>=|[-+*/%(),<>]))/y;

function tokens(text: string): string[] {
  const out: string[] = [];
  const source = text.trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(source);
    if (m === null) {
      throw new ExprError(`${at + 1}번째 글자부터 읽을 수 없습니다`);
    }
    out.push((m[1] ?? m[2] ?? m[3])!);
  }
  return out;
}

/** 식을 읽어 계산하는 함수로 바꾼다. 틀리면 `ExprError`. `shots` 는 `go`, `since` 가 가리킬 수 있는 샷. */
export function compile(expr: Expr, shots: ReadonlySet<string>): Compute {
  if (typeof expr === 'number') {
    return () => expr;
  }
  if (expr.length > MAX_CHARS) {
    throw new ExprError(`식은 ${MAX_CHARS}자까지입니다`);
  }
  const list = tokens(expr);
  let at = 0;
  let depth = 0;
  const peek = () => list[at];
  const take = (wanted: string) => {
    if (list[at] !== wanted) {
      throw new ExprError(`「${wanted}」이 있어야 할 자리에 「${list[at] ?? '끝'}」이 있습니다`);
    }
    at++;
  };
  /** 왼쪽부터 묶는 두 항 셈. */
  const binary = (next: () => Compute, ops: Readonly<Record<string, (a: number, b: number) => number>>) => (): Compute => {
    let left = next();
    for (let op = peek(); op !== undefined && Object.hasOwn(ops, op); op = peek()) {
      at++;
      const [a, b, run] = [left, next(), ops[op]!];
      left = (v) => run(a(v), b(v));
    }
    return left;
  };
  const unary = (): Compute => {
    if (++depth > MAX_DEPTH) {
      throw new ExprError('괄호가 너무 깊습니다');
    }
    try {
      if (peek() === '-') {
        at++;
        const a = unary();
        return (v) => -a(v);
      }
      return primary();
    } finally {
      depth--;
    }
  };
  const product = binary(unary, { '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? 0 : a / b), '%': wrap });
  const sum = binary(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const compare = binary(sum, {
    '<': (a, b) => Number(a < b),
    '>': (a, b) => Number(a > b),
    '<=': (a, b) => Number(a <= b),
    '>=': (a, b) => Number(a >= b),
  });
  const shotName = (): string => {
    const name = list[at++] ?? '끝';
    if (!shots.has(name)) {
      throw new ExprError(`「${name}」 샷이 shots 에 없습니다`);
    }
    return name;
  };
  const rest = (count: number): Compute[] =>
    Array.from({ length: count }, () => {
      take(',');
      return compare();
    });
  const primary = (): Compute => {
    const token = list[at++];
    if (token === undefined) {
      throw new ExprError('식이 끝나지 않았습니다');
    }
    if (/^[\d.]/.test(token)) {
      const value = Number(token);
      return () => value;
    }
    if (token === '(') {
      const inner = compare();
      take(')');
      return inner;
    }
    if (Object.hasOwn(VALUES, token)) {
      return VALUES[token]!;
    }
    if (token === 'since') {
      take('(');
      const shot = shotName();
      take(')');
      return (v) => v.since(shot);
    }
    if (token === 'go') {
      take('(');
      const shot = shotName();
      const seconds = rest(1)[0]!;
      const delay = peek() === ',' ? rest(1)[0]! : () => 0;
      take(')');
      return (v) => {
        const [length, wait] = [Math.max(0.01, seconds(v)), delay(v)];
        v.onGo?.(shot, wait + length);
        return smooth(0, length, v.since(shot) - wait);
      };
    }
    if (!Object.hasOwn(CALLS, token)) {
      throw new ExprError(`「${token}」은 쓸 수 없는 이름입니다`);
    }
    const [count, run] = CALLS[token]!;
    take('(');
    const args = [compare(), ...rest(count - 1)];
    take(')');
    const [a, b, c] = args;
    return count === 1 ? (v) => run(a!(v)) : count === 2 ? (v) => run(a!(v), b!(v)) : (v) => run(a!(v), b!(v), c!(v));
  };
  const out = compare();
  if (at < list.length) {
    throw new ExprError(`「${list[at]}」 앞에서 식이 끝나야 합니다`);
  }
  return out;
}
