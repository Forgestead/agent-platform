import { expect, test } from 'bun:test';

import type { GitOps } from '../src/harness/git.ts';
import { figuresOf, submittedFiles } from '../src/paper/desk.ts';
import { answerProblem } from '../src/paper/paper-rules.ts';

test('원고가 가리키는 그림: 다른 폴더도 찾고, 웹 주소와 저장소 밖과 숨긴 폴더는 뺀다', () => {
  const text = [
    '![비용](../../code/results/cost.png "비용") ![그림](<fig/two words.svg>) ![한글](fig/%EB%B9%84%EC%9A%A9.png)',
    '<img src="fig/a.png" width="10">',
    '![웹](https://example.com/x.png) ![밖](../../../x.png) ![숨김](../../.git/x.png) ![글](notes.md)',
    '<!-- ![지움](fig/old.png) -->',
    '## 참고문헌',
    '## 작업 메모',
    '![메모](fig/memo.png)',
  ].join('\n');
  expect(figuresOf({ path: 'docs/paper/draft.md', text })).toEqual([
    'code/results/cost.png',
    'docs/paper/fig/two words.svg',
    'docs/paper/fig/비용.png',
    'docs/paper/fig/a.png',
  ]);
  const tex = '\\includegraphics[width=1cm]{fig/a}\n% \\includegraphics{fig/old.png}\n\\includegraphics{b.pdf}';
  expect(figuresOf({ path: 'paper/main.tex', text: tex })).toEqual([
    'paper/fig/a.pdf',
    'paper/fig/a.png',
    'paper/fig/a.jpg',
    'paper/fig/a.eps',
    'paper/b.pdf',
  ]);
});

test('제출 파일: 원고 자리의 파일과 커밋된 그림만', async () => {
  const all = ['docs/paper/draft.md', 'docs/paper/README.md', 'code/results/cost.png', 'code/results/raw.csv'];
  const git = {
    listFiles: async (_r: string, _s: string, places: readonly string[]) =>
      all.filter((p) => places.some((x) => p === x || p.startsWith(x))),
    show: async () => '![비용](../../code/results/cost.png)\n![없음](../../code/results/none.png)',
  } as unknown as GitOps;
  expect(await submittedFiles(git, '/r', 'sha', ['docs/paper/draft.md'])).toEqual(['docs/paper/draft.md', 'code/results/cost.png']);
  expect(await submittedFiles(git, '/r', 'sha', [])).toEqual([]);
});

test('문제의 까닭과 제안은 한국어로만 받는다', () => {
  const s = { path: 'a.md', line: 1, section: '', text: '문장이다.', digest: 'd' };
  const facts = { evidence: [], references: new Map() };
  const a = { n: 1, kind: 'result' as const, ok: false, evidence: [], sources: [] };
  expect(answerProblem(s, { ...a, note: 'Not in evidence', request: 'Remove it' }, facts)).toContain('한국어');
  expect(answerProblem(s, { ...a, note: 'E9 와 다르다', request: 'E9 를 고친다' }, facts)).toBeNull();
});
