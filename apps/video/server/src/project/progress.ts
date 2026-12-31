import type { CheckStatus } from '../api/check.ts';
import { EPISODE_BUSY } from '../api/lecture.ts';
import { type ReviewStatus, reviewWaits } from '../api/review.ts';
import type { StageName } from '../api/stage-data.ts';
import type { LectureProgress, ScreenLocks } from '../api/types.ts';
import type { EpisodeRow, ProjectRow } from '../db/schema.ts';
import { currentVersion, type Snapshot, stageLock } from '../stage/machine.ts';

/** 보드와 프로젝트 화면의 단계 표시에 쓰는 계산(순수 함수). 화면은 여기서 준 이유를 그대로 보인다. */

type Episode = Pick<
  EpisodeRow,
  'status' | 'source' | 'videoSec' | 'youtubeId' | 'youtubePrivacy' | 'publishAt' | 'kit' | 'short' | 'error'
> & {
  /** 마지막 작업의 종류. 작업 기록이 없으면 null. */
  readonly jobKind: string | null;
  /** 지금 내용의 검증 상태. 검증하지 않았으면 null. */
  readonly check: CheckStatus | null;
  readonly review: ReviewStatus | null;
};

export function lectureProgress(project: Pick<ProjectRow, 'approveTopics' | 'approveScripts'>, list: readonly Episode[]): LectureProgress {
  const failed = list.filter((e) => e.status === 'FAILED');
  // 영상을 다시 만들다 실패해도 앞 영상은 남으므로 작업의 종류로 가른다. 기록이 없으면 영상이 있는지로 본다
  const uploadFailed = failed.filter((e) => (e.jobKind === null ? e.videoSec !== null : e.jobKind === 'UPLOAD')).length;
  return {
    episodes: list.length,
    split: list.filter((e) => e.source === 'NOTES').length,
    videos: list.filter((e) => e.videoSec !== null).length,
    uploaded: list.filter((e) => e.youtubeId !== null).length,
    published: list.filter((e) => e.youtubeId !== null && e.youtubePrivacy === 'public').length,
    scheduled: list.filter((e) => e.youtubeId !== null && e.publishAt !== null).length,
    failed: failed.length - uploadFailed,
    uploadFailed,
    topicsWaiting:
      project.approveTopics &&
      list.some((e) => e.source === 'NOTES' && e.status === 'PLANNED') &&
      !list.some((e) => EPISODE_BUSY.has(e.status)),
    scriptsWaiting: project.approveScripts ? list.filter((e) => e.status === 'WRITTEN').length : 0,
    checksWaiting: list.filter((e) =>
      e.status === 'WRITTEN'
        ? !project.approveScripts && (needsLook(e.check) || reviewWaits(e.review))
        : e.status === 'RENDERED' && reviewWaits(e.review),
    ).length,
    kitsWaiting: list.filter((e) => e.status === 'RENDERED' && e.youtubeId === null && e.kit !== null && e.short?.state !== 'MAKING')
      .length,
    kitsFailed: list.filter((e) => e.status === 'RENDERED' && e.youtubeId === null && e.kit === null && e.error !== null).length,
  };
}

/** 사람이 봐야 하는 검증: 지적이 있거나 검증을 끝내지 못했다. */
export function needsLook(check: CheckStatus | null): boolean {
  return check === 'FOUND' || check === 'FAILED';
}

/** `asked`: 열린 질문이 있는 단계. 판이 없어도 답할 수 있게 연다. */
export function screenLocks(s: Snapshot, asked: ReadonlySet<StageName>, lecture: LectureProgress): ScreenLocks {
  const stage = (name: StageName) => (asked.has(name) ? null : stageLock(s, name));
  return {
    plan: stage('PLAN'),
    script: stage('SCRIPT'),
    scenes: stage('SCENES'),
    finish:
      lecture.episodes > lecture.split || (['SCRIPT', 'SCENES'] as const).some((x) => currentVersion(s, x)?.status === 'APPROVED')
        ? null
        : '대본을 승인하면 열립니다.',
    topics: lecture.episodes > 0 || s.briefs > 0 ? null : '자료 화면의 「설명」에 정리 노트를 업로드하면 열립니다.',
    lecture: lecture.episodes > 0 ? null : '주제를 나누면 열립니다.',
    publish: lecture.videos > 0 ? null : '영상이 하나 이상 완성되면 열립니다.',
    upload: lecture.videos > 0 || lecture.uploaded > 0 ? null : '영상이 하나 이상 완성되면 열립니다.',
  };
}
