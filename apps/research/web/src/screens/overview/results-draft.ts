import { appUrl } from '@forgestead/contract/base.ts';
import type { Draft } from '@forgestead/ui/send/send.ts';

import { api } from '../../lib/api.ts';

/** 영상 플랫폼에 보낼 연구 결과. 파일 이름이 같은 그림은 폴더 이름으로 구별한다. */
export async function resultsDraft(projectId: number): Promise<Draft> {
  const { title, body, figures } = await api.projects.results(projectId);
  if (body === '') {
    throw new Error('아직 결과가 없습니다. 실험을 마치거나 핵심 발견을 기록한 뒤 보내세요.');
  }
  return {
    title,
    body,
    from: `연구 「${title}」`,
    figures: figures.map((path) => ({ name: figureName(path, figures), url: appUrl(api.fileUrl(projectId, path)) })),
  };
}

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function figureName(path: string, all: readonly string[]): string {
  return all.filter((p) => base(p) === base(path)).length > 1 ? path.replaceAll('/', '-') : base(path);
}
