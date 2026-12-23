import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, expect, test } from 'bun:test';

import { realPath, sameFile } from '../src/platform/real-path.ts';
import { coreSourceDir, fileId, isCompiled, newestMtime, SOURCE_EXTENSIONS, thisProgram } from '../src/platform/running-build.ts';

const root = mkdtempSync(join(tmpdir(), 'agent-core-build-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('소스 폴더에서 가장 늦게 고친 .ts 의 시각(하위 폴더 포함, 다른 확장자는 보지 않는다)', () => {
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  const at = (name: string, sec: number) => {
    writeFileSync(join(root, 'src', name), '');
    utimesSync(join(root, 'src', name), sec, sec);
  };
  at('a.ts', 1_000);
  at('deep/b.ts', 3_000);
  at('notes.md', 9_000);
  expect(newestMtime(join(root, 'src'), '.ts')).toBe(3_000_000);
  // 소스 실행은 글로 불러오는 파일(마이그레이션 SQL·설정 틀)도 본다
  at('deep/0001_x.sql', 5_000);
  expect(newestMtime(join(root, 'src'), SOURCE_EXTENSIONS)).toBe(5_000_000);
  expect(newestMtime(join(root, 'nope'), '.ts')).toBeNull();
});

test('실행 파일 안의 가상 폴더를 알아보고, 이 프로세스(소스 실행)는 시작 시각과 소스 시각을 준다', () => {
  expect(isCompiled('/$bunfs/root')).toBe(true);
  expect(isCompiled('B:\\~BUN\\root')).toBe(true);
  expect(isCompiled('/Users/me/server/src/platform')).toBe(false);
  // 이 저장소의 src 를 넘긴다(소스 폴더는 필수 인자)
  const p = thisProgram(join(import.meta.dir, '..', 'src'));
  expect(p.startedAt).toBeLessThanOrEqual(Date.now());
  expect(p.startedAt).toBeGreaterThan(Date.now() - 3_600_000);
  expect(p.builtAt()).toBeGreaterThan(0);
});

test('소스 실행에서 볼 폴더를 주면 그 폴더의 시각을 본다(제품은 자기 src 를 넘긴다)', () => {
  const src = join(root, 'product-src');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'main.ts'), '');
  utimesSync(join(src, 'main.ts'), 7_000, 7_000);
  const p = thisProgram(src);
  expect(p.builtAt()).toBe(7_000_000);
  // 띄운 시각보다 옛날 파일이니 바뀌지 않았다
  expect(p.changed()).toBe(false);
  // 빈 폴더(소스 없음)는 시각을 모른다
  mkdirSync(join(root, 'empty-src'), { recursive: true });
  expect(thisProgram(join(root, 'empty-src')).builtAt()).toBeNull();
});

test('소스 폴더를 여럿 주면 그중 가장 늦게 고친 시각을 본다(제품 src 와 core src — core 판만 바뀌어도 재시작 필요)', () => {
  const product = join(root, 'many-product');
  const core = join(root, 'many-core');
  mkdirSync(product, { recursive: true });
  mkdirSync(core, { recursive: true });
  writeFileSync(join(product, 'main.ts'), '');
  utimesSync(join(product, 'main.ts'), 7_000, 7_000);
  writeFileSync(join(core, 'log.ts'), '');
  utimesSync(join(core, 'log.ts'), 8_000, 8_000);
  expect(thisProgram([product, core]).builtAt()).toBe(8_000_000);
  // 한 폴더만 넘긴 것과 같은 결과(차례 무관), 못 읽는 폴더는 건너뛴다
  expect(thisProgram([core, product]).builtAt()).toBe(8_000_000);
  expect(thisProgram([join(root, 'nope'), product]).builtAt()).toBe(7_000_000);
  expect(thisProgram([join(root, 'nope')]).builtAt()).toBeNull();
  expect(thisProgram([]).builtAt()).toBeNull();
  // core 쪽 파일이 띄운 뒤에 바뀌면 바뀐 것이다
  const later = Date.now() / 1000 + 60;
  utimesSync(join(core, 'log.ts'), later, later);
  expect(thisProgram([product, core]).changed()).toBe(true);
  expect(thisProgram(product).changed()).toBe(false);
});

test('폴더 함수를 주면 볼 때마다 불러 그때의 폴더를 본다', () => {
  const first = join(root, 'late-first');
  const second = join(root, 'late-second');
  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });
  writeFileSync(join(first, 'a.ts'), '');
  utimesSync(join(first, 'a.ts'), 5_000, 5_000);
  writeFileSync(join(second, 'b.ts'), '');
  utimesSync(join(second, 'b.ts'), 6_000, 6_000);
  let dirs: string[] = [first];
  let calls = 0;
  const p = thisProgram(() => {
    calls += 1;
    return dirs;
  });
  expect(calls).toBe(0);
  expect(p.builtAt()).toBe(5_000_000);
  // 만든 뒤 폴더가 바뀌면 다음 차례에 새 폴더를 본다
  dirs = [second];
  expect(p.builtAt()).toBe(6_000_000);
  expect(calls).toBe(2);
  const later = Date.now() / 1000 + 60;
  utimesSync(join(second, 'b.ts'), later, later);
  expect(p.changed()).toBe(true);
});

test('폴더 함수가 던지면 그 차례는 읽은 폴더가 없는 것으로 본다', () => {
  const p = thisProgram(() => {
    throw new Error('core 를 못 풀었다');
  });
  expect(p.builtAt()).toBeNull();
  expect(p.changed()).toBe(false);
});

test('실행 파일이 바뀌었는지는 시각이 아니라 파일로 본다 — 옛 시각으로 바꿔 넣은 새 파일도 알아본다', () => {
  const exe = join(root, 'app');
  writeFileSync(exe, 'v1');
  utimesSync(exe, 1_000, 1_000);
  const before = fileId(exe);
  // 받은 새 파일을 mv 로 넣었다: 내용·번호가 다르고 시각은 띄운 때보다 앞선다
  writeFileSync(join(root, 'app.new'), 'v2-longer');
  utimesSync(join(root, 'app.new'), 900, 900);
  renameSync(join(root, 'app.new'), exe);
  expect(fileId(exe)).not.toBe(before);
  expect(fileId(join(root, 'nope'))).toBeNull();
});

test('core 의 소스 폴더는 이 저장소의 src 이고, thisProgram 에 제품 src 와 함께 넘길 수 있다', () => {
  const dir = coreSourceDir();
  expect(sameFile(dir, join(import.meta.dir, '..', 'src'))).toBe(true);
  expect(dir).toBe(realPath(dir));
  expect(newestMtime(dir, SOURCE_EXTENSIONS)).not.toBeNull();
  const program = thisProgram([join(import.meta.dir, 'no-such-dir'), coreSourceDir()]);
  expect(program.builtAt()).toBe(newestMtime(dir, SOURCE_EXTENSIONS));
});
