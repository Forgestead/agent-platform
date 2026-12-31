/**
 * 강의 영상 한 편의 화면 설계(장면, 도식, 박자). Claude 가 맞춤 도구로 남기고 서버가 검사, 렌더링한다.
 * 화면(`web/`)도 미리보기에 같은 타입을 읽으므로 이 파일은 같은 폴더의 파일만 가져온다(`test/api-contract.test.ts`).
 *
 * 화면 좌표는 16 x 9 칸이다(1칸 = 1920x1080 에서 120px). 위 1칸은 장면 제목 띠, 아래 0.5칸은 여백으로 둔다.
 * 장면은 박자(beat)의 줄이고, 박자 하나는 내레이션 한 덩이와 그때 나타나거나(show) 강조되거나(focus) 사라지는(hide)
 * 요소다. 박자의 길이는 음성의 실제 길이로 정해져서 화면과 말이 어긋나지 않는다.
 */

export const STAGE_COLS = 16;
export const STAGE_ROWS = 9;
/** 장면 제목 띠가 쓰는 위 칸(요소는 이 아래에 둔다, 제목이 없는 장면은 0 부터). */
export const HEADING_ROWS = 1;

export const TONES = ['blue', 'green', 'orange', 'red', 'purple', 'teal', 'gray'] as const;
export type Tone = (typeof TONES)[number];

export const TEXT_STYLES = ['title', 'heading', 'body', 'caption', 'note'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

export const BOX_SHAPES = ['rect', 'round', 'cylinder', 'circle'] as const;
export type BoxShape = (typeof BOX_SHAPES)[number];

export const CHART_KINDS = ['bar', 'line'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** 위치와 크기(칸). x 는 0~16, y 는 0~9. */
export type Cell = readonly [number, number];

interface Placed {
  readonly id: string;
  readonly at: Cell;
  readonly size: Cell;
}

/** 글. `**굵게**` 와 `` `코드` `` 만 꾸밈으로 읽는다. */
export interface TextElement extends Placed {
  readonly kind: 'text';
  readonly text: string;
  readonly style: TextStyle;
  readonly align: 'left' | 'center';
}

/** 글머리 목록. 항목 하나는 `<id>.<번호>`(1부터)로 따로 나타내거나 강조한다. */
export interface BulletsElement extends Placed {
  readonly kind: 'bullets';
  readonly items: readonly string[];
}

/** 상자(개념, 장치, 디스크). `sub` 는 상자 안 작은 둘째 줄. */
export interface BoxElement extends Placed {
  readonly kind: 'box';
  readonly label: string;
  readonly sub: string | null;
  readonly tone: Tone;
  readonly shape: BoxShape;
}

/** 두 요소(또는 격자 칸 같은 부분)를 잇는 화살표. 나타날 때 선이 그려진다. */
export interface ArrowElement {
  readonly id: string;
  readonly kind: 'arrow';
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
  readonly tone: Tone;
  readonly dashed: boolean;
}

/**
 * 칸 격자(배열, 디스크 줄무늬, 메모리 블록). 부분은 `<id>.r<줄>`, `<id>.c<칸>`, `<id>.r<줄>c<칸>`(1부터)이다.
 * `tones` 는 칸마다 색(null 은 기본), `rows` 와 같은 모양이어야 한다.
 */
export interface GridElement extends Placed {
  readonly kind: 'grid';
  readonly rows: readonly (readonly string[])[];
  readonly tones: readonly (readonly (Tone | null)[])[] | null;
  readonly colLabels: readonly string[] | null;
  readonly rowLabels: readonly string[] | null;
}

/** 표. 줄 하나는 `<id>.r<번호>`(머리 줄 다음부터 1). */
export interface TableElement extends Placed {
  readonly kind: 'table';
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** 수식(KaTeX 문법). */
export interface FormulaElement extends Placed {
  readonly kind: 'formula';
  readonly tex: string;
}

/** 막대, 꺾은선 그래프. 계열 하나는 `<id>.s<번호>`(1부터). */
export interface ChartElement extends Placed {
  readonly kind: 'chart';
  readonly chart: ChartKind;
  readonly labels: readonly string[];
  readonly series: readonly { readonly name: string; readonly values: readonly number[]; readonly tone: Tone }[];
  readonly unit: string | null;
}

/** 코드 조각(고정폭). */
export interface CodeElement extends Placed {
  readonly kind: 'code';
  readonly code: string;
}

export type VisualElement =
  TextElement | BulletsElement | BoxElement | ArrowElement | GridElement | TableElement | FormulaElement | ChartElement | CodeElement;

export type ElementKind = VisualElement['kind'];

export const WORLD_KINDS = ['memory', 'disk', 'chip', 'nodes', 'bars', 'stream', 'custom'] as const;
export type WorldKind = (typeof WORLD_KINDS)[number];
export const WORLD_LAYOUTS = ['row', 'ring', 'stack', 'grid'] as const;
export type WorldLayout = (typeof WORLD_LAYOUTS)[number];
export const WORLD_SHAPES = ['box', 'disk', 'chip', 'server'] as const;
export type WorldShape = (typeof WORLD_SHAPES)[number];

/** 3D 장면마다 고를 수 있는 샷(카메라와 일어나는 일). `:N` 이 붙은 것은 몇 번째 장치(1부터)인지 함께 적는다. */
export const WORLD_SHOTS: Readonly<Record<WorldKind, readonly string[]>> = {
  memory: ['fly', 'sticks', 'off', 'storage', 'enter'],
  disk: ['top', 'spin', 'track', 'read', 'enter'],
  chip: ['fly', 'dive', 'cell', 'fill', 'off', 'many'],
  nodes: ['wide', 'item:N', 'fill', 'flow', 'fail:N', 'rebuild:N', 'top'],
  bars: ['wide', 'item:N', 'top'],
  stream: ['rush', 'slow', 'burst'],
  // 장면의 `model.shots` 가 정한다
  custom: [],
};

/** `nodes` 의 장치나 `bars` 의 기둥 하나. */
export interface WorldItem {
  readonly label: string;
  readonly sub: string | null;
  readonly shape: WorldShape;
  readonly tone: Tone;
  /** `bars` 의 높이. */
  readonly value: number;
  /** 기둥 위에 적는 값(예: 100 ns). null 이면 value 를 적는다. */
  readonly display: string | null;
  /** `nodes` 의 장치 위에 쌓는 데이터 블록. */
  readonly blocks: readonly string[];
}

export const MODEL_SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'ring', 'tube', 'capsule', 'gem'] as const;
export const MODEL_FINISHES = ['metal', 'matte', 'glass', 'glow'] as const;
export const MODEL_FLOORS = ['none', 'circuit', 'grid', 'plain'] as const;
export const SHOT_FEELS = ['calm', 'rush', 'hit', 'off', 'fill'] as const;

/** 수나 셈 식(글). 식의 말은 `stage/expr.ts` 가 정한다. */
export type ModelExpr = number | string;
export type ModelExpr3 = readonly [ModelExpr, ModelExpr, ModelExpr];
export type ModelVec = readonly [number, number, number];

/** 같은 모양의 부품 묶음. 식의 `i` 가 몇 번째인지다. */
export interface ModelPart {
  readonly id: string;
  readonly shape: (typeof MODEL_SHAPES)[number];
  readonly finish: (typeof MODEL_FINISHES)[number];
  readonly count: number;
  readonly at: ModelExpr3;
  readonly size: ModelExpr3;
  readonly turn: ModelExpr3;
  readonly tone: Tone;
  readonly blendTone: Tone;
  readonly blend: ModelExpr;
  readonly light: ModelExpr;
  readonly show: ModelExpr;
  readonly labels: readonly string[];
  readonly labelAt: ModelVec;
  readonly labelSize: number;
}

export interface ModelLine {
  readonly count: number;
  readonly from: ModelExpr3;
  readonly to: ModelExpr3;
  readonly bend: number;
  readonly tone: Tone;
  readonly thick: number;
  readonly light: ModelExpr;
  readonly show: ModelExpr;
  readonly flow: number;
}

export interface ModelCamera {
  readonly from: ModelVec;
  readonly to: ModelVec;
  readonly fov: number;
  readonly roll: number;
}

export interface ModelShot {
  readonly name: string;
  readonly feel: (typeof SHOT_FEELS)[number];
  readonly start: ModelCamera;
  readonly end: ModelCamera;
}

/** AI 가 주제에 맞춰 새로 짓는 3D 장면. 코드가 아니라 부품, 선, 카메라의 값이고, 움직임은 셈 식이다. */
export interface WorldModel {
  /** 무엇을 무엇에 빗댄 장면인지 한 줄. 다른 편이 같은 장면을 되풀이하지 않게 알린다. */
  readonly idea: string;
  readonly floor: (typeof MODEL_FLOORS)[number];
  readonly dust: boolean;
  readonly parts: readonly ModelPart[];
  readonly lines: readonly ModelLine[];
  readonly shots: readonly ModelShot[];
}

/** 화면을 꽉 채우는 3D 장면. 이 장면에는 평면 요소(elements)를 놓지 않는다. */
export interface World {
  readonly kind: WorldKind;
  readonly tone: Tone;
  readonly layout: WorldLayout;
  readonly items: readonly WorldItem[];
  /** 이을 장치의 번호 쌍(1부터). */
  readonly links: readonly (readonly [number, number])[];
  /** `custom` 의 내용. 0.40.0 앞에 만든 설계에는 없다. */
  readonly model?: WorldModel | null;
}

/** 3D 장면의 박자 동안 얹는 글 하나. */
export type Overlay =
  | {
      readonly kind: 'number';
      readonly from: number;
      readonly to: number;
      readonly unit: string | null;
      readonly caption: string;
      readonly tone: Tone;
    }
  | { readonly kind: 'label'; readonly title: string; readonly sub: string | null; readonly tone: Tone }
  | { readonly kind: 'punch'; readonly text: string; readonly sub: string | null; readonly tone: Tone | null };

/** 박자: 내레이션 한 덩이와 그때 바뀌는 요소(요소 id 나 부분 id). */
export interface Beat {
  readonly say: string;
  readonly show: readonly string[];
  readonly focus: readonly string[];
  readonly hide: readonly string[];
  /** 3D 장면의 샷(`WORLD_SHOTS`). null 이면 앞 박자의 샷을 이어 간다. 0.38.0 앞에 만든 설계에는 없다. */
  readonly shot?: string | null;
  readonly overlay?: Overlay | null;
  /** 말이 끝난 뒤 그림과 소리만 남기는 시간(초). */
  readonly hold?: number;
}

export interface VisualScene {
  readonly id: string;
  /** 위 띠에 적는 장면 제목. 유튜브 챕터 이름도 된다. null 이면 띠 없이 화면 전체를 쓴다. */
  readonly heading: string | null;
  /** 3D 장면이면 그 내용. 0.38.0 앞에 만든 설계에는 없다. */
  readonly world?: World | null;
  readonly elements: readonly VisualElement[];
  readonly beats: readonly Beat[];
}

/** 영상 한 편. 첫 장면 앞에 제목 화면을 서버가 붙인다(제목, 과목, 편 번호). */
export interface EpisodeVisual {
  readonly title: string;
  readonly scenes: readonly VisualScene[];
}
