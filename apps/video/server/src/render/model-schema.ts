import { z } from 'zod';

import { MODEL_FINISHES, MODEL_FLOORS, MODEL_SHAPES, SHOT_FEELS, TONES } from '../api/visual.ts';

/** AI 가 짓는 3D 장면(`custom`)의 모양. 식과 카메라의 뜻은 `model-check.ts` 가 본다. */

export const PARTS_MAX = 24;
export const COUNT_MAX = 1200;
export const LINES_MAX = 8;
export const LINE_COUNT_MAX = 60;

const line = (max: number) => z.string().trim().min(1).max(max);
const tone = z.enum(TONES);
const expr = z.union([z.number(), line(240)]);
const expr3 = z.tuple([expr, expr, expr]);
const vec = z.tuple([z.number().min(-200).max(200), z.number().min(-200).max(200), z.number().min(-200).max(200)]);

const part = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  shape: z.enum(MODEL_SHAPES),
  finish: z.enum(MODEL_FINISHES).default('metal'),
  count: z.number().int().min(1).max(COUNT_MAX).default(1),
  at: expr3.describe('한가운데의 [x, y, z]. y 가 위, z 가 카메라 쪽'),
  size: expr3.describe('[너비, 높이, 깊이]'),
  turn: expr3.default([0, 0, 0]).describe('도(°)'),
  tone: tone.default('blue'),
  blendTone: tone.default('red'),
  blend: expr.default(0).describe('blendTone 을 섞는 비율 0~1'),
  light: expr.default(1).describe('밝기. glow 는 1.5 를 넘으면 번진다'),
  show: expr.default(1).describe('0 숨김 ~ 1 제 크기'),
  labels: z.array(line(16)).max(8).default([]).describe('앞의 부품부터 하나씩 붙이는 이름'),
  labelAt: vec.default([0, 1, 0]).describe('부품 한가운데에서 이름까지'),
  labelSize: z.number().min(0.2).max(6).default(0.7).describe('이름의 글자 높이'),
});

const modelLine = z.object({
  count: z.number().int().min(1).max(LINE_COUNT_MAX).default(1),
  from: expr3,
  to: expr3,
  bend: z.number().min(-40).max(40).default(0),
  tone: tone.default('teal'),
  thick: z.number().min(0.01).max(1).default(0.05),
  light: expr.default(1.2),
  show: expr.default(1),
  flow: z.number().min(-4).max(4).default(0),
});

const camera = z.object({
  from: vec,
  to: vec,
  fov: z.number().min(20).max(100).default(50),
  roll: z.number().min(-1).max(1).default(0).describe('기울기(라디안)'),
});

export const modelSchema = z.object({
  idea: line(80).describe('무엇을 무엇에 빗댄 장면인지 한 줄'),
  floor: z.enum(MODEL_FLOORS).default('none'),
  dust: z.boolean().default(true),
  parts: z.array(part).min(1).max(PARTS_MAX),
  lines: z.array(modelLine).max(LINES_MAX).default([]),
  shots: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z][a-z0-9_]{0,15}$/, '샷 이름은 영문 소문자로 시작하고 소문자, 숫자, _ 로 16자까지'),
        feel: z.enum(SHOT_FEELS).default('calm'),
        start: camera,
        end: camera,
      }),
    )
    .min(1)
    .max(10),
});
