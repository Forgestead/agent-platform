import { afterEach, describe, expect, test } from 'bun:test';

import { FIRST_LOOK, FIRST_MUSIC, LOOKS, MUSICS } from '../src/api/looks.ts';
import type { ProjectDetail } from '../src/api/types.ts';
import { coverOf } from '../src/lecture/episode-view.ts';
import { musicSample, SCORES } from '../src/render/music.ts';
import { segmentsOf } from '../src/render/segments.ts';
import { buildSound } from '../src/render/sound.ts';
import { paletteOf } from '../src/render/theme.ts';
import { buildTimeline } from '../src/render/timeline.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

const flat = parseEpisodeVisual({
  title: '시험',
  scenes: ['a', 'b'].map((id) => ({
    id,
    heading: null,
    elements: [{ id: 'x', kind: 'box', at: [2, 2], size: [3, 1], label: '상자', tone: 'red' }],
    beats: [{ say: '말' }],
  })),
});

describe('시리즈의 색', () => {
  test('쪽마다 그 색을 싣고, 색이 바뀌면 모든 조각을 다시 찍는다', () => {
    const pages = (look: 'neon' | null) => segmentsOf(flat, [[1], [1]], { title: '제목', series: null, part: null, look });
    const [first, neon] = [pages(null), pages('neon')];
    for (const s of neon) {
      expect(s.html).toContain(`--bg:${paletteOf('neon').background}`);
      expect(s.html).toContain(`--c-red:${paletteOf('neon').tones.red}`);
    }
    expect(first[1]!.html).toContain(`--bg:${paletteOf(FIRST_LOOK).background}`);
    expect(new Set([...first, ...neon].map((s) => s.key)).size).toBe(6);
  });
});

describe('배경 음악', () => {
  test('악보마다 다른 소리가 나고, 넘치지 않고, 만들 때마다 같다', () => {
    const heard = MUSICS.map((m) => musicSample(m.name).left);
    for (const [i, a] of heard.entries()) {
      expect(a.every((v) => Math.abs(v) <= 1)).toBe(true);
      expect(Math.sqrt(a.reduce((n, v) => n + v * v, 0) / a.length)).toBeGreaterThan(0.02);
      expect(heard.slice(i + 1).some((b) => Buffer.from(a.buffer).equals(Buffer.from(b.buffer)))).toBe(false);
    }
    expect(Buffer.from(musicSample('night').left.buffer).equals(Buffer.from(heard[2]!.buffer))).toBe(true);
    for (const s of Object.values(SCORES)) {
      expect([s.kick, s.hat, s.bass].map((x) => x.length)).toEqual([16, 16, 16]);
    }
  });

  test('영상의 음악이 고른 것을 따른다', () => {
    const tl = buildTimeline(flat, [[1], [1]]);
    const voice = { sampleRate: 24000, samples: new Int16Array(Math.round(tl.total * 24000)) };
    const [a, b] = [buildSound(flat, tl, voice), buildSound(flat, tl, voice, 'drive')];
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(false);
  });
});

let h: Harness | null = null;
afterEach(() => h?.close());

test('새 프로젝트는 덜 쓴 색과 음악을 받고, 고르거나 바꿀 수 있고, 영상에 전해진다', async () => {
  h = harness();
  const c = client(h);
  const make = async (body: object) => (await (await c.json('POST', '/api/projects', { name: '강의', ...body })).json()) as ProjectDetail;
  const looks: string[] = [];
  for (let i = 0; i <= LOOKS.length; i++) {
    looks.push((await make({})).project.look);
  }
  expect(looks).toEqual([...LOOKS.map((l) => l.name), FIRST_LOOK]);
  const { project } = await make({ look: 'gold', music: 'night' });
  expect(project).toMatchObject({ look: 'gold', music: 'night' });
  const path = `/api/projects/${project.id}`;
  const patched = (await (await c.json('PATCH', path, { music: 'quest' })).json()) as ProjectDetail;
  expect(patched.project).toMatchObject({ look: 'gold', music: 'quest' });
  expect((await c.json('PATCH', path, { look: '없음' })).status).toBe(400);
  const row = h.projects.get(project.id);
  expect(coverOf({ source: 'TOPIC', number: 1 } as never, flat, row)).toMatchObject({ look: 'gold', music: 'quest' });

  const wav = await c.get(`/api/music/${FIRST_MUSIC}/sample`);
  expect(wav.headers.get('content-type')).toBe('audio/wav');
  expect((await c.get('/api/music/none/sample')).status).toBe(400);
});
