import { playlistName } from '../api/playlist.ts';
import type { Services } from '../boot/services.ts';

/** 재생목록 이름이 바뀌었으면 유튜브의 이름도 바꾼다. 바꾸지 못했으면 그 이유(다음 업로드 때 다시 바꾼다). */
export async function playlistRenamed(
  s: Pick<Services, 'projects' | 'youtube'>,
  projectId: number,
  before: string,
): Promise<string | null> {
  const now = playlistName(s.projects.get(projectId));
  const shared = s.projects.names().some((p) => p.id !== projectId && playlistName(p) === before);
  return now === before ? null : s.youtube.renamePlaylist(before, now, shared);
}
