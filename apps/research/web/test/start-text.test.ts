import type { SetupView } from '@api/setup.ts';
import { expect, test } from 'bun:test';

import { hrefOf, tabOf, TABS } from '../src/lib/router.ts';
import { bandText, repoName, stepState } from '../src/screens/start/start-text.ts';

const view = (v: Partial<SetupView>): SetupView => ({
  step: 'BRIEF',
  brief: null,
  proposal: null,
  claim: null,
  draft: null,
  review: null,
  files: [],
  jobId: null,
  error: null,
  publish: null,
  ...v,
});

test('단계 표시: 지난 것, 지금, 남은 것', () => {
  expect((['BRIEF', 'CLAIM', 'DOCS'] as const).map((s) => stepState(s, 'CLAIM'))).toEqual(['done', 'now', 'next']);
  expect(stepState('DOCS', 'DONE')).toBe('done');
});

test('안내 띠: 진행 중이면 다음 할 일, 올리기까지 마쳤거나 시작하지 않았으면 없음', () => {
  expect(bandText(null)).toBeNull();
  expect(bandText(view({ step: 'CLAIM', jobId: 3 }))?.body).toContain('찾고 있습니다');
  expect(bandText(view({ step: 'CLAIM' }))).toMatchObject({ title: '새 연구 시작하기 2/3', action: '이어서 하기' });
  expect(bandText(view({ step: 'DOCS', error: 'x' }))?.action).toBe('확인');
  expect(bandText(view({ step: 'DONE', publish: { remote: null, pushed: false, uncommitted: 0 } }))?.action).toBe('업로드');
  expect(bandText(view({ step: 'DONE', publish: { remote: 'a/b', pushed: true, uncommitted: 0 } }))).toBeNull();
});

test('저장소 이름은 폴더 이름에서 쓸 수 있는 글자만', () => {
  expect(repoName('/Users/me/my study')).toBe('my-study');
  expect(repoName('/Users/me/연구-cache')).toBe('cache');
  expect(repoName('/Users/me/연구')).toBe('');
});

test('시작 화면은 상단 탭에 없지만 주소가 있다', () => {
  expect(tabOf('/start')).toBe('start');
  expect(hrefOf('start')).toBe('/start');
  expect(TABS.some((t) => t.id === 'start')).toBe(false);
});
