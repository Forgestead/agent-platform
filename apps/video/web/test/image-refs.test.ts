import { describe, expect, test } from 'bun:test';

import { imageRefs } from '../src/lib/image-refs.ts';

describe('장면 프레임의 이미지 자료', () => {
  const names = new Map([
    [1, 'deck.pdf'],
    [2, '표지.PNG'],
    [3, 'photo.jpeg'],
    [4, 'slides.pptx'],
    [5, 'x.webp'],
  ]);

  test('이미지 확장자만 차례대로, 같은 자료는 한 번만', () => {
    const refs = [
      { assetId: 1, page: 2 },
      { assetId: 3, page: null },
      { assetId: 2, page: null },
      { assetId: 3, page: null },
      { assetId: 4, page: 1 },
      { assetId: 5, page: null },
    ];
    expect(imageRefs(refs, names)).toEqual(['photo.jpeg', '표지.PNG', 'x.webp']);
  });

  test('지운 자료와 이미지가 아닌 자료는 뺀다', () => {
    expect(
      imageRefs(
        [
          { assetId: 9, page: null },
          { assetId: 1, page: 1 },
        ],
        names,
      ),
    ).toEqual([]);
  });
});
