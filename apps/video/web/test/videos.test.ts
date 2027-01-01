import type { PublishKitView } from '@api/publish-kit.ts';
import { describe, expect, test } from 'bun:test';

import { kindOf, suggestName } from '../src/lib/add-videos.ts';
import { countsOf, countText, imageOf, shownCount, titleOf, videoRow } from '../src/lib/videos.ts';
import { episode as ep, VISUAL, YT } from './episode.ts';

const KIT: PublishKitView = {
  thumbnails: [{ text: '하나', sceneId: 's', beat: 1, why: '이유', file: 'a.jpg', url: '/a.jpg' }],
  titles: [{ title: '고른 제목', why: '이유' }],
  description: '',
  tags: [],
  thumbnail: 0,
  title: 0,
  ownImageUrl: null,
};
const AUTO = { approveScripts: false };
const made = { status: 'RENDERED', visual: VISUAL, videoSec: 145, posterUrl: '/p.png' } as const;
const row = (patch: Parameters<typeof ep>[0], settings = AUTO) => {
  const { badge, action, route } = videoRow(ep(patch), settings);
  return [badge[1], action.label, 'step' in route ? route.step : route.screen];
};

describe('재생목록의 한 줄', () => {
  test('상태마다 배지와 다음에 누를 단추가 하나씩이고, 제목은 그 단계를 연다', () => {
    expect(row({})).toEqual(['대본 전', '대본 만들기', 'script']);
    expect(row({ status: 'WRITING' })).toEqual(['작성 중', '진행 보기', 'script']);
    expect(row({ status: 'WRITTEN', visual: VISUAL }, { approveScripts: true })).toEqual(['대본', '확인하기', 'script']);
    expect(row({ status: 'FAILED', failedStep: 'making', error: '이유', visual: VISUAL })).toEqual(['제작 실패', '확인하기', 'making']);
    expect(row(made)).toEqual(['영상 완성', '공개 준비하기', 'publish']);
    expect(row({ ...made, kit: KIT })).toEqual(['공개 준비', '확인하기', 'publish']);
    expect(row({ ...made, status: 'UPLOADED', youtube: { ...YT, privacy: 'private' } })).toEqual(['업로드', '확인하기', 'upload']);
    expect(row({ ...made, status: 'UPLOADED', youtube: { ...YT, privacy: 'public' } })).toEqual(['공개', '유튜브에서 보기', 'upload']);
  });

  test('업로드가 줄에서 기다리면 그렇게 적는다', () => {
    expect(row({ ...made, kit: KIT, status: 'UPLOADING', uploadWaiting: true })[0]).toBe('업로드 대기 중');
  });

  test('승인한 대본으로 만드는 영상은 대본 대신 제작이고 제작 화면을 연다', () => {
    expect(row({ source: 'SCRIPT' })).toEqual(['제작 전', '이어서 하기', 'finish']);
    expect(row({ source: 'SCRIPT', status: 'WRITTEN', visual: VISUAL }, { approveScripts: true })).toEqual(['제작', '확인하기', 'finish']);
  });

  test('제목과 그림은 고른 것, 만든 것의 차례다', () => {
    expect([titleOf(ep({})), titleOf(ep({ visual: VISUAL })), titleOf(ep({ visual: VISUAL, kit: KIT }))]).toEqual([
      '영상',
      'T',
      '고른 제목',
    ]);
    expect([imageOf(ep({})), imageOf(ep(made)), imageOf(ep({ ...made, kit: KIT }))]).toEqual([null, '/p.png?v=145', '/a.jpg?v=145']);
  });
});

describe('재생목록의 수', () => {
  test('완성, 공개, 확인할 일을 세고 0 은 적지 않는다', () => {
    const list = [ep({}), ep({ ...made, kit: KIT }), ep({ ...made, status: 'UPLOADED', youtube: { ...YT, privacy: 'public' } })];
    const counts = countsOf(list, AUTO);
    expect(counts).toEqual({ total: 3, made: 2, published: 1, waiting: 1 });
    expect(countText(counts)).toBe('영상 3개, 완성 2개, 공개 1개');
    expect(countText({ total: 2, made: 0, published: 0 })).toBe('영상 2개');
  });

  test('시작한 영상은 모두 보이고 뒤의 대본 전 영상만 접는다. 하나만 남으면 접지 않는다', () => {
    const plan = (n: number) => Array.from({ length: n }, () => ep({}));
    expect([shownCount(plan(5)), shownCount(plan(7)), shownCount(plan(12))]).toEqual([5, 7, 6]);
    expect(shownCount([...plan(8), ep(made), ...plan(3)])).toBe(9);
  });
});

test('묶음의 첫 이름은 노트의 제목, 없으면 첫 파일의 이름이고 차례 번호는 뺀다', async () => {
  const pdf = new File(['x'], '02_슬라이드.pdf');
  expect(await suggestName([pdf, new File(['# 3강. 네트워크\n'], 'n.md')])).toBe('네트워크');
  expect(await suggestName([pdf])).toBe('슬라이드');
  expect(await suggestName([])).toBe('');
  expect([kindOf('a.MD'), kindOf('a.pdf')]).toEqual(['briefs', 'materials']);
});
