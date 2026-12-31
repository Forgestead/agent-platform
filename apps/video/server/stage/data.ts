/**
 * 서버(`src/render/world-data.ts`)가 쪽에 싣는 3D 장면의 값. 시각은 모두 그 쪽의 초다.
 * 이 폴더는 브라우저에서만 돈다. 서버 코드는 타입만 여기서 가져간다.
 */
export interface StageBeat {
  readonly start: number;
  readonly end: number;
  /** 카메라와 일어나는 일(`off`, `fail:2`). null 이면 앞 박자의 것을 이어 간다. */
  readonly shot: string | null;
  readonly overlay: StageOverlay | null;
}

export type StageOverlay =
  | {
      readonly kind: 'number';
      readonly from: number;
      readonly to: number;
      readonly unit: string;
      readonly caption: string;
      readonly color: string;
    }
  | { readonly kind: 'label'; readonly title: string; readonly sub: string; readonly color: string }
  | { readonly kind: 'punch'; readonly text: string; readonly sub: string; readonly color: string };

export interface StageItem {
  readonly label: string;
  readonly sub: string;
  readonly shape: 'box' | 'disk' | 'chip' | 'server';
  readonly color: string;
  readonly value: number;
  readonly display: string;
  readonly blocks: readonly string[];
}

/** 화면에 그린 글 하나의 자리(화소). `labels` 를 재는 데만 쓴다. */
export interface TextBox {
  readonly text: string;
  /** 3D 위에 얹은 글(큰 숫자, 이름표, 문구). 아니면 장면 속 이름이다. */
  readonly over: boolean;
  /** 한 덩이로 붙어 있는 글(이름과 그 아래 설명)의 번호. */
  readonly group: number | null;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface StageScene {
  readonly start: number;
  readonly end: number;
  readonly heading: string | null;
  readonly kind: 'memory' | 'disk' | 'chip' | 'nodes' | 'bars' | 'stream';
  readonly color: string;
  readonly layout: 'row' | 'ring' | 'stack' | 'grid';
  readonly items: readonly StageItem[];
  readonly links: readonly (readonly [number, number])[];
  readonly beats: readonly StageBeat[];
}

/** 샷이 시작하고 나서 일이 일어나기까지(카메라가 먼저 닿는다). 소리(`src/render/sound.ts`)도 이 값을 쓴다. */
export const EVENT_DELAY: Readonly<Record<string, number>> = { off: 0.25, read: 0.7, fail: 0.5, fill: 0.2, rebuild: 0.3, burst: 0.2 };
/** 화면이 흔들리고 번쩍이는 일. */
export const IMPACTS: ReadonlySet<string> = new Set(['off', 'read', 'fail', 'burst']);

export function parseShot(shot: string): { readonly name: string; readonly target: number | null } {
  const [name, target] = shot.split(':') as [string, string | undefined];
  return { name, target: target === undefined ? null : Number(target) };
}
