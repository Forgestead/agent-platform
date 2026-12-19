import { chmodSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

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

test('덮어쓸 때 있던 파일의 권한(mode)을 그대로 둔다', () => {
  const p = f.project();
  const file = join(p.root, 'RESEARCH.md');
  for (const mode of [0o600, 0o640, 0o664]) {
    writeFileSync(file, 'old');
    chmodSync(file, mode);
    writeInside(p.root, 'RESEARCH.md', 'new');
    expect(statSync(file).mode & 0o777, mode.toString(8)).toBe(mode);
    expect(readFileSync(file, 'utf8')).toBe('new');
  }
});

test('쓰고 나면 임시 파일이 남지 않고, 덮어쓰기도 된다', () => {
  const p = f.project();
  writeInside(p.root, 'RESEARCH.md', 'a');
  writeInside(p.root, 'RESEARCH.md', 'b');
  expect(readFileSync(join(p.root, 'RESEARCH.md'), 'utf8')).toBe('b');
  expect(readdirSync(p.root)).toEqual(['RESEARCH.md']);
});
