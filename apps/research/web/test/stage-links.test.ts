import { STAGES } from '@api/research.ts';
import { expect, test } from 'bun:test';

import { tabOf } from '../src/lib/router.ts';
import { STAGE_HREFS } from '../src/screens/overview/stage-links.ts';
import { studyView } from '../src/screens/study/study.ts';

test('단계마다 있는 화면을 가리킨다', () => {
  for (const s of STAGES) {
    const href = STAGE_HREFS[s];
    if (href === null) {
      expect(s).toBe('TOPIC');
      continue;
    }
    const url = new URL(href, 'http://x');
    expect(url.search === '' ? tabOf(url.pathname) !== 'overview' : studyView(url.searchParams) !== null).toBe(true);
  }
});
