import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { PaperView } from '../src/api/paper.ts';
import { sh } from '../src/harness/git.ts';
import { roles, setup, until } from './support/harness.ts';

let done: (() => Promise<void> | void) | null = null;
afterEach(async () => {
  await done?.();
  done = null;
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await sh(['git', ...args], cwd);
  if (r.code !== 0) {
    throw new Error(r.err || r.out);
  }
  return r.out;
}

test('연구 폴더가 main 보다 뒤여도 원고 점검은 main 의 파일을 읽고, 논문과 원시 결과도 읽는다. Manager 에게는 옛 판을 알린다', async () => {
  const s = await setup({
    files: {
      '.gitignore': 'results/raw/\n',
      'governance/paths.json': JSON.stringify({ results: ['results/'], paper: ['paper/'] }),
      'paper/main.md': '# 제목\n옛 문장이다.\n',
    },
  });
  done = async () => {
    await s.r.idle();
    await s.r.close?.();
  };
  const ref = s.r.s.references.addPdf(s.id, 'kim.pdf', tinyPdf(['kim']));
  mkdirSync(join(s.dir, 'results/raw'), { recursive: true });
  writeFileSync(join(s.dir, 'results/raw/a.csv'), '1\n');
  // 다른 곳에서 main 을 고치고, 연구 폴더는 받기만 하고 옮기지 않는다
  const other = join(s.dir, '..', 'other-clone');
  await git(s.dir, 'clone', '-q', (await git(s.dir, 'remote', 'get-url', 'origin')).trim(), other);
  writeFileSync(join(other, 'paper/main.md'), '# 제목\n새 문장이다.\n');
  await git(other, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qam', 'edit');
  await git(other, 'push', '-q', 'origin', 'HEAD:main');
  await git(s.dir, 'fetch', '-q', 'origin');

  const seen = { cwd: '', paper: '', pdf: false, raw: '' };
  let manager = '';
  s.r.respond(
    roles({
      tracer: [
        async (request, tools) => {
          seen.cwd = request.cwd;
          seen.paper = readFileSync(join(request.cwd, 'paper/main.md'), 'utf8');
          seen.pdf = existsSync(join(request.cwd, ref.file ?? ''));
          seen.raw = readFileSync(join(request.cwd, 'results/raw/a.csv'), 'utf8');
          await tools.call('mcp__harness__check_sentences', {
            sentences: [{ n: 1, kind: 'plain', ok: true, evidence: [], sources: [], note: '', request: '' }],
          });
        },
      ],
      omissions: [
        async (request, tools) => {
          expect(request.cwd).toBe(seen.cwd);
          await tools.call('mcp__harness__file_omissions', { omissions: [] });
        },
      ],
      manager: [
        (request) => {
          manager = request.appendSystemPrompt ?? '';
        },
      ],
    }),
  );
  const url = `/api/projects/${s.id}/paper`;
  await s.r.json('POST', `${url}/trace`, {}, 202);
  const v = await until(
    () => s.r.json<PaperView>('GET', url),
    (x) => x.trace?.state !== 'RUNNING',
    'trace',
  );
  expect(v.trace?.state).toBe('DONE');
  expect(seen).toMatchObject({ paper: '# 제목\n새 문장이다.\n', pdf: true, raw: '1\n' });
  expect(seen.cwd).not.toBe(s.dir);
  expect(existsSync(seen.cwd)).toBe(false);
  // 연구 폴더는 건드리지 않는다
  expect(readFileSync(join(s.dir, 'paper/main.md'), 'utf8')).toContain('옛 문장');
  expect(existsSync(join(s.dir, ref.file ?? ''))).toBe(true);
  expect(await git(s.dir, 'worktree', 'list')).not.toContain('check');

  await s.r.json('POST', `/api/projects/${s.id}/harness/messages`, { text: '원고는 어때' }, 201);
  await s.r.idle();
  expect(manager).toContain('옛 판');
  expect(manager).toContain('- paper/main.md');
});
