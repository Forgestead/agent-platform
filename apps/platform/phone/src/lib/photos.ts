import { errorText, type HubClient, HubRequestError, okOrThrow } from './hub.ts';

/** 메시지에 붙이는 사진: 줄이기, 개발 플랫폼에 올리기, 보낸 사진의 주소. */

/** 한 번에 보낼 수 있는 수. 개발 플랫폼의 상한과 같다(`attach/images.ts` 의 `MAX_FILES`) */
export const PHOTO_MAX = 6;
/** 이보다 크거나 긴 변이 길면 줄여서 보낸다. 밖에서 느린 연결로 올리고, Claude 가 보는 크기에도 상한이 있다 */
const KEEP_BYTES = 3 * 1024 * 1024;
const KEEP_EDGE = 3000;
const SHRINK_EDGE = 2576;
/** 개발 플랫폼이 받는 형식 */
const ACCEPTED = /^image\/(png|jpeg|gif|webp)$/;

/** 줄일 크기. 그대로 보내면 null. 움직이는 GIF 는 줄이면 멈추므로 그대로 둔다. */
export function shrinkTo(
  file: { readonly type: string; readonly size: number },
  width: number,
  height: number,
): { readonly width: number; readonly height: number } | null {
  const edge = Math.max(width, height);
  if (file.type === 'image/gif' || (ACCEPTED.test(file.type) && file.size <= KEEP_BYTES && edge <= KEEP_EDGE)) {
    return null;
  }
  const scale = Math.min(1, SHRINK_EDGE / edge);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** 보낼 사진. 크면 줄이고, 플랫폼이 받지 않는 형식(HEIC)이면 JPEG 로 바꾼다. */
export async function preparePhoto(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('사진을 열 수 없습니다. 다른 사진을 선택하세요.');
  }
  try {
    const to = shrinkTo(file, bitmap.width, bitmap.height);
    if (to === null) {
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = to.width;
    canvas.height = to.height;
    const g = canvas.getContext('2d')!;
    // JPEG 에는 투명이 없다. 칠하지 않으면 투명한 곳이 검게 나온다
    g.fillStyle = '#fff';
    g.fillRect(0, 0, to.width, to.height);
    g.drawImage(bitmap, 0, 0, to.width, to.height);
    const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
    if (out === null) {
      throw new Error('사진을 줄이지 못했습니다. 다른 사진을 선택하세요.');
    }
    return out;
  } finally {
    bitmap.close();
  }
}

/** 개발 플랫폼에서 사진을 받는 곳: 질문과 작업 공간 */
export type PhotoPlace = 'research' | 'workspaces';

/** 사진 한 장을 올리고, 메시지를 보낼 때 함께 보낼 이름을 받는다. */
export async function uploadPhoto(hub: HubClient, place: PhotoPlace, photo: Blob): Promise<string> {
  try {
    const res = okOrThrow(await hub.bytes<{ ok: boolean; name: string; result?: string }>('dev', `/api/${place}/attach`, photo));
    return res.name;
  } catch (e) {
    // 작업 공간의 첨부는 개발 3.17.0 부터다. 앞 버전은 소개서로 `/api/workspaces/**` 를 모바일에서 막아 403 이 온다
    if (place === 'workspaces' && e instanceof HubRequestError && (e.status === 403 || e.status === 404)) {
      throw new Error('사진을 보내려면 PC에서 개발 플랫폼을 업데이트하세요.');
    }
    throw new Error(`사진을 업로드하지 못했습니다. ${errorText(e)}`);
  }
}

/** 보낸 메시지에 붙은 사진들의 API 경로. `names` 는 응답의 쉼표 구분 이름(앞 버전의 응답에는 없다). */
export function photoPaths(base: string, names: string | null | undefined): readonly string[] {
  return (names ?? '')
    .split(',')
    .filter((n) => n !== '')
    .map((n) => `${base}/attach/${n}`);
}
