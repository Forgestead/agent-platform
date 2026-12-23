import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { cleanEnv } from '../src/platform/child-env.ts';
import { buildExecutable, filesModule, screenFiles } from '../src/product/build-executable.ts';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'core-build-'));
  made.push(dir);
  return dir;
}

describe('넣을 파일', () => {
  test('화면 파일만 고르고 빌드 부산물과 점 파일은 뺀다. 화면이 없으면 던진다', () => {
    const dir = temp();
    expect(() => screenFiles(dir, 'app')).toThrow('화면 앱 빌드가 없습니다');
    mkdirSync(join(dir, 'app', '.vite'), { recursive: true });
    mkdirSync(join(dir, 'app', 'assets'));
    for (const f of ['app/index.html', 'app/.vite/license.json', 'app/assets/a.js', '.gitkeep']) {
      writeFileSync(join(dir, f), '');
    }
    expect(screenFiles(dir, 'app')).toEqual(['app/assets/a.js', 'app/index.html']);
    expect(() => screenFiles(dir, 'app', 'phone')).toThrow('화면 앱 빌드가 없습니다(phone/index.html)');
    mkdirSync(join(dir, 'phone', '.vite'), { recursive: true });
    for (const f of ['phone/index.html', 'phone/.vite/license.json']) {
      writeFileSync(join(dir, f), '');
    }
    expect(screenFiles(dir, 'app', 'phone')).toEqual(['app/assets/a.js', 'app/index.html', 'phone/index.html']);
  });

  test('목록 모듈은 만들 폴더 기준 상대 경로로 가져온다', () => {
    const text = filesModule({ "a'b.css": "/x/static/a'b.css" }, '/x/dist/.build');
    expect(text).toContain(`from "../../static/a'b.css" with { type: 'file' };`);
    expect(text).toContain(`"a'b.css": f0,`);
  });
});

// 실제로 묶어 띄운다(Bun 런타임을 통째로 복사해 느리다)
test.if(process.env.SLOW_TESTS === '1')(
  '묶은 실행 파일이 넣은 화면과 파일을 읽고, 서드파티 목록을 옆에 쓴다',
  async () => {
    const server = temp();
    mkdirSync(join(server, 'src'));
    mkdirSync(join(server, 'static', 'app', '.vite'), { recursive: true });
    mkdirSync(join(server, 'node_modules', '@forgestead'), { recursive: true });
    const core = resolve(import.meta.dir, '..');
    cpSync(join(core, 'src'), join(server, 'node_modules', '@forgestead', 'agent-core', 'src'), { recursive: true });
    for (const f of ['package.json', 'LICENSE', 'NOTICE']) {
      cpSync(join(core, f), join(server, 'node_modules', '@forgestead', 'agent-core', f));
    }
    symlinkSync(join(core, 'node_modules', 'hono'), join(server, 'node_modules', 'hono'), 'junction');
    writeFileSync(join(server, 'package.json'), '{"name":"x","version":"1.2.3"}');
    writeFileSync(join(server, 'static', 'app', 'index.html'), '<div id="root"></div>');
    writeFileSync(join(server, 'static', 'app', '.vite', 'license.json'), '[]');
    writeFileSync(join(server, 'extra.css'), '.x{}');
    writeFileSync(
      join(server, 'src', 'main.ts'),
      [
        "import { embeddedStatic } from '@forgestead/agent-core/http/embedded-static.ts';",
        "import { embeddedFiles } from '@forgestead/agent-core/platform/embedded-files.ts';",
        "import { isCompiled } from '@forgestead/agent-core/platform/running-build.ts';",
        "const page = await Bun.file(embeddedStatic()!.get('app/index.html')!).text();",
        "const css = await Bun.file(embeddedFiles().get('page.css')!).text();",
        'console.log(JSON.stringify([isCompiled(), page, css]));',
      ].join('\n'),
    );
    const exe = join(server, 'dist', process.platform === 'win32' ? 'x.exe' : 'x');
    await buildExecutable({
      serverDir: server,
      name: 'x',
      appName: 'X Agent',
      files: { 'page.css': join(server, 'extra.css') },
      argv: [`--outfile=${exe}`],
    });
    const run = Bun.spawnSync([exe], { env: cleanEnv() });
    expect(JSON.parse(run.stdout.toString())).toEqual([true, '<div id="root"></div>', '.x{}']);
    const notices = readFileSync(join(server, 'dist', 'THIRD_PARTY_NOTICES.md'), 'utf8');
    expect(notices).toContain('X Agent 1.2.3 실행 파일');
    expect(notices).toContain('@forgestead/agent-core');
  },
  120_000,
);
