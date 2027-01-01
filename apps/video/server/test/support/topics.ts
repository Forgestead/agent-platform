import type { EpisodeTopic } from '../../src/api/lecture.ts';
import type { Services } from '../../src/boot/services.ts';
import type { EpisodeRow } from '../../src/db/schema.ts';

/** 자료를 나눈 것처럼 묶음 하나와 그 영상을 만든다. */
export function splitInto(
  s: Pick<Services, 'groups' | 'episodes'>,
  projectId: number,
  topics: readonly EpisodeTopic[],
  name = '묶음',
): EpisodeRow[] {
  return s.episodes.saveTopics(s.groups.create(projectId, name).id, topics);
}
