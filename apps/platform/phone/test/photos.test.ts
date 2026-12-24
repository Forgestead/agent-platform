import { describe, expect, test } from 'bun:test';

import { HubClient } from '../src/lib/hub.ts';
import { photoPaths, shrinkTo, uploadPhoto } from '../src/lib/photos.ts';
import { newDeviceKey } from '../src/lib/signing.ts';

const MB = 1024 * 1024;

async function hubThat(answer: () => Response): Promise<{ hub: HubClient; sent: { url: string; body: unknown }[] }> {
  const sent: { url: string; body: unknown }[] = [];
  const hub = new HubClient({ deviceId: 'd1', key: await newDeviceKey() } as ConstructorParameters<typeof HubClient>[0], {
    now: () => 1_700_000_000_000,
    confirm: async () => false,
    fetch: async (url, init) => {
      sent.push({ url, body: init.body });
      return answer();
    },
  });
  return { hub, sent };
}

describe('사진 줄이기', () => {
  test('화면 캡처처럼 작은 것은 그대로, 큰 사진은 비율을 지켜 줄인다', () => {
    expect(shrinkTo({ type: 'image/png', size: MB }, 1290, 2796)).toBeNull();
    expect(shrinkTo({ type: 'image/jpeg', size: 2 * MB }, 4032, 3024)).toEqual({ width: 2576, height: 1932 });
    // 크기만 크고 변은 짧으면 다시 압축만 한다
    expect(shrinkTo({ type: 'image/png', size: 8 * MB }, 2000, 1000)).toEqual({ width: 2000, height: 1000 });
  });

  test('받지 않는 형식(HEIC)은 작아도 바꾸고, GIF 는 그대로 둔다', () => {
    expect(shrinkTo({ type: 'image/heic', size: MB }, 800, 600)).toEqual({ width: 800, height: 600 });
    expect(shrinkTo({ type: 'image/gif', size: 5 * MB }, 4000, 4000)).toBeNull();
  });
});

describe('사진 올리기', () => {
  test('본문에 파일을 그대로 싣고 이름을 받는다', async () => {
    const { hub, sent } = await hubThat(() => Response.json({ ok: true, name: 'a.png' }));
    expect(await uploadPhoto(hub, 'workspaces', new Blob([new Uint8Array([1, 2, 3])]))).toBe('a.png');
    expect(sent).toEqual([{ url: '/device/p/dev/api/workspaces/attach', body: new Uint8Array([1, 2, 3]) }]);
  });

  test('거절한 이유를 알리고, 주소가 없는 앞 버전이면 업데이트를 안내한다', async () => {
    const no = await hubThat(() => Response.json({ ok: false, result: '이미지가 너무 큽니다(10MB 이내).' }));
    await expect(uploadPhoto(no.hub, 'research', new Blob(['x']))).rejects.toThrow('이미지가 너무 큽니다');
    const old = await hubThat(() => Response.json({ ok: false, result: '이 요청은 PC 화면에서만 할 수 있습니다.' }, { status: 403 }));
    await expect(uploadPhoto(old.hub, 'workspaces', new Blob(['x']))).rejects.toThrow('업데이트하세요');
  });

  test('보낸 사진의 주소. 앞 버전의 응답에는 칸이 없다', () => {
    expect(photoPaths('/api/research/3', '1.png,2.jpg')).toEqual(['/api/research/3/attach/1.png', '/api/research/3/attach/2.jpg']);
    expect([photoPaths('/api/research/3', null), photoPaths('/api/research/3', undefined)]).toEqual([[], []]);
  });
});
