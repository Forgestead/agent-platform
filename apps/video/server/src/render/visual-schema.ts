import { z } from 'zod';

import {
  BOX_SHAPES,
  CHART_KINDS,
  type EpisodeVisual,
  STAGE_COLS,
  STAGE_ROWS,
  TEXT_STYLES,
  TONES,
  WORLD_KINDS,
  WORLD_LAYOUTS,
  WORLD_SHAPES,
} from '../api/visual.ts';
import { modelSchema } from './model-schema.ts';

/**
 * 화면 설계의 모양(zod). 맞춤 도구의 입력과 시료 파일 읽기가 함께 쓴다. 뜻(id 겹침, 참조, 칸 밖, 겹침)은
 * `visual-check.ts` 가 본다.
 */

const ID = /^[a-z][a-z0-9-]{0,31}$/;
/** 요소 id 나 부분 id(`list.2`, `disks.r1c3`, `chart.s1`). */
const REF = /^[a-z][a-z0-9-]{0,31}(\.[a-z0-9]{1,12})?$/;

const id = z.string().regex(ID, 'id 는 영문 소문자로 시작하고 영문 소문자, 숫자, - 로 32자까지(예: disk-a)');
const ref = z.string().regex(REF, '참조는 요소 id 나 부분 id(예: list.2, disks.r1c3, chart.s1)');
const line = (max: number) => z.string().trim().min(1).max(max);
const tone = z.enum(TONES);
const at = z
  .tuple([z.number().min(0).max(STAGE_COLS), z.number().min(0).max(STAGE_ROWS)])
  .describe(`왼쪽 위 [x, y](칸, x 0~${STAGE_COLS}, y 0~${STAGE_ROWS}, 0.5 단위 권장)`);
const size = z.tuple([z.number().min(0.5).max(STAGE_COLS), z.number().min(0.5).max(STAGE_ROWS)]).describe('크기 [너비, 높이](칸)');

const text = z.object({
  id,
  kind: z.literal('text'),
  at,
  size,
  text: line(400).describe('글. **굵게** 와 `코드` 만 꾸밈으로 읽는다'),
  style: z.enum(TEXT_STYLES).default('body'),
  align: z.enum(['left', 'center']).default('left'),
});

const bullets = z.object({
  id,
  kind: z.literal('bullets'),
  at,
  size,
  items: z.array(line(160)).min(1).max(8).describe('항목. 하나씩 나타내려면 박자의 show 에 <id>.<번호>'),
});

const box = z.object({
  id,
  kind: z.literal('box'),
  at,
  size,
  label: line(60),
  sub: line(80).nullable().default(null),
  tone: tone.default('blue'),
  shape: z.enum(BOX_SHAPES).default('round').describe('rect, round, cylinder(디스크, DB), circle'),
});

const arrow = z.object({
  id,
  kind: z.literal('arrow'),
  from: ref.describe('시작 요소나 부분 id'),
  to: ref.describe('끝 요소나 부분 id'),
  label: line(40).nullable().default(null),
  tone: tone.default('gray'),
  dashed: z.boolean().default(false),
});

const gridCell = z.string().max(24);
const grid = z.object({
  id,
  kind: z.literal('grid'),
  at,
  size,
  rows: z.array(z.array(gridCell).min(1).max(12)).min(1).max(10).describe('칸 글(줄마다 같은 칸 수)'),
  tones: z.array(z.array(tone.nullable())).nullable().default(null).describe('칸마다 색(rows 와 같은 모양), null 은 기본'),
  colLabels: z.array(z.string().max(24)).nullable().default(null).describe('칸 위 이름(예: Disk 0)'),
  rowLabels: z.array(z.string().max(24)).nullable().default(null).describe('줄 왼쪽 이름(예: Stripe 0)'),
});

const table = z.object({
  id,
  kind: z.literal('table'),
  at,
  size,
  header: z.array(line(40)).min(1).max(6),
  rows: z
    .array(z.array(z.string().max(60)).min(1).max(6))
    .min(1)
    .max(8),
});

const formula = z.object({ id, kind: z.literal('formula'), at, size, tex: line(300).describe('KaTeX 수식') });

const chart = z.object({
  id,
  kind: z.literal('chart'),
  at,
  size,
  chart: z.enum(CHART_KINDS),
  labels: z.array(z.string().max(20)).min(1).max(12),
  series: z
    .array(z.object({ name: line(30), values: z.array(z.number()).min(1).max(12), tone: tone.default('blue') }))
    .min(1)
    .max(4),
  unit: z.string().max(12).nullable().default(null),
});

const code = z.object({ id, kind: z.literal('code'), at, size, code: line(1200) });

export const elementSchema = z.discriminatedUnion('kind', [text, bullets, box, arrow, grid, table, formula, chart, code]);

const worldItem = z.object({
  label: line(16),
  sub: line(24).nullable().default(null),
  shape: z.enum(WORLD_SHAPES).default('box'),
  tone: tone.default('blue'),
  value: z.number().min(0).default(0).describe('bars 의 높이'),
  display: line(16).nullable().default(null).describe('기둥 위에 적는 값(예: 100 ns)'),
  blocks: z.array(line(6)).max(6).default([]).describe('nodes 의 장치 위에 쌓는 블록 이름(예: A1, P0)'),
});

const world = z.object({
  kind: z.enum(WORLD_KINDS),
  tone: tone.default('blue'),
  layout: z.enum(WORLD_LAYOUTS).default('row').describe('nodes 의 배치'),
  items: z.array(worldItem).max(8).default([]).describe('nodes, bars 만'),
  links: z
    .array(z.tuple([z.number().int(), z.number().int()]))
    .max(16)
    .default([])
    .describe('nodes 에서 이을 장치 번호 쌍(1부터)'),
  model: modelSchema.nullable().default(null).describe('custom 만: 주제에 맞춰 새로 짓는 장면'),
});

const overlay = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('number'),
    from: z.number(),
    to: z.number(),
    unit: line(8).nullable().default(null),
    caption: line(40),
    tone: tone.default('teal'),
  }),
  z.object({ kind: z.literal('label'), title: line(20), sub: line(36).nullable().default(null), tone: tone.default('orange') }),
  z.object({ kind: z.literal('punch'), text: line(16), sub: line(36).nullable().default(null), tone: tone.nullable().default(null) }),
]);

export const beatSchema = z.object({
  say: line(600).describe('내레이션 한 덩이(1~3문장). 읽는 그대로 쓴다(괄호, 기호 대신 말로)'),
  show: z.array(ref).max(12).default([]).describe('이 박자에서 나타날 요소나 부분'),
  focus: z.array(ref).max(8).default([]).describe('이 박자 동안 강조할 요소나 부분'),
  hide: z.array(ref).max(12).default([]).describe('이 박자에서 사라질 요소'),
  shot: z
    .string()
    .regex(/^[a-z]+(:\d{1,2})?$/)
    .nullable()
    .default(null)
    .describe('3D 장면의 샷(예: fly, fail:2). null 이면 앞 샷을 이어 간다'),
  overlay: overlay.nullable().default(null).describe('3D 장면에서 이 박자 동안 얹는 글 하나'),
  hold: z.number().min(0).max(4).default(0).describe('말이 끝난 뒤 그림만 보여 줄 시간(초)'),
});

export const sceneSchema = z.object({
  id,
  heading: line(40).nullable().describe('위 띠의 장면 제목(유튜브 챕터 이름). null 이면 띠 없음'),
  world: world.nullable().default(null).describe('화면을 채우는 3D 장면. 있으면 elements 는 빈 목록'),
  elements: z.array(elementSchema).max(24).default([]),
  beats: z.array(beatSchema).min(1).max(30),
});

export const episodeVisualSchema = z.object({
  title: line(80),
  scenes: z.array(sceneSchema).min(1).max(40),
});

/** 모양 검사만 한다(기본값 채움). 뜻 검사는 `checkVisual`. */
export function parseEpisodeVisual(input: unknown): EpisodeVisual {
  return episodeVisualSchema.parse(input);
}
