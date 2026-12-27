import { describe, expect, test } from 'bun:test';

import { openHref } from '../src/lib/open.ts';
import { parseRoute } from '../src/lib/route.ts';

type Get = Parameters<typeof openHref>[3];
const none: Get = () => Promise.reject(new Error('읽지 않아야 한다'));
const sessions = { sessions: [{ id: 5, projectPath: 'acme/shop', issueNumber: 7 }], busyIds: [] };
const dev: Get = <T>() => Promise.resolve(sessions as T);

describe('알림을 누르면 그 일의 폰 화면을 연다', () => {
  test('개발', async () => {
    expect(await openHref('dev', 'turn:issue-5-MERGE_WAIT', '/agent#s=5', none)).toBe('#/dev/session/5');
    expect(await openHref('dev', 'notice:1', '/agent#ref=acme%2Fshop%237', dev)).toBe('#/dev/session/5');
    expect(await openHref('dev', 'notice:2', '/research#r=3', none)).toBe('#/dev/ask/3');
    expect(await openHref('dev', 'turn:workspace-2-9', '/workspace#w=2&t=9', none)).toBe('#/dev/space/2/9');
  });

  test('개발: 폰에 없는 화면이나 찾지 못한 이슈면 확인할 일은 홈, 알림은 알림 목록', async () => {
    expect(await openHref('dev', 'turn:plan-1-REVIEW', '/plan#p=1', none)).toBe('#/dev/plan/1');
    expect(await openHref('dev', 'turn:candidate-4', '/home', none)).toBe('#/dev/candidate/4');
    expect(await openHref('dev', 'turn:x', '/settings#s=system', none)).toBe('#/');
    expect(await openHref('dev', 'notice:3', '/settings#s=system', none)).toBe('#/dev/notices');
    expect(await openHref('dev', 'notice:4', '/agent#ref=acme%2Fshop%238', dev)).toBe('#/dev/notices');
    expect(await openHref('dev', 'notice:5', '/agent#ref=acme%2Fshop%237', none)).toBe('#/dev/notices');
  });

  test('연구', async () => {
    const at = (id: string, link: string) => openHref('research', id, link, none);
    expect(await at('turn:approval-4', '/?project=2&decide=approval-4')).toBe('#/research/2/decide/approval-4');
    expect(await at('turn:ask-2-17-0', '/?project=2&decide=ask-17-0')).toBe('#/research/2/decide/ask-17-0');
    expect(await at('turn:experiment-3-0', '/experiments?project=2&id=3')).toBe('#/research/2/experiment/3');
    expect(await at('notice:task-8-MERGED', '/?project=2&task=8')).toBe('#/research/2/task/8');
    expect(await at('notice:job-12', '/literature?project=2&ref=1')).toBe('#/research/job/12');
    expect(await at('turn:setup-2-CLAIM-1', '/start?project=2')).toBe('#/');
    expect(await at('notice:x', '/')).toBe('#/research');
  });

  test('영상', async () => {
    const at = (id: string, link: string) => openHref('video', id, link, none);
    expect(await at('turn:version-4', '/projects/3/script')).toBe('#/video/3/script');
    expect(await at('turn:publish-4', '/projects/3/upload')).toBe('#/video/3/episode/4');
    expect(await at('notice:job-9', '/projects/3/lecture')).toBe('#/video/job/9');
  });
});

test('알림이 여는 주소를 조각으로 읽는다', () => {
  const link = '/agent#ref=acme%2Fshop%237';
  expect(parseRoute(`#/dev/open/${encodeURIComponent('notice:1')}/${encodeURIComponent(link)}`)).toEqual(['dev', 'open', 'notice:1', link]);
});
