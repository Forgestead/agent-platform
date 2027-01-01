import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import { episode } from '../src/db/schema.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

describe('프로젝트의 단계 진행과 잠금', () => {
  test('빈 프로젝트는 자료만 열려 있고, 잠긴 화면마다 먼저 할 일을 알린다', () => {
    h = harness();
    const p = h.projects.create('빈 것');
    const { locks, lecture } = h.projects.list()[0]!;
    expect(Object.values(locks).every((reason) => reason !== null && reason.endsWith('열립니다.'))).toBe(true);
    expect(lecture).toMatchObject({ episodes: 0, videos: 0, uploaded: 0 });

    h.assets.writeBrief(p.id, 'notes.md', '# 노트');
    const after = h.projects.list()[0]!.locks;
    expect(after.plan).toBeNull();
  });

  test('영상의 수와 기다리는 승인, 실패한 자리', () => {
    h = harness();
    const p = h.projects.create('강의', { category: 'LECTURE' });
    const row = { projectId: p.id, goal: 'g', covers: [], targetSec: 180 };
    h.database.db
      .insert(episode)
      .values([
        { ...row, number: 1, title: '하나', status: 'WRITTEN' },
        { ...row, number: 2, title: '둘', status: 'UPLOADED', videoSec: 60, youtubeId: 'x', youtubePrivacy: 'public' },
        { ...row, number: 3, title: '셋', status: 'FAILED' },
        { ...row, number: 4, title: '넷', status: 'FAILED', videoSec: 60 },
      ])
      .run();
    h.projects.setLectureSettings(p.id, { approveScripts: true });
    const { lecture } = h.projects.list()[0]!;
    expect(lecture).toEqual({
      episodes: 4,
      videos: 2,
      uploaded: 1,
      published: 1,
      waiting: 1,
      failed: 2,
      next: { kind: 'wait', text: '대본 확인', route: { screen: 'video', projectId: p.id, episodeId: 1, step: 'script' } },
    });
    const failedAt = () => h.episodes.list(p.id).map((e) => h.episodes.view(e).failedStep);
    expect(failedAt()).toEqual([null, null, 'script', 'upload']);
    // 영상을 다시 만들다 실패했으면 앞 영상이 남아 있어도 「영상 만들기」의 실패다
    const job = h.jobs.insert({ kind: 'RENDER', scope: String(p.id), title: '4편 영상 생성' });
    h.database.db.update(episode).set({ jobId: job.id }).where(eq(episode.number, 4)).run();
    expect(failedAt()[3]).toBe('making');
  });
});
