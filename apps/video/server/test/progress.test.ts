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
    expect(after.topics).toBeNull();
    expect(after.lecture).toContain('주제를 나누면');
  });

  test('강의 편의 수와 기다리는 승인, 실패한 자리', () => {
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
    const { lecture, locks } = h.projects.list()[0]!;
    expect(lecture).toEqual({
      episodes: 4,
      split: 4,
      videos: 2,
      uploaded: 1,
      published: 1,
      scheduled: 0,
      failed: 1,
      uploadFailed: 1,
      topicsWaiting: false,
      scriptsWaiting: 1,
      checksWaiting: 0,
      kitsWaiting: 0,
      kitsFailed: 0,
    });
    // 영상을 다시 만들다 실패했으면 앞 영상이 남아 있어도 「영상 만들기」의 실패다
    const job = h.jobs.insert({ kind: 'RENDER', scope: String(p.id), title: '4편 영상 생성' });
    h.database.db.update(episode).set({ jobId: job.id }).where(eq(episode.number, 4)).run();
    expect(h.projects.list()[0]!.lecture).toMatchObject({ failed: 2, uploadFailed: 0 });
    // 노트를 삭제했어도 만들어 둔 편은 볼 수 있다
    expect([locks.topics, locks.lecture, locks.upload]).toEqual([null, null, null]);
  });
});
