import { PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { CATALOG, PLANNED } from '@forgestead/contract/catalog.ts';
import { expect, test } from 'bun:test';

import { manifest as dev } from '../apps/dev/server/src/shell/manifest.ts';
import { manifest as research } from '../apps/research/server/src/shell/manifest.ts';
import { manifest as video } from '../apps/video/server/src/shell/manifest.ts';

test('플랫폼마다 소개가 있고, 아이콘과 색이 소개서와 같다', () => {
  const manifests = { dev: dev('1.0.0'), research: research('1.0.0'), video: video('1.0.0') };
  expect(Object.keys(CATALOG).sort()).toEqual(PLATFORMS.map((p) => p.id).sort());
  for (const { id } of PLATFORMS) {
    const { icon, accent } = manifests[id];
    expect({ id, icon: CATALOG[id]?.icon, accent: CATALOG[id]?.accent }).toEqual({ id, icon, accent });
  }
});

test('함께 쓰는 플랫폼은 소개가 있는 다른 플랫폼이다', () => {
  for (const [id, { links }] of Object.entries(CATALOG)) {
    for (const link of links) {
      expect(link.id).not.toBe(id);
      expect(CATALOG[link.id]).toBeDefined();
    }
  }
});

test('예정인 플랫폼은 서로 겹치지 않고, 이미 나온 것이 아니다', () => {
  const ids = PLANNED.map((e) => e.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.filter((id) => CATALOG[id] !== undefined)).toEqual([]);
});
