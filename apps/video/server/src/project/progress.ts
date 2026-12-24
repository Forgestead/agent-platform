import type { StageName } from '../api/stage-data.ts';
import type { LectureProgress, ScreenLocks } from '../api/types.ts';
import type { EpisodeRow, ProjectRow } from '../db/schema.ts';
import { currentVersion, type Snapshot, stageLock } from '../stage/machine.ts';

/** 보드와 프로젝트 화면의 단계 표시에 쓰는 계산(순수 함수). 화면은 여기서 준 이유를 그대로 보인다. */

type Episode = Pick<EpisodeRow, 'status' | 'videoSec' | 'youtubeId' | 'youtubePrivacy'>;

const BUSY: readonly string[] = ['WRITING', 'RENDERING', 'UPLOADING'];

export function lectureProgress(project: Pick<ProjectRow, 'approveTopics' | 'approveScripts'>, list: readonly Episode[]): LectureProgress {
  const failed = list.filter((e) => e.status === 'FAILED');
  return {
    episodes: list.length,
    videos: list.filter((e) => e.videoSec !== null).length,
    uploaded: list.filter((e) => e.youtubeId !== null).length,
    published: list.filter((e) => e.youtubeId !== null && e.youtubePrivacy === 'public').length,
    // 영상이 있는데 실패했으면 업로드 화면에서 다시 할 일이다
    failed: failed.filter((e) => e.videoSec === null).length,
    uploadFailed: failed.filter((e) => e.videoSec !== null).length,
    topicsWaiting: project.approveTopics && list.some((e) => e.status === 'PLANNED') && !list.some((e) => BUSY.includes(e.status)),
    scriptsWaiting: project.approveScripts ? list.filter((e) => e.status === 'WRITTEN').length : 0,
  };
}

/** `asked`: 열린 질문이 있는 단계. 판이 없어도 답할 수 있게 연다. */
export function screenLocks(s: Snapshot, asked: ReadonlySet<StageName>, lecture: LectureProgress): ScreenLocks {
  const stage = (name: StageName) => (asked.has(name) ? null : stageLock(s, name));
  return {
    plan: stage('PLAN'),
    script: stage('SCRIPT'),
    scenes: stage('SCENES'),
    finish: currentVersion(s, 'SCENES')?.status === 'APPROVED' ? null : '장면을 승인하면 열립니다.',
    topics: lecture.episodes > 0 || s.briefs > 0 ? null : '자료 화면의 「설명」에 정리 노트를 업로드하면 열립니다.',
    lecture: lecture.episodes > 0 ? null : '주제를 나누면 열립니다.',
    upload: lecture.videos > 0 || lecture.uploaded > 0 ? null : '영상이 하나 이상 완성되면 열립니다.',
  };
}
