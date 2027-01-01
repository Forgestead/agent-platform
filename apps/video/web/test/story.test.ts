import { expect, test } from 'bun:test';

import type { StoryView } from '../../server/src/api/story.ts';
import { storyBadge } from '../src/lib/story.ts';

const finding = { part: 'a', quote: '말', kind: 'SLOW', reason: '길다', suggestion: '줄인다' } as const;
const story = (audience: StoryView['audience']): StoryView => ({ titles: [], question: '왜?', twist: '반대', answer: '답', audience });

test('시청자 점검의 배지는 남은 지적만 센다', () => {
  expect(storyBadge(story(null)).label).toBe('점검 전');
  expect(storyBadge(story({ summary: '좋다', findings: [], fixed: [finding] })).label).toBe('지루한 곳 없음');
  expect(storyBadge(story({ summary: '길다', findings: [finding], fixed: [] })).label).toBe('지루한 곳 1개 남음');
});
