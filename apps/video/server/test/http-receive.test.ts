import { RECEIVE_PATH, type Received, type Transfer, TRANSFER_FILES_MAX } from '@forgestead/contract/transfer.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { type Harness, harness } from './support/harness.ts';
import { BASE, client, ORIGIN } from './support/http.ts';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const DATA: Transfer = {
  kind: 'video',
  title: '캐시 정책 비교',
  body: '## 연구 질문\n\nLRU 가 나은가',
  place: null,
  from: '연구 「캐시」',
};

let h: Harness;
beforeEach(() => {
  h = harness();
});
afterEach(() => h.close());

async function post(data: Transfer, files: readonly (readonly [string, Uint8Array<ArrayBuffer>])[] = [], origin = true) {
  const form = new FormData();
  form.set('data', JSON.stringify(data));
  for (const [name, bytes] of files) {
    form.append('file', new Blob([bytes]), name);
  }
  const headers = origin ? { Origin: ORIGIN } : undefined;
  const res = await client(h).handler(new Request(`${BASE}${RECEIVE_PATH}`, { method: 'POST', body: form, ...(headers && { headers }) }));
  return { status: res.status, answer: (await res.json()) as Received };
}

test('보낸 글은 설명, 그림은 자료가 되는 프로젝트를 만든다', async () => {
  const { answer } = await post(DATA, [
    ['a.png', PNG],
    ['a.png', PNG],
  ]);
  const [p] = h.projects.list();
  expect(answer).toEqual({ ok: true, result: '영상 프로젝트를 만들었습니다.', href: `/projects/${p!.id}/materials` });
  expect(p!.name).toBe(DATA.title);
  const assets = h.assets.list(p!.id);
  expect(assets.map((a) => a.kind).sort()).toEqual(['BRIEF', 'MATERIAL', 'MATERIAL']);
  expect(h.assets.briefText(assets.find((a) => a.kind === 'BRIEF')!)).toContain('보낸 곳: 연구 「캐시」');
});

test('받지 못할 것이 섞이면 프로젝트를 만들지 않는다', async () => {
  const bad = new TextEncoder().encode('그림이 아니다');
  expect((await post(DATA, [['a.png', bad]])).answer.ok).toBe(false);
  expect((await post(DATA, Array(TRANSFER_FILES_MAX + 1).fill(['a.png', PNG]))).answer.ok).toBe(false);
  expect((await post({ ...DATA, kind: 'issue' })).answer.ok).toBe(false);
  expect((await post(DATA, [], false)).status).toBe(403);
  expect(h.projects.list()).toEqual([]);
});
