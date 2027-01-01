import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { EpisodeVisual } from '../src/api/visual.ts';
import { visualItems } from '../src/check/check-text.ts';
import { lectureSystemAppend } from '../src/lecture/lecture-prompt.ts';
import type { InspectOptions } from '../src/render/inspect.ts';
import { fitMotion, motionSeconds } from '../src/render/motion.ts';
import { moods } from '../src/render/sound.ts';
import { TONE_COLORS } from '../src/render/theme.ts';
import { buildTimeline } from '../src/render/timeline.ts';
import { checkVisual } from '../src/render/visual-check.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { stageScene } from '../src/render/world-data.ts';
import { lectureToolName, PREVIEWS_MAX } from '../src/tools/lecture-tools.ts';
import { fitted } from '../stage/data.ts';
import { compile, ExprError } from '../stage/expr.ts';
import { fakeInspect, type Harness, harness } from './support/harness.ts';

const SHOTS = new Set(['crash']);
const value = (expr: string, vars: { t?: number; i?: number; n?: number; since?: number } = {}) =>
  compile(expr, SHOTS)({ t: vars.t ?? 0, i: vars.i ?? 0, n: vars.n ?? 1, since: () => vars.since ?? -1e6 });

describe('움직임 식', () => {
  test('셈의 차례, 비교, 함수, 변수를 계산한다', () => {
    expect(value('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(value('-(2 - 5) * 2')).toBe(6);
    expect(value('10 - 3 - 2')).toBe(5);
    expect(value('-1 % 4')).toBe(3);
    expect(value('5 / 0')).toBe(0);
    expect(value('if(i >= 2, 10, 20)', { i: 2 })).toBe(10);
    expect(value('mix(2, 4, 0.5) + clamp(9, 0, 1) + n', { n: 3 })).toBe(7);
    expect(value('cos(i / n * 2 * pi)', { i: 1, n: 2 })).toBeCloseTo(-1);
    expect(value('rnd(7)')).toBe(value('rnd(7)'));
  });

  test('go 는 샷의 일이 일어나기 전에는 0, 끝난 뒤에는 1 이다', () => {
    expect(value('go(crash, 2)')).toBe(0);
    expect(value('go(crash, 2)', { since: 1 })).toBe(0.5);
    expect(value('go(crash, 2)', { since: 9 })).toBe(1);
    expect(value('go(crash, 2, 1)', { since: 1 })).toBe(0);
  });

  test('셈이 아닌 것은 읽지 않는다', () => {
    for (const bad of [
      'globalThis',
      'constructor(1)',
      'toString',
      'fetch("x")',
      't.x',
      'a => 1',
      '1; 2',
      '`x`',
      't = 1',
      '1 +',
      'sin(1, 2)',
      'go(boom, 1)',
      '1 2',
      '('.repeat(40),
      '1+'.repeat(200) + '1',
    ]) {
      expect(() => value(bad)).toThrow(ExprError);
    }
  });
});

const camera = { from: [0, 3, 12], to: [0, 1, 0] };
const shot = (name: string, more: object = {}) => ({ name, start: camera, end: { ...camera, from: [2, 3, 11] }, ...more });
const part = { id: 'core', shape: 'box', at: [0, 1, 0], size: [2, 2, 2], labels: ['핵심'] };
const model = (more: object = {}) => ({ idea: '상자', parts: [part], shots: [shot('wide'), shot('crash', { feel: 'off' })], ...more });
const visual = (m: object | null, shots: (string | null)[] = ['wide', 'crash'], kind = 'custom') =>
  parseEpisodeVisual({
    title: '시험',
    scenes: [{ id: 'w', heading: null, world: { kind, model: m }, beats: shots.map((s) => ({ say: '말합니다.', shot: s })) }],
  });
const problems = (...args: Parameters<typeof visual>) => checkVisual(visual(...args)).join('\n');

describe('새로 짓는 3D 장면의 검사', () => {
  test('맞는 설계와 시료는 통과한다', () => {
    expect(problems(model())).toBe('');
    const sample: unknown = JSON.parse(readFileSync(join(import.meta.dir, '../scripts/samples/models.json'), 'utf8'));
    expect(checkVisual(parseEpisodeVisual(sample))).toEqual([]);
  });

  test('틀린 식, 없는 샷, 일어나지 않는 일을 어디인지와 함께 알려 준다', () => {
    const at = (x: string) => model({ parts: [{ ...part, at: [x, 1, 0] }] });
    expect(problems(at('window.x'))).toContain('부품 core 의 at: 「window.x」');
    expect(problems(at('go(boom, 1)'))).toContain('「boom」 샷이 shots 에 없습니다');
    expect(problems(at('go(crash, 1)'), ['wide'])).toContain('샷 crash 을 쓰는 박자가 없어');
    expect(checkVisual(visual(at('go(crash, 1)'), ['wide']), true)).toEqual([]);
    expect(problems(at('exp(t * 900)'))).toContain('셈할 수 없거나 너무 큽니다');
    expect(problems(model(), ['spin'])).toContain('있는 샷: wide, crash');
    expect(problems(model(), [null])).toContain('첫 박자에는 shot');
    expect(problems(model({ shots: [shot('wide'), shot('crash'), shot('go')] }))).toContain('샷 이름 go');
  });

  test('아무것도 보이지 않는 박자와 너무 많은 부품을 거절한다', () => {
    const away = shot('crash', { end: { from: [0, 3, 12], to: [0, 3, 40] } });
    expect(problems(model({ shots: [shot('wide'), away] }))).toContain('박자 2: 카메라에 보이는 부품이 없습니다');
    expect(problems(model({ parts: [{ ...part, show: 0 }] }))).toContain('박자 1: 카메라에 보이는');
    const many = Array.from({ length: 5 }, (_, i) => ({ ...part, id: `p${i}`, count: 1000 }));
    expect(problems(model({ parts: many }))).toContain('4000개까지');
  });

  test('model 은 custom 에만, 반드시 적는다', () => {
    expect(problems(null)).toContain('custom 에는 model 을 적으세요');
    expect(problems(model(), ['rush'], 'stream')).toContain('stream 에는 model 을 쓰지 않습니다');
  });
});

test('그리개에는 색을 풀어 주고, 샷의 느낌이 소리를 정하고, 이름은 내용 검증이 본다', () => {
  const v = visual(model());
  const tl = buildTimeline(v, [[2, 2]]);
  const data = stageScene(v.scenes[0]!, v.scenes[0]!.world!, tl.scenes[0]!, true);
  expect(data.beats.map((b) => b.shot)).toEqual(['wide', 'crash']);
  expect(data.model!.parts[0]).toMatchObject({ color: TONE_COLORS.blue, other: TONE_COLORS.red });
  const at = tl.scenes[0]!.beats[1]!.start;
  expect(moods(v, tl).some(([from, , level]) => level === 0 && from >= at && from < at + 1)).toBe(true);
  expect(visualItems(v)[0]!.screen).toContain('핵심');
});

test('짧은 박자에서는 움직임을 빠르게 돌려 안에 끝내고, 본편은 그대로 둔다', () => {
  // 쌓이기 시작하는 때가 3.8초 뒤라, 2초 박자에서는 쌓이는 모습이 나오지 않던 설계
  const stack = { ...part, count: 4, at: [0, 'i + 5 * (1 - go(crash, 0.8, i * 0.65 + 3.8))', 0], labels: [] };
  const v = visual(model({ parts: [part, stack] }));
  const scene = v.scenes[0]!;
  expect(motionSeconds(scene.world!.model!).get('crash')).toBeCloseTo(6.55);
  const time = buildTimeline(v, [[2, 2]]).scenes[0]!;
  const fits = fitMotion(scene, scene.world!.model!, time.beats);
  expect(Object.keys(fits)).toEqual(['crash']);
  expect(stageScene(scene, scene.world!, time, true).fits).toEqual({});
  expect(stageScene(scene, scene.world!, time, true, undefined, true).fits).toEqual(fits);
  const at = time.beats[1]!.start;
  const since = (t: number) => fitted(t - at, fits.crash);
  expect(since(at + fits.crash!.room)).toBeCloseTo(6.55);
  expect(since(at + fits.crash!.room + 1)).toBeCloseTo(7.55);
  expect(at + fits.crash!.room).toBeLessThan(time.beats[1]!.end);
  expect(since(at - 1)).toBe(-1);
  const long = buildTimeline(v, [[2, 9]]).scenes[0]!;
  expect(fitMotion(scene, scene.world!.model!, long.beats)).toEqual({});
});

let h: Harness | null = null;
afterEach(() => {
  h?.close();
  h = null;
});

describe('미리 보기', () => {
  /** 편을 만드는 Claude 가 `work` 를 한다. 브라우저 자리에는 아무 파일이나 둔다(가짜가 찍는다). */
  async function write(
    work: (call: (name: 'preview_scene' | 'save_episode_visual', input: object) => Promise<string>) => Promise<void>,
    browser = true,
  ) {
    const inspected: InspectOptions[] = [];
    h = harness({
      start: true,
      env: { VIDEO_AGENT_BROWSER: browser ? process.execPath : '/none' },
      inspectEpisode: (o) => {
        inspected.push(o);
        return fakeInspect(o);
      },
      respond: async (req, tools) => {
        if (req.allowedTools.includes(lectureToolName('save_topics'))) {
          const topic = { title: '하나', goal: '안다', covers: ['절'], targetSec: 180 };
          await tools.call(lectureToolName('save_topics'), { episodes: [topic] });
        } else if (req.allowedTools.includes(lectureToolName('save_episode_visual'))) {
          await work(async (name, input) => JSON.stringify(await tools.call(lectureToolName(name), { ...input })));
        }
      },
    });
    const p = h.projects.create('강의', { category: 'LECTURE' });
    h.projects.setLectureSettings(p.id, { checkContent: false, checkVideo: false, approveScripts: true });
    h.assets.writeBrief(p.id, 'a.md', '## 절\n\n글');
    h.episodes.startTopics(p.id);
    await h.queue.idle();
    return { inspected, project: p.id };
  }
  const long = (v: EpisodeVisual) => ({
    ...v,
    scenes: v.scenes.map((s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, say: '가'.repeat(500) })) })),
  });

  test('장면 하나를 소리 없이 찍어 파일을 알려 주고, 틀린 장면은 찍지 않는다', async () => {
    const answers: string[] = [];
    const { inspected, project } = await write(async (call) => {
      answers.push(await call('preview_scene', { scene: visual(model()).scenes[0] }));
      answers.push(await call('preview_scene', { scene: visual(model(), ['none']).scenes[0] }));
      await call('save_episode_visual', long(visual(model())));
    });
    expect(answers[0]).toContain('outputs/episodes/1/preview/w/review/w-2.jpg');
    expect(answers[1]).toContain('찍지 않았습니다');
    expect(inspected).toHaveLength(1);
    expect(inspected[0]!.speech.voiceKey).toStartWith('silent:');
    // 다음 편을 짓는 세션은 이 편이 쓴 비유를 안다
    const ctx = {
      project: h!.projects.get(project),
      groupId: null,
      notes: [],
      materials: [],
      episodes: h!.episodes.list(project),
      charsPerSec: 7,
    };
    expect(lectureSystemAppend(ctx, false)).toContain('3D: 상자');
  });

  test('횟수를 넘으면 그만두게 하고, 브라우저가 없으면 건너뛰게 한다', async () => {
    let last = '';
    const { inspected } = await write(async (call) => {
      for (let i = 0; i <= PREVIEWS_MAX; i++) {
        last = await call('preview_scene', { scene: visual(model()).scenes[0] });
      }
      await call('save_episode_visual', long(visual(model())));
    });
    expect(inspected).toHaveLength(PREVIEWS_MAX);
    expect(last).toContain(`${PREVIEWS_MAX}번까지`);
    h!.close();
    await write(async (call) => {
      last = await call('preview_scene', { scene: visual(model()).scenes[0] });
      await call('save_episode_visual', long(visual(model())));
    }, false);
    expect(last).toContain('미리 볼 수 없습니다');
  });
});
