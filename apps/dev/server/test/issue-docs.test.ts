import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { buildDocIndex, summarize } from '../src/issue/doc-index.ts';
import { parseDocPaths, repoDocPath, storedDocPaths } from '../src/issue/doc-paths.ts';
import { IssueDocs } from '../src/issue/docs.ts';

let tmp: string;
let wt: string;
let home: string;

const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'issue-docs-')));
  wt = join(tmp, 'wt');
  home = join(tmp, 'home');
  mkdirSync(wt);
  mkdirSync(home);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('문서 요약', () => {
  test('제목과 소제목을 뽑고 코드 블록 안의 #은 뺀다', () => {
    const doc = summarize('# DB 규칙\r\n\r\n## 이름 ##\r\n```bash\r\n# 설치\r\n## 아님\r\n```\r\n### 표\r\n## 트랜잭션\r\n');
    expect(doc).toEqual({ title: 'DB 규칙', description: null, headings: ['이름', '트랜잭션'] });
  });

  test('머리글의 title, description을 쓰고 머리글 안의 #은 제목이 아니다', () => {
    const doc = summarize('---\ntitle: "API 안내"\ndescription: >-\n  호출 규칙과\n  오류 코드\n# 메모\n---\n# 본문 제목\n### 인증\n');
    expect(doc.title).toBe('API 안내');
    expect(doc.description?.replace(/\s+/g, ' ')).toBe('호출 규칙과 오류 코드');
    expect(doc.headings).toEqual(['인증']); // 2단계가 없으면 3단계
  });

  test('제목이 없는 문서', () => {
    expect(summarize('그냥 글\n#태그')).toEqual({ title: null, description: null, headings: [] });
  });
});

describe('인덱스', () => {
  test('고른 경로의 Markdown만 이름순으로, 문서마다 한 줄', async () => {
    put(join(wt, 'docs/b.md'), '# 나\n## 하나\n## 둘');
    put(join(wt, 'docs/a/x.MD'), '제목 없음');
    put(join(wt, 'docs/a.txt'), '# 아님');
    put(join(wt, 'docs/node_modules/p/README.md'), '# 아님');
    put(join(wt, 'README.md'), '# 밖');
    put(join(wt, 'CONTRIBUTING.md'), '# 기여');
    const index = await buildDocIndex(wt, ['docs', 'CONTRIBUTING.md', 'docs/b.md', '없음']);
    expect(index.text.split('\n').filter((l) => l.startsWith('- '))).toEqual([
      '- docs/a/x.MD | x.MD',
      '- docs/b.md | 나 | 소제목: 하나 / 둘',
      '- CONTRIBUTING.md | 기여',
    ]);
    expect([index.count, index.missing, index.pcDirs, index.truncated]).toEqual([3, ['없음'], [], false]);
  });

  test('PC 폴더는 절대 경로로 싣고 읽기로 열 폴더에 넣는다', async () => {
    const pc = join(tmp, 'notes');
    put(join(pc, 'api.md'), '# API');
    const index = await buildDocIndex(wt, [pc]);
    expect(index.text).toContain(`- ${join(pc, 'api.md').replaceAll('\\', '/')} | API`);
    expect(index.pcDirs).toEqual([pc]);
  });

  test.skipIf(process.platform === 'win32')('저장소 밖을 가리키는 링크는 읽지 않는다', async () => {
    put(join(tmp, 'secret/s.md'), '# 비밀');
    symlinkSync(join(tmp, 'secret'), join(wt, 'docs'));
    mkdirSync(join(wt, 'ok'));
    symlinkSync(join(tmp, 'secret/s.md'), join(wt, 'ok/s.md'));
    symlinkSync(join(tmp, 'secret'), join(wt, 'ok/dir'));
    const index = await buildDocIndex(wt, ['docs', 'ok']);
    expect([index.count, index.missing]).toEqual([0, ['docs']]);
  });
});

describe('경로 입력', () => {
  test('저장소 안 경로를 다듬고, 벗어나는 경로와 .git은 받지 않는다', () => {
    expect(['docs/', './docs//api', 'docs\\db', '.', '.claude/rules'].map(repoDocPath)).toEqual([
      'docs',
      'docs/api',
      'docs/db',
      '.',
      '.claude/rules',
    ]);
    expect(['../x', 'a/../../b', '.git/x', '/etc', 'C:\\x'].map(repoDocPath)).toEqual([null, null, null, null, null]);
  });

  test('한 줄에 하나, 겹치면 하나만, ~는 홈으로 푼다', () => {
    mkdirSync(join(home, 'docs'));
    expect(parseDocPaths('docs\n\n docs/ \n~/docs\n', home)).toEqual(['docs', join(home, 'docs')]);
    expect(parseDocPaths('', home)).toEqual([]);
  });

  test('PC 폴더: 없는 폴더, 홈 전체, 홈의 상위, 홈의 숨김 폴더는 받지 않는다', () => {
    mkdirSync(join(home, '.ssh/x'), { recursive: true });
    expect(() => parseDocPaths(join(home, 'nope'), home)).toThrow('폴더가 없습니다');
    expect(() => parseDocPaths(home, home)).toThrow('사용자 홈 폴더 전체');
    expect(() => parseDocPaths(tmp, home)).toThrow('사용자 홈을 포함하는 폴더');
    expect(() => parseDocPaths('~/.ssh/x', home)).toThrow('숨김 폴더');
    expect(() => parseDocPaths('../x', home)).toThrow('저장소 안의 경로가 아닙니다');
    expect(() => parseDocPaths(Array.from({ length: 21 }, (_, i) => `d${i}`).join('\n'), home)).toThrow('20개까지');
  });

  test('저장된 값은 모양이 맞는 것만 읽는다', () => {
    expect(storedDocPaths(['docs', 1, '../x', 'docs/'])).toEqual(['docs']);
    expect(storedDocPaths('docs')).toEqual([]);
  });
});

describe('세션의 참고 문서', () => {
  const s = { id: 7, projectPath: 'me/app', issueNumber: 3 };
  const setup = (paths: string[]) => {
    const events: string[] = [];
    const docs = new IssueDocs({
      root: join(tmp, 'work/doc-index'),
      paths: () => paths,
      events: {
        emit: (sessionId, kind, message, detail = null) => {
          events.push(`${kind} ${message}`);
          return { id: 0, sessionId, kind, message, detail, hasDetail: false, createdAt: '' };
        },
      },
    });
    return { docs, events };
  };

  test('작업트리 밖에 인덱스를 두고, 문서가 바뀌면 다시 만들고, 끝나면 지운다', async () => {
    put(join(wt, 'docs/a.md'), '# 가');
    const { docs, events } = setup(['docs', '없음']);
    expect(await docs.prepare(s, wt)).toBe(true);
    const file = join(tmp, 'work/doc-index/me__app/issue-3/INDEX.md');
    expect(readFileSync(file, 'utf8')).toContain('- docs/a.md | 가');
    expect(docs.note(7)).toContain(file.replaceAll('\\', '/'));
    expect(docs.dirs(7)).toEqual([dirname(file)]);
    await docs.prepare(s, wt);
    expect(events).toEqual(['ERROR 참고 문서 경로를 찾지 못했습니다: 없음', 'INFO 참고 문서 인덱스: 문서 1개']); // 같으면 다시 알리지 않는다
    put(join(wt, 'docs/b.md'), '# 나');
    await docs.prepare(s, wt);
    expect(readFileSync(file, 'utf8')).toContain('- docs/b.md | 나');
    expect(events).toHaveLength(3);
    await docs.remove('me/app', 3);
    expect(existsSync(dirname(file))).toBe(false);
  });

  test('정한 경로가 없거나 문서가 없으면 안내도 열 자리도 없다', async () => {
    const none = setup([]);
    expect(await none.docs.prepare(s, wt)).toBe(false);
    expect([none.docs.note(7), none.docs.dirs(7), none.events]).toEqual(['', [], []]);
    const empty = setup(['.']);
    expect(await empty.docs.prepare(s, wt)).toBe(false);
    expect([empty.docs.note(7), empty.events]).toEqual(['', ['INFO 참고 문서가 없어 문서 없이 진행합니다']]);
  });
});
