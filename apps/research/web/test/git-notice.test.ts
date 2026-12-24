import { expect, test } from 'bun:test';

import { untrackCommand } from '../src/screens/literature/git-notice.ts';

test('있는 종류만 명령에 넣고 파일 이름은 적지 않는다', () => {
  expect(untrackCommand(['references/a"; rm -rf x.PDF'])).toBe('git rm -r --cached -- ":(icase)references/*.pdf"');
  expect(untrackCommand(['references/a.pdf', 'references/notes/a.md', 'references/references.bib'])).toBe(
    'git rm -r --cached -- ":(icase)references/*.pdf" references/notes references/references.bib',
  );
  expect(untrackCommand(['references/research-agent.bib'])).toBe('git rm -r --cached -- references/research-agent.bib');
});
