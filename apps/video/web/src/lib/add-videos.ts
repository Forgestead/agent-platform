import { groupNameFrom } from '@api/playlist.ts';

import { oversizeReason, type UploadKind } from '../screens/materials/upload-limits.ts';
import { api } from './api.ts';

/** 자료를 넣어 영상으로 나누는 일(`screens/playlist/AddVideo.tsx`). */

/** 글은 설명(노트), 나머지는 자료다. */
export function kindOf(file: string): UploadKind {
  return /\.(txt|md)$/i.test(file) ? 'briefs' : 'materials';
}

/** 묶음의 첫 이름: 노트가 있으면 그 제목, 없으면 첫 파일의 이름. */
export async function suggestName(files: readonly File[]): Promise<string> {
  const first = files.find((f) => kindOf(f.name) === 'briefs') ?? files[0];
  return first === undefined ? '' : groupNameFrom(first.name, kindOf(first.name) === 'briefs' ? await first.text() : null);
}

export interface SplitInput {
  readonly projectId: number;
  readonly files: readonly File[];
  /** 묶음 없이 올려 둔 자료 가운데 함께 쓸 것. */
  readonly loose: readonly number[];
  /** 이미 있는 묶음이면 그 id, 아니면 새 묶음의 이름. */
  readonly group: { readonly id: number } | { readonly name: string };
}

/** 파일을 묶음에 올리고 나누기를 시작한다. 받지 못한 파일을 돌려준다. 하나도 넣지 못하면 새 묶음을 남기지 않는다. */
export async function splitMaterials(
  input: SplitInput,
  onFile: (at: number, name: string) => void,
): Promise<{ readonly started: boolean; readonly rejected: readonly { readonly file: string; readonly reason: string }[] }> {
  const { projectId, files, loose, group } = input;
  const fresh = 'name' in group;
  const id = fresh ? (await api.createGroup(projectId, group.name, loose)).id : group.id;
  const added: number[] = [];
  const rejected: { file: string; reason: string }[] = [];
  for (const [i, f] of files.entries()) {
    onFile(i + 1, f.name);
    const kind = kindOf(f.name);
    const reason = oversizeReason(kind, f.size);
    if (reason !== null) {
      rejected.push({ file: f.name, reason });
      continue;
    }
    try {
      const r = await (kind === 'briefs' ? api.uploadBriefs(projectId, [f], id) : api.uploadMaterials(projectId, [f], id));
      added.push(...r.added.map((a) => a.id));
      rejected.push(...r.rejected);
    } catch (e) {
      rejected.push({ file: f.name, reason: (e as Error).message });
    }
  }
  if (added.length + loose.length === 0) {
    if (fresh) {
      await api.deleteGroup(id);
    }
    return { started: false, rejected };
  }
  await api.splitGroup(id, fresh ? {} : { assetIds: [...added, ...loose], existing: loose });
  return { started: true, rejected };
}
