import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { readEnvFile } from '../src/config/env.ts';
import { writeEnvValues } from '../src/config/env-write.ts';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-core-env-write-'));
  file = join(dir, '.env');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('있는 키는 그 줄을 바꾸고 다른 줄과 주석은 그대로 둔다', () => {
  writeFileSync(file, '# 설명\nA=1\n# TOKEN=예시\nTOKEN=   # 비어 있음\nB="x y"\n');
  writeEnvValues(file, { TOKEN: 'abc_123' });
  expect(readFileSync(file, 'utf8')).toBe('# 설명\nA=1\n# TOKEN=예시\nTOKEN=abc_123\nB="x y"\n');
});

test('없는 키는 끝에 더하고, 줄바꿈은 파일의 것을 따른다', () => {
  writeFileSync(file, 'A=1\r\n');
  writeEnvValues(file, { B: '2' });
  expect(readFileSync(file, 'utf8')).toBe('A=1\r\nB=2\r\n');
  writeFileSync(file, 'A=1');
  writeEnvValues(file, { B: '2' });
  expect(readFileSync(file, 'utf8')).toBe('A=1\nB=2\n');
});

test('같은 키가 여러 줄이면 모두 바꿔 읽는 값이 새 값이다', () => {
  writeFileSync(file, 'T=old\nT=older\n');
  writeEnvValues(file, { T: '' });
  expect(readEnvFile(file).get('T')).toBe('');
});

test('파일이 없으면 만들고, 소유자만 읽고 쓰며, 임시 파일을 남기지 않는다', () => {
  writeEnvValues(file, { T: 'v' });
  expect(readEnvFile(file).get('T')).toBe('v');
  expect(readdirSync(dir)).toEqual(['.env']);
  if (process.platform !== 'win32') {
    expect(statSync(file).mode & 0o777).toBe(0o600);
  }
});

test.skipIf(process.platform === 'win32')('링크로 둔 파일이면 가리키는 파일을 바꾸고 링크는 남긴다', () => {
  const real = join(dir, 'real.env');
  writeFileSync(real, 'T=old\n');
  symlinkSync(real, file);
  writeEnvValues(file, { T: 'new' });
  expect(readFileSync(real, 'utf8')).toBe('T=new\n');
});

test('줄을 깨는 값은 받지 않고, 오류에 값을 싣지 않는다', () => {
  writeFileSync(file, 'T=old\n');
  for (const bad of ['a\nX=1', 'a #b', '"q"']) {
    expect(() => writeEnvValues(file, { T: bad })).toThrow('설정 파일에 적을 수 없는 값입니다: T');
  }
  expect(readFileSync(file, 'utf8')).toBe('T=old\n');
});
