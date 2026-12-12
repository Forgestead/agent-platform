import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import { insideRoot, relativeInside } from '../src/project/paths.ts';
import { extractQuestion, summarize } from '../src/project/research-md.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

test('있는 디렉터리를 실제 경로로 등록하고 이름이 비면 폴더 이름', () => {
  const base = f.tempDir();
  const dir = join(base, 'my-study');
  mkdirSync(dir);
  const row = f.projects.register(dir, '  ');
  expect(row.root).toBe(realPath(dir));
  expect(row.name).toBe('my-study');
  expect(row.stage).toBe('TOPIC');
  expect(f.changes.some((c) => c.kind === 'project' && c.projectId === row.id)).toBe(true);
});

test('없는 경로, 파일, 상대 경로, 빈 경로는 거부한다', () => {
  const base = f.tempDir();
  writeFileSync(join(base, 'a.txt'), 'x');
  expect(() => f.projects.register(join(base, 'nope'))).toThrow('폴더가 없습니다');
  expect(() => f.projects.register(join(base, 'a.txt'))).toThrow('폴더가 아닙니다');
  expect(() => f.projects.register('relative/dir')).toThrow('절대 경로');
  expect(() => f.projects.register('  ')).toThrow('폴더 경로');
});

test('같은 폴더는 링크로 가리켜도 두 번 등록하지 않는다', () => {
  const base = f.tempDir();
  const dir = join(base, 'study');
  mkdirSync(dir);
  f.projects.register(dir, 'A');
  const link = join(base, 'link');
  symlinkSync(dir, link, 'dir');
  expect(() => f.projects.register(link, 'B')).toThrow('이미 등록한 폴더');
  expect(() => f.projects.register(`${dir}/`, 'C')).toThrow('이미 등록한 폴더');
});

test('폴더가 없어지면 목록에 missing 으로 나온다', () => {
  const p = f.project();
  expect(f.projects.list()[0]?.missing).toBe(false);
  rmSync(p.root, { recursive: true });
  const view = f.projects.list()[0];
  expect(view?.missing).toBe(true);
  expect(() => f.projects.requireFolder(p.id)).toThrow('프로젝트 폴더가 없습니다');
});

test('RESEARCH.md 를 쓰면 연구 질문 한 줄을 뽑고 알린다', () => {
  const p = f.project();
  expect(f.projects.readResearchMd(p.id)).toEqual({ exists: false, text: '' });
  f.projects.writeResearchMd(p.id, '# 연구\n\n## 연구 질문\n\n- **작은 모델로도 긴 문맥을 다룰 수 있는가?**\n\n## 방법\n...');
  expect(f.projects.get(p.id).question).toBe('작은 모델로도 긴 문맥을 다룰 수 있는가?');
  expect(readFileSync(join(p.root, 'RESEARCH.md'), 'utf8')).toContain('## 방법');
  expect(f.changes.some((c) => c.kind === 'research-md')).toBe(true);
});

test('RESEARCH.md 가 밖을 가리키는 링크면 화면에서 고쳐도 밖에 쓰지 않는다', () => {
  const p = f.project();
  const outside = join(f.tempDir('ra-outside-'), 'victim.md');
  writeFileSync(outside, '밖의 파일');
  symlinkSync(outside, join(p.root, 'RESEARCH.md'));
  expect(() => f.projects.writeResearchMd(p.id, '# 덮어쓰기')).toThrow('RESEARCH.md 가 링크라');
  expect(readFileSync(outside, 'utf8')).toBe('밖의 파일');
});

test('질문 뽑기: 질문 절이 없거나 비면 null', () => {
  expect(extractQuestion('# 제목\n본문')).toBeNull();
  expect(extractQuestion('## 연구 질문\n\n## 방법\n내용')).toBeNull();
  expect(extractQuestion('## Research Question\n> How?')).toBe('How?');
  expect(summarize('a'.repeat(10), 5)).toContain('RESEARCH.md 를 읽는다');
});

test('허용 도메인은 이름 검사 뒤 소문자로 저장하고, 비면 기본 목록', () => {
  const p = f.project();
  expect(f.projects.list()[0]?.allowedDomains).toContain('pypi.org');
  expect(f.projects.setAllowedDomains(p.id, ['PyPI.org', ' arxiv.org ', 'pypi.org'])).toEqual(['pypi.org', 'arxiv.org']);
  expect(() => f.projects.setAllowedDomains(p.id, ['http://x.com'])).toThrow('도메인 이름이 아닙니다');
});

test('단계는 정해진 7개만', () => {
  const p = f.project();
  f.projects.setStage(p.id, 'EXPERIMENT');
  expect(f.projects.get(p.id).stage).toBe('EXPERIMENT');
  expect(() => f.projects.setStage(p.id, 'NOPE' as 'TOPIC')).toThrow('모르는 단계');
});

test('폴더 안 판정은 실제 경로로: .. 와 밖을 가리키는 링크는 밖', () => {
  const p = f.project();
  const outside = f.tempDir('ra-out-');
  writeFileSync(join(outside, 'secret.txt'), 's');
  symlinkSync(join(outside, 'secret.txt'), join(p.root, 'link.txt'));
  mkdirSync(join(p.root, 'experiments'));
  writeFileSync(join(p.root, 'experiments', 'a.csv'), '1');
  expect(insideRoot(p.root, 'experiments/a.csv')).toBe(join(p.root, 'experiments', 'a.csv'));
  expect(relativeInside(p.root, join(p.root, 'experiments', 'a.csv'))).toBe('experiments/a.csv');
  expect(insideRoot(p.root, 'link.txt')).toBeNull();
  expect(insideRoot(p.root, '../x')).toBeNull();
  expect(insideRoot(p.root, '/etc/hosts')).toBeNull();
  // 아직 없는 파일도 조상의 실제 경로로 본다
  expect(insideRoot(p.root, 'experiments/new/b.png')).toBe(join(p.root, 'experiments', 'new', 'b.png'));
});
