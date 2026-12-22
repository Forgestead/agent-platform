import type { HubClient } from '../../lib/hub.ts';

/** 노트(briefs)나 자료(materials)를 올리고 결과 글을 돌려준다 */
export async function uploadFiles(hub: HubClient, project: number, kind: 'briefs' | 'materials', files: readonly File[]): Promise<string> {
  const form = new FormData();
  for (const f of files) {
    form.append('file', f, f.name);
  }
  const res = await hub.upload<{ readonly added: readonly unknown[]; readonly rejected: readonly { readonly file: string; readonly reason: string }[] }>(
    'video',
    `/api/projects/${project}/${kind}`,
    form,
  );
  return res.rejected.length === 0
    ? `파일 ${res.added.length}개를 올렸습니다.`
    : `${res.added.length}개를 올렸고 ${res.rejected.length}개는 받지 않았습니다: ${res.rejected.map((r) => `${r.file}(${r.reason})`).join(', ')}`;
}
