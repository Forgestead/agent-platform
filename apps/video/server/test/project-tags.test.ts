import { afterEach, expect, test } from 'bun:test';

import { TAG_MAX_CHARS, TAGS_MAX } from '../src/api/limits.ts';
import type { ProjectDetail } from '../src/api/types.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h?.close();
});

test('태그를 다듬어 저장하고, 주지 않으면 그대로 두며, 한도를 넘으면 400', async () => {
  h = harness();
  const c = client(h);
  const made = (await (
    await c.json('POST', '/api/projects', { name: '강의', tags: [' #운영체제 ', 'OS', 'os', ''] })
  ).json()) as ProjectDetail;
  expect(made.project.tags).toEqual(['운영체제', 'OS']);
  const url = `/api/projects/${made.project.id}`;

  const renamed = (await (await c.json('PATCH', url, { name: '새 이름' })).json()) as ProjectDetail;
  expect(renamed.project.tags).toEqual(['운영체제', 'OS']);

  expect((await c.json('PATCH', url, { tags: ['가'.repeat(TAG_MAX_CHARS + 1)] })).status).toBe(400);
  expect((await c.json('PATCH', url, { tags: Array.from({ length: TAGS_MAX + 1 }, (_, i) => `t${i}`) })).status).toBe(400);

  const cleared = (await (await c.json('PATCH', url, { tags: [] })).json()) as ProjectDetail;
  expect(cleared.project.tags).toEqual([]);
});
