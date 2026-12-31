import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundledPackages } from '@forgestead/agent-core/product/notices.ts';
import { afterAll, describe, expect, test } from 'bun:test';

import type { EpisodeVisual } from '../src/api/visual.ts';
import { visualItems } from '../src/check/check-text.ts';
import { visualGuide } from '../src/lecture/lecture-prompt.ts';
import { assetUrl, STAGE_JS } from '../src/render/assets.ts';
import { segmentsOf } from '../src/render/segments.ts';
import { buildSound, moods } from '../src/render/sound.ts';
import { buildStage, prepareStage } from '../src/render/stage-bundle.ts';
import { buildTimeline, framesToCapture, LEAD_SEC, TAIL_SEC } from '../src/render/timeline.ts';
import { checkVisual } from '../src/render/visual-check.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { encodeStereo, tighten } from '../src/render/wav.ts';
import { stageScene } from '../src/render/world-data.ts';
import { visualSeconds } from '../src/tools/lecture-tools.ts';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) {
    rmSync(d, { recursive: true, force: true });
  }
});
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'va-stage-'));
  dirs.push(dir);
  return dir;
}

const beat = (shot: string | null, more: object = {}) => ({ say: '말합니다.', shot, ...more });
const nodes = { kind: 'nodes', items: [{ label: 'Disk 0' }, { label: 'Disk 1' }] };
const one = (world: object | null, beats: object[], more: object = {}) =>
  parseEpisodeVisual({ title: '시험', scenes: [{ id: 'w', heading: null, world, beats, ...more }] });
const problems = (...args: Parameters<typeof one>) => checkVisual(one(...args)).join('\n');

describe('3D 장면 검사', () => {
  test('맞는 설계와 시료는 통과한다', () => {
    expect(problems(nodes, [beat('wide'), beat('fail:2'), beat('rebuild:2'), beat(null)])).toBe('');
    const sample: unknown = JSON.parse(readFileSync(join(import.meta.dir, '../scripts/samples/worlds.json'), 'utf8'));
    expect(checkVisual(parseEpisodeVisual(sample))).toEqual([]);
  });

  test('없는 샷, 없는 장치, 고장 없는 되살림, 빠진 첫 샷을 거절한다', () => {
    expect(problems({ kind: 'disk' }, [beat('fly')])).toContain('disk 에 샷 fly 이 없습니다');
    expect(problems(nodes, [beat('fail')])).toContain('샷 fail 이 없습니다');
    expect(problems(nodes, [beat('item:3')])).toContain('가리키는 장치가 없습니다(1~2)');
    expect(problems(nodes, [beat('wide'), beat('rebuild:1')])).toContain('앞에 fail:1');
    expect(problems(nodes, [beat(null)])).toContain('첫 박자에는 shot');
  });

  test('평면 요소와 섞거나 items 가 맞지 않으면 거절한다', () => {
    const box = { id: 'b', kind: 'box', at: [2, 2], size: [3, 1], label: '상자' };
    expect(problems({ kind: 'disk' }, [beat('top')], { elements: [box] })).toContain('elements 를 놓지 않습니다');
    expect(problems(null, [beat('top')], { elements: [box] })).toContain('3D 장면(world)에서만');
    expect(problems({ kind: 'nodes' }, [beat('wide')])).toContain('둘 이상');
    expect(problems({ ...nodes, kind: 'chip' }, [beat('fly')])).toContain('items 를 쓰지 않습니다');
    expect(problems({ ...nodes, kind: 'bars' }, [beat('wide')])).toContain('value 를 적으세요');
    expect(problems({ ...nodes, links: [[1, 3]] }, [beat('wide')])).toContain('links 의 [1, 3]');
  });

  test('Claude 에게 주는 예시는 검사를 통과한다', () => {
    const scenes = /```json\n([\s\S]+?)\n```/
      .exec(visualGuide(7))![1]!
      .split('\n')
      .map((line) => JSON.parse(line) as unknown);
    expect(scenes).toHaveLength(3);
    expect(checkVisual(parseEpisodeVisual({ title: '예', scenes }))).toEqual([]);
  });
});

describe('3D 장면의 시간표와 조각', () => {
  const visual = one(nodes, [beat('wide', { hold: 1 }), beat('fail:2', { overlay: { kind: 'punch', text: '고장' } })]);
  const tl = buildTimeline(visual, [[2, 1]]);
  const time = tl.scenes[0]!;

  test('3D 로 시작하면 제목 화면이 없고, hold 만큼 더 머물며, 모든 프레임을 찍는다', () => {
    expect(time.start).toBe(0);
    expect(time.beats[0]!.end).toBeGreaterThan(LEAD_SEC + 3);
    expect(tl.total).toBeGreaterThanOrEqual(time.beats[1]!.start + 1 + TAIL_SEC - 1e-9);
    expect(framesToCapture(tl, 30).every(Boolean)).toBe(true);
    expect(visualSeconds(visual, 4)).toBeCloseTo((2 * 5) / 4 + 1 + 0.4, 5);
  });

  test('그리개에는 장치 번호를 0부터 주고, 글을 빼면 overlay 가 없다', () => {
    const scene = visual.scenes[0]!;
    const data = stageScene(scene, scene.world!, time, true);
    expect(data.beats.map((b) => b.shot)).toEqual(['wide', 'fail:1']);
    expect(data.beats[0]!.start).toBe(time.start);
    expect(data.beats[1]!.overlay).toMatchObject({ kind: 'punch', text: '고장' });
    expect(stageScene(scene, scene.world!, time, false).beats[1]!.overlay).toBeNull();
  });

  test('프레임 없는 썸네일 조각과 장면 조각을 만들고, 임시 폴더가 치워지면 다시 묶어도 키가 같다', async () => {
    const cover = { title: '제목', series: '과목', part: null };
    await prepareStage(tempDir);
    const [poster, scene] = segmentsOf(visual, [[2, 1]], cover);
    expect(poster!.capture).toHaveLength(0);
    expect(poster!.posterAt).toBeGreaterThan(0);
    expect(scene!.capture.length).toBe(Math.round(tl.total * 30));
    // 같은 프로세스의 다른 시험이 먼저 묶었을 수 있어, 지금 쓰는 파일을 지운다
    rmSync(fileURLToPath(assetUrl(STAGE_JS)));
    const second = tempDir();
    await prepareStage(() => second);
    expect(existsSync(join(second, 'stage.js'))).toBe(true);
    expect(segmentsOf(visual, [[2, 1]], cover).map((s) => s.key)).toEqual([poster!.key, scene!.key]);
  });

  test('내용 검증은 장치 이름과 얹은 글도 본다', () => {
    const [item] = visualItems(visual);
    expect(item!.screen).toContain('Disk 1');
    expect(item!.screen).toContain('고장');
  });

  test('화살표 머리의 이름은 장면마다 다르다', () => {
    const arrows = (id: string) => ({
      id,
      heading: null,
      elements: [
        { id: 'a', kind: 'box', at: [1, 2], size: [2, 1], label: 'A' },
        { id: 'b', kind: 'box', at: [8, 2], size: [2, 1], label: 'B' },
        { id: 'ab', kind: 'arrow', from: 'a', to: 'b' },
      ],
      beats: [{ say: '말' }],
    });
    const flat = parseEpisodeVisual({ title: '시험', scenes: [arrows('one'), arrows('two')] });
    const html = segmentsOf(flat, [[1], [1]], { title: '제목', series: '과목', part: null })[2]!.html;
    const ids = [...html.matchAll(/<marker id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [, id] of html.matchAll(/url\(#(head-[^)]+)\)/g)) {
      expect(ids).toContain(id);
    }
  });
});

describe('소리', () => {
  const visual: EpisodeVisual = one(nodes, [beat('wide'), beat('fail:2', { hold: 1 }), beat('rebuild:2')]);
  const tl = buildTimeline(visual, [[1, 1, 1]]);

  test('고장 나는 순간 음악이 멎는다', () => {
    const at = tl.scenes[0]!.beats[1]!.start;
    expect(moods(visual, tl).some(([from, to, level]) => level === 0 && from >= at && from < at + 1 && to > from)).toBe(true);
  });

  test('좌우 소리가 영상 길이와 같고, 넘치지 않고, 만들 때마다 같다', () => {
    const voice = { sampleRate: 24000, samples: new Int16Array(Math.round(tl.total * 24000)) };
    const a = buildSound(visual, tl, voice);
    const b = buildSound(visual, tl, voice);
    expect(a.left.length / 48000).toBeCloseTo(tl.total, 2);
    expect(a.left.every((v) => Math.abs(v) <= 1)).toBe(true);
    expect(a.left.some((v) => Math.abs(v) > 0.02)).toBe(true);
    expect(Buffer.from(a.right.buffer).equals(Buffer.from(b.right.buffer))).toBe(true);
    const wav = encodeStereo(a.left, a.right, 48000);
    expect(new DataView(wav.buffer).getUint16(22, true)).toBe(2);
  });

  test('말소리의 앞뒤와 문장 사이 침묵을 줄이고, 정적은 그대로 둔다', () => {
    const rate = 1000;
    const samples = new Int16Array(4000);
    samples.fill(5000, 1000, 1500);
    samples.fill(5000, 2500, 3000);
    const out = tighten({ sampleRate: rate, samples });
    expect(out.samples.length / rate).toBeGreaterThan(1.1);
    expect(out.samples.length / rate).toBeLessThan(1.35);
    const quiet = { sampleRate: rate, samples: new Int16Array(2000) };
    expect(tighten(quiet)).toBe(quiet);
  });
});

test('따로 묶는 3D 코드의 패키지도 서드파티 목록에 적힌다', async () => {
  const { inputs } = await buildStage(tempDir());
  expect(bundledPackages(inputs, process.cwd()).some((dir) => dir.endsWith('/three'))).toBe(true);
});
