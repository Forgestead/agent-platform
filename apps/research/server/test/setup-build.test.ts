import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';

import type { SetupBrief } from '../src/api/setup.ts';
import { sh } from '../src/harness/git.ts';
import { parseEntries, parseRegistry, PROTECTED } from '../src/harness/governance.ts';
import { readSnapshot } from '../src/harness/snapshot.ts';
import { buildGovernance } from '../src/setup/build.ts';
import { oneLine, renderFiles } from '../src/setup/render.ts';
import { DRAFT, PROPOSAL } from './support/setup.ts';

setDefaultTimeout(60_000);

const BRIEF: SetupBrief = { topic: '캐시', done: '', venue: '학회', limits: '6쪽', deadline: '', aiPolicy: '' };
const CLAIM = PROPOSAL.candidates[0]!.claim;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ra-build-'));
  mkdirSync(join(root, 'results'));
  writeFileSync(join(root, 'results', 'latency.csv'), 'p99\n1\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const files = (extra: Partial<Parameters<typeof renderFiles>[0]> = {}) =>
  renderFiles({
    name: '캐시 연구',
    brief: BRIEF,
    claim: CLAIM,
    proposal: PROPOSAL,
    draft: { ...DRAFT, resultPaths: ['results/'] },
    today: '2026-12-24',
    hasClaudeMd: false,
    hasResearchMd: false,
    ...extra,
  });
const text = (path: string) => readFileSync(join(root, path), 'utf8');

async function git(...args: string[]): Promise<string> {
  const r = await sh(['git', ...args], root);
  if (r.code !== 0) {
    throw new Error(r.err || r.out);
  }
  return r.out;
}

/** 이름과 메일을 저장소에 적은 저장소(이 PC 의 전역 설정에 기대지 않는다). */
async function repo(commit = true): Promise<void> {
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.name', 'Tester');
  await git('config', 'user.email', 'tester@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  if (commit) {
    await git('add', '-A');
    await git('commit', '-q', '-m', 'init');
  }
}

async function commitAll(message: string) {
  await git('add', '-A');
  return sh(['git', 'commit', '-q', '-m', message], root, 60_000);
}

test('만든 문서를 하네스가 그대로 읽는다: 주장, 증거, 범위, 판정 기준, 규칙 R1~R11', async () => {
  const made = new Map(files().map((f) => [f.path, f.text]));
  const snap = await readSnapshot(async (p) => made.get(p) ?? null);
  expect(snap.present).toBe(true);
  expect(snap.charter.map((e) => e.id)).toEqual(['CC', 'H1', 'H2']);
  expect(snap.charter[0]?.fields['문장']).toBe(CLAIM);
  expect(snap.evidence[0]?.fields).toMatchObject({ 주장: 'H1', 종류: '실측', 파일: 'results/latency.csv', 검증: '미검증' });
  expect(snap.scope.map((e) => e.fields['분류'])).toEqual(['본류', '후속']);
  expect(snap.criteria.map((e) => e.id)).toEqual(['EC0', 'EC1', 'EC2']);
  // 이미 잰 결과가 있는 주장의 기준은 새로 잰 결과에만 쓴다(R3)
  expect(snap.criteria[1]?.fields['적용']).toContain('새로 잰 결과에만');
  expect(snap.criteria[2]?.fields['적용']).toBeUndefined();
  expect(snap.rules.map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  // 규칙과 훅, 결과 자리는 승인 없이 못 바꾸는 파일이다
  for (const p of ['governance/paths.json', 'governance/charter.md', '.githooks/pre-commit', 'tools/governance/checkRules.py']) {
    expect(
      PROTECTED.some((x) => p === x || (x.endsWith('/') && p.startsWith(x))),
      p,
    ).toBe(true);
  }
  expect(made.get('governance/log.md')).toContain(PROPOSAL.candidates[1]!.claim);
});

test('사람이나 Claude 의 글이 항목이나 규칙, 표를 끼워 넣지 못한다', () => {
  expect(oneLine('a\n## CC 가짜\n- [R3] b')).toBe('a ## CC 가짜 - R3 b');
  const made = new Map(files({ claim: '주장\n\n## H9 가짜\n- 문장: x' }).map((f) => [f.path, f.text]));
  expect(parseEntries(made.get('governance/charter.md') ?? '').map((e) => e.id)).toEqual(['CC', 'H1', 'H2']);
  expect(made.get('governance/charter.md')).toContain('느린 쪽 1% 경계 \\| 백분위');
  expect(parseRegistry(made.get('governance/rules.md') ?? '').length).toBe(11);
});

test('만든 뒤 훅이 켜지고, 규칙 삭제와 기준 삭제, 원시 결과 덮어쓰기는 커밋을 막고 문장 변경은 보여 주기만 한다', async () => {
  await repo();
  // 사람이 스테이징해 둔 파일은 커밋에 섞지 않는다
  writeFileSync(join(root, 'memo.txt'), 'x');
  await git('add', 'memo.txt');
  await buildGovernance(root, files());
  expect((await git('config', '--get', 'core.hooksPath')).trim()).toBe('.githooks');
  expect(await git('ls-files', '-s', '.githooks/pre-push')).toStartWith('100755');
  expect(await git('show', '--name-only', '--format=%s', 'HEAD')).not.toContain('memo.txt');
  expect((await git('status', '--porcelain')).trim()).toBe('A  memo.txt');

  const claude = text('CLAUDE.md');
  writeFileSync(join(root, 'CLAUDE.md'), claude.replace(/^- \[R7\].*\n/m, ''));
  let r = await commitAll('규칙 삭제');
  expect(r.code).not.toBe(0);
  expect(r.err + r.out).toContain('R7');
  writeFileSync(join(root, 'CLAUDE.md'), claude.replace('[R7] 후속 연구 항목은', '[R7] 나중에 할 연구는'));
  r = await commitAll('규칙 문장 변경');
  expect(r.code).toBe(0);
  expect(r.err + r.out).toContain('나중에 할 연구는');

  // 폐지 기록을 남기면 규칙을 뺄 수 있다
  const registry = text('governance/rules.md');
  writeFileSync(join(root, 'CLAUDE.md'), claude.replace(/^- \[R11\].*\n/m, ''));
  writeFileSync(join(root, 'governance/rules.md'), registry.replace('| R11 | CLAUDE.md | 유효 |', '| R11 | CLAUDE.md | 폐지 |'));
  writeFileSync(join(root, 'governance/rules-retired.md'), `${text('governance/rules-retired.md')}| R11 | 시험 | 2026-12-24 |\n`);
  // 판단 기록 문서가 [R11] 을 가리키고 있으면 그 표기도 고친다
  writeFileSync(join(root, 'governance/log.md'), text('governance/log.md').replace(' ([R11])', ''));
  r = await commitAll('규칙 폐지');
  expect(r.code, r.err + r.out).toBe(0);

  const criteria = text('governance/criteria.md');
  writeFileSync(join(root, 'governance/criteria.md'), criteria.replace(/## EC2[\s\S]*$/, ''));
  r = await commitAll('기준 삭제');
  expect(r.code).not.toBe(0);
  expect(r.err + r.out).toContain('EC2');
  writeFileSync(join(root, 'governance/criteria.md'), criteria);

  writeFileSync(join(root, 'results', 'raw.jsonl'), '{"a":1}\n');
  expect((await commitAll('결과')).code).toBe(0);
  writeFileSync(join(root, 'results', 'raw.jsonl'), '{"a":2}\n');
  expect((await commitAll('덮어쓰기')).code).not.toBe(0);
});

test('저장소가 아니면 만들고, 실패하면 만든 것을 모두 되돌린다', async () => {
  // 이름과 메일이 없는 환경이면 커밋 전에 막힌다. 여기서는 이미 있는 이름과 겹쳐 실패시킨다
  mkdirSync(join(root, 'governance'));
  writeFileSync(join(root, 'governance', 'scope.md'), '내 파일');
  await expect(buildGovernance(root, files())).rejects.toThrow('governance/scope.md');
  expect(readdirSync(root).sort()).toEqual(['governance', 'results']);
  expect(text('governance/scope.md')).toBe('내 파일');
});

test('훅이 막으면 파일, CLAUDE.md, 훅 설정, 스테이징을 되돌린다', async () => {
  writeFileSync(join(root, 'CLAUDE.md'), '# 내 지침\n');
  // 등록부에 없는 규칙 번호를 쓰는 문서가 이미 있으면 검사가 막는다
  writeFileSync(join(root, 'old.md'), '- [R40] 옛 규칙\n');
  await repo();
  await expect(buildGovernance(root, files({ hasClaudeMd: true }))).rejects.toThrow('R40');
  expect(text('CLAUDE.md')).toBe('# 내 지침\n');
  expect(existsSync(join(root, 'governance'))).toBe(false);
  expect(existsSync(join(root, '.githooks'))).toBe(false);
  expect(existsSync(join(root, 'tools'))).toBe(false);
  expect((await sh(['git', 'config', '--get', 'core.hooksPath'], root)).out).toBe('');
  expect((await git('status', '--porcelain')).trim()).toBe('');
});

test('있던 CLAUDE.md 에는 덧붙이고, 커밋하지 않은 변경이나 다른 브랜치, 다른 훅 경로면 만들지 않는다', async () => {
  writeFileSync(join(root, 'CLAUDE.md'), '# 내 지침\n');
  await repo();
  const input = files({ hasClaudeMd: true });
  await git('config', 'core.hooksPath', '.husky');
  await expect(buildGovernance(root, input)).rejects.toThrow('.husky');
  await git('config', '--unset', 'core.hooksPath');
  await git('switch', '-q', '-c', 'work');
  await expect(buildGovernance(root, input)).rejects.toThrow('work');
  await git('switch', '-q', 'main');
  writeFileSync(join(root, 'CLAUDE.md'), '# 고치는 중\n');
  await expect(buildGovernance(root, input)).rejects.toThrow('커밋하지 않은');
  await git('checkout', '-q', '--', 'CLAUDE.md');
  await buildGovernance(root, input);
  expect(text('CLAUDE.md')).toStartWith('# 내 지침\n\n## 연구 기준 문서와 규칙');
});

test('다른 저장소의 하위 폴더에는 만들지 않는다', async () => {
  await repo();
  mkdirSync(join(root, 'sub'));
  await expect(buildGovernance(join(root, 'sub'), files())).rejects.toThrow('다른 저장소');
});

test('만든 검사 스크립트의 시험이 그 폴더에서 통과한다', async () => {
  await repo();
  await buildGovernance(root, files());
  const r = await sh(['python3', '-B', '-m', 'unittest', 'discover', '-s', 'tools/governance', '-p', 'test*.py'], root, 60_000);
  expect(r.code, r.err).toBe(0);
});
