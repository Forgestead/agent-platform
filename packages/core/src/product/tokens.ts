/**
 * 화면 토큰(CSS 변수) 읽기와 글자 대비 계산. 제품 점검의 tokens 검사와 core 의 대비 시험이 쓴다.
 */

/** 공통 토큰 두 블록: 어두운 기본(`:root`)과 밝은 테마(`:root[data-theme="light"]`). */
export interface TokenBlocks {
  readonly dark: ReadonlyMap<string, string>;
  readonly light: ReadonlyMap<string, string>;
}

const DARK_SELECTOR = /^:root$/;
const LIGHT_SELECTOR = /^:root\[data-theme=["']?light["']?\]$/;

/**
 * CSS 글에서 처음 나오는 `:root { }` 와 `:root[data-theme="light"] { }` 블록의 변수를 읽는다.
 * 주석은 지운다. 값의 공백은 하나로 줄인다. 같은 선택자가 뒤에 또 나오면 처음 것만 본다(공통 토큰은 파일 맨 앞이다).
 */
export function readTokenBlocks(css: string): TokenBlocks {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let dark: Map<string, string> | undefined;
  let light: Map<string, string> | undefined;
  const block = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = block.exec(text); m !== null; m = block.exec(text)) {
    const selector = (m[1] ?? '').trim();
    const body = m[2] ?? '';
    if (dark === undefined && DARK_SELECTOR.test(selector)) {
      dark = readVars(body);
    } else if (light === undefined && LIGHT_SELECTOR.test(selector)) {
      light = readVars(body);
    }
  }
  return { dark: dark ?? new Map(), light: light ?? new Map() };
}

function readVars(body: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const part of body.split(';')) {
    const at = part.indexOf(':');
    if (at < 0) {
      continue;
    }
    const name = part.slice(0, at).trim();
    if (name.startsWith('--')) {
      vars.set(
        name,
        part
          .slice(at + 1)
          .trim()
          .replace(/\s+/g, ' '),
      );
    }
  }
  return vars;
}

/** 틀에 있는 변수 가운데 제품에 없거나 값이 다른 것. 제품만의 변수는 보지 않는다. */
/** 제품이 저마다 고르는 포인트 색. 있는지만 보고 값은 견주지 않는다. */
const OWN_TOKENS: ReadonlySet<string> = new Set(['--accent', '--accent2']);

export function tokenDiffs(template: ReadonlyMap<string, string>, product: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [name, want] of template) {
    const got = product.get(name);
    if (got === undefined) {
      out.push(`${name} 가 없습니다(틀: ${want})`);
    } else if (!OWN_TOKENS.has(name) && got.toLowerCase() !== want.toLowerCase()) {
      out.push(`${name} 가 ${got} 입니다(틀: ${want})`);
    }
  }
  return out;
}

/** `#rgb` 나 `#rrggbb` 의 상대 휘도(WCAG 2.x). 다른 꼴이면 던진다. */
export function luminance(hex: string): number {
  let h = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) {
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(h)) {
    throw new Error(`색 꼴이 아닙니다: ${hex}`);
  }
  const channel = (i: number): number => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/** 두 색의 대비(1~21). 작은 글자는 4.5 이상이어야 WCAG AA 다. */
export function contrast(a: string, b: string): number {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
