import type { PageRef } from '@api/stage-data.ts';

/** 이미지 자료로 보이는 이름(확장자). 자료 종류는 올리기 검사가 확장자와 파일 머리로 정한다. */
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;

/** 출처 가운데 이미지 자료의 파일 이름(차례대로, 겹치지 않게). 지운 자료는 뺀다. */
export function imageRefs(refs: readonly PageRef[], names: ReadonlyMap<number, string>): string[] {
  const out: string[] = [];
  for (const r of refs) {
    const file = names.get(r.assetId);
    if (file !== undefined && IMAGE_EXT.test(file) && !out.includes(file)) {
      out.push(file);
    }
  }
  return out;
}
