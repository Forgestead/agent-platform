import { afterEach, beforeEach, expect, test } from 'bun:test';
import { linkSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeInside } from '../src/project/safe-write.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

test('대상이 폴더 밖 파일의 하드 링크여도 밖 파일은 그대로다(새 파일에 써서 이름을 바꾼다)', () => {
  const p = f.project();
  const outside = join(f.tempDir('ra-outside-'), 'authorized_keys');
  writeFileSync(outside, 'OUTSIDE-ORIGINAL\n');
  mkdirSync(join(p.root, 'experiments', '001-x'), { recursive: true });
  mkdirSync(join(p.root, 'references'));
  for (const rel of ['RESEARCH.md', 'experiments/001-x/plan.md', 'references/research-agent.bib']) {
    linkSync(outside, join(p.root, rel));
    expect(statSync(outside).nlink).toBeGreaterThan(1);
    writeInside(p.root, rel, `서버가 쓴 ${rel}\n`);
    expect(readFileSync(outside, 'utf8'), rel).toBe('OUTSIDE-ORIGINAL\n');
    expect(readFileSync(join(p.root, rel), 'utf8')).toBe(`서버가 쓴 ${rel}\n`);
    expect(statSync(join(p.root, rel)).nlink).toBe(1);
  }
  expect(statSync(outside).nlink).toBe(1);
});

test('쓰고 나면 임시 파일이 남지 않고, 덮어쓰기도 된다', () => {
  const p = f.project();
  writeInside(p.root, 'RESEARCH.md', 'a');
  writeInside(p.root, 'RESEARCH.md', 'b');
  expect(readFileSync(join(p.root, 'RESEARCH.md'), 'utf8')).toBe('b');
  expect(readdirSync(p.root)).toEqual(['RESEARCH.md']);
});
