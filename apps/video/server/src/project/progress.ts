import type { CheckStatus } from '../api/check.ts';
import { entryStep, planning } from '../api/flow.ts';
import { type ReviewStatus, reviewWaits } from '../api/review.ts';
import type { ProjectRoute, VideoStep } from '../api/screens.ts';
import type { StageName } from '../api/stage-data.ts';
import type { PlaylistNext, PlaylistProgress, ProjectSummary, ScreenLocks } from '../api/types.ts';
import { focusOf, videoEntry, type VideoState } from '../api/video-steps.ts';
import type { EpisodeRow, ProjectRow } from '../db/schema.ts';
import { currentVersion, type Snapshot, stageLock } from '../stage/machine.ts';

/** 목록과 프로젝트 화면의 진행에 쓰는 계산(순수 함수). 화면은 여기서 준 이유를 그대로 보인다. */

export type StateRow = Pick<
  EpisodeRow,
  'id' | 'title' | 'status' | 'source' | 'ownFile' | 'videoSec' | 'youtubeId' | 'youtubePrivacy' | 'publishAt' | 'kit' | 'short'
> & { readonly hasScript: boolean };

/** 영상 하나의 지금 상태. `jobKind` 는 마지막 작업의 종류(기록이 없으면 null). */
export function videoState(
  project: Pick<ProjectRow, 'approveScripts'>,
  row: StateRow,
  jobKind: string | null,
  check: CheckStatus | null,
  review: ReviewStatus | null,
): VideoState {
  return {
    id: row.id,
    title: row.kit?.titles[row.kit.title]?.title ?? row.title,
    source: row.source,
    status: row.status,
    failedStep: row.status === 'FAILED' ? failedStep(row, jobKind) : null,
    waits: waitsOf(project, row, check, review),
    hasScript: row.hasScript,
    ownVideo: row.ownFile !== null,
    videoSec: row.videoSec,
    kit: row.kit !== null,
    shortMaking: row.short?.state === 'MAKING',
    privacy: row.youtubeId === null ? null : (row.youtubePrivacy ?? 'private'),
    scheduled: row.youtubeId !== null && row.publishAt !== null,
  };
}

/** 영상을 다시 만들다 실패해도 앞 영상은 남으므로 작업의 종류로 가른다. 기록이 없으면 남은 것으로 본다. */
export function failedStep(row: Pick<StateRow, 'hasScript' | 'videoSec'>, jobKind: string | null): VideoStep {
  if (jobKind === 'UPLOAD') {
    return 'upload';
  }
  if (jobKind === 'EPISODE') {
    return 'script';
  }
  if (jobKind === 'RENDER' || jobKind === 'REVIEW') {
    return 'making';
  }
  return jobKind === null && row.videoSec !== null ? 'upload' : row.hasScript ? 'making' : 'script';
}

function waitsOf(
  project: Pick<ProjectRow, 'approveScripts'>,
  row: Pick<StateRow, 'status' | 'ownFile'>,
  check: CheckStatus | null,
  review: ReviewStatus | null,
): VideoState['waits'] {
  if (row.status === 'WRITTEN') {
    // 대본의 지적이 먼저다. 영상 검증은 대본의 검증이 끝난 뒤에 한다
    return needsLook(check) ? 'check' : reviewWaits(review) ? 'review' : project.approveScripts ? 'script' : null;
  }
  return row.status === 'RENDERED' && row.ownFile === null && reviewWaits(review) ? 'review' : null;
}

/** `groupsWaiting`: 나눈 영상을 사람이 골라야 하는 묶음의 수. */
export function playlistProgress(list: readonly VideoState[], groupsWaiting: number): Omit<PlaylistProgress, 'next'> {
  return {
    episodes: list.length,
    videos: list.filter((v) => v.videoSec !== null || v.privacy !== null).length,
    uploaded: list.filter((v) => v.privacy !== null).length,
    published: list.filter((v) => v.privacy === 'public').length,
    waiting: groupsWaiting + list.filter((v) => videoEntry(v).state === 'wait').length,
    failed: list.filter((v) => v.status === 'FAILED').length,
  };
}

/** 영상의 단계 화면. 승인한 대본으로 만드는 영상의 대본과 제작은 「제작」 화면이 맡는다. */
export function videoRoute(projectId: number, v: Pick<VideoState, 'id' | 'source'>, step: VideoStep): ProjectRoute {
  return v.source === 'SCRIPT' && (step === 'topic' || step === 'script' || step === 'making')
    ? { screen: 'finish', projectId }
    : { screen: 'video', projectId, episodeId: v.id, step };
}

const ASKS: Readonly<Record<VideoStep, string>> = {
  topic: '주제 확인',
  script: '대본 확인',
  making: '영상 검증 결과 확인',
  publish: '영상 공개 준비',
  upload: '영상 공개 확인',
};
const STARTS: Readonly<Record<VideoStep, string>> = {
  topic: '대본 만들기',
  script: '대본 만들기',
  making: '영상 만들기',
  publish: '공개 준비',
  upload: '업로드',
};

/** 프로젝트에서 지금 할 일 하나. */
export function nextOf(p: Omit<ProjectSummary, 'lecture'>, list: readonly VideoState[], groupsWaiting: number): PlaylistNext | null {
  if (groupsWaiting > 0) {
    return { kind: 'wait', text: '만들 영상 선택', route: { screen: 'playlist', projectId: p.id } };
  }
  const focus = focusOf(list.filter((v) => v.source !== 'SCRIPT' || !p.closed));
  const planned = planning(p as ProjectSummary) && p.script === null && !p.closed ? entryStep(p as ProjectSummary) : null;
  // 기획이나 대본이 사람을 기다리면 영상의 나머지 일보다 먼저다
  if (planned !== null && (focus === null || planned.state === 'wait')) {
    const kind = planned.state === 'wait' ? 'wait' : planned.state === 'run' ? 'run' : planned.state === 'err' ? 'err' : 'start';
    return { kind, text: kind === 'start' ? `${planned.label} 시작` : `${planned.label}: ${planned.note}`, route: planned.route };
  }
  if (focus === null) {
    return null;
  }
  const at = videoEntry(focus);
  const route = videoRoute(p.id, focus, at.step);
  switch (at.state) {
    case 'wait':
      return { kind: 'wait', text: ASKS[at.step], route };
    case 'run':
      return { kind: 'run', text: `${at.label}: ${at.note}`, route };
    case 'err':
      return { kind: 'err', text: `${at.label} 실패`, route };
    default:
      return { kind: 'start', text: STARTS[at.step], route };
  }
}

/** 사람이 봐야 하는 검증: 지적이 있거나 검증을 끝내지 못했다. */
export function needsLook(check: CheckStatus | null): boolean {
  return check === 'FOUND' || check === 'FAILED';
}

/** `asked`: 열린 질문이 있는 단계. 판이 없어도 답할 수 있게 연다. `made`: 기획부터 만드는 영상이 있다. */
export function screenLocks(s: Snapshot, asked: ReadonlySet<StageName>, made: boolean): ScreenLocks {
  const stage = (name: StageName) => (asked.has(name) ? null : stageLock(s, name));
  return {
    plan: stage('PLAN'),
    script: stage('SCRIPT'),
    scenes: stage('SCENES'),
    finish:
      made || (['SCRIPT', 'SCENES'] as const).some((x) => currentVersion(s, x)?.status === 'APPROVED')
        ? null
        : '대본을 승인하면 열립니다.',
  };
}
