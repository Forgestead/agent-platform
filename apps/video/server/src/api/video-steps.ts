import type { EpisodeSource, EpisodeStatus, Privacy } from './lecture.ts';
import { type ProjectRoute, VIDEO_STEP_LABELS, VIDEO_STEPS, type VideoStep } from './screens.ts';

/**
 * 영상 하나의 단계와 지금 할 일(순수 함수, 서버 `test/video-steps.test.ts`). 재생목록의 줄, 영상 화면의 단계, 통합 틀에 내는 상태가
 * 함께 쓴다. 상태는 늘 글로도 적는다(색만으로 알리지 않는다).
 */

/** 완료, 사람이 볼 차례, 실행 중, 문제, 지금 할 일, 아직 못 엶, 열렸지만 할 일 없음. */
export type StepState = 'done' | 'wait' | 'run' | 'err' | 'cur' | 'locked' | 'idle';

/** 단계를 정하는 데 쓰는 것만. 화면의 `EpisodeView` 와 서버의 행에서 만든다. */
export interface VideoState {
  readonly id: number;
  readonly title: string;
  readonly source: EpisodeSource;
  readonly status: EpisodeStatus;
  /** 마지막 작업이 실패한 단계. 실패하지 않았으면 null. */
  readonly failedStep: VideoStep | null;
  /** 사람이 볼 것: 대본 승인, 내용 검증의 지적, 영상 검증의 지적. */
  readonly waits: 'script' | 'check' | 'review' | null;
  readonly hasScript: boolean;
  readonly ownVideo: boolean;
  readonly videoSec: number | null;
  readonly kit: boolean;
  readonly shortMaking: boolean;
  /** 유튜브의 공개 범위. 올리지 않았으면 null. */
  readonly privacy: Privacy | null;
  readonly scheduled: boolean;
}

export interface VideoStepView {
  readonly step: VideoStep;
  readonly label: string;
  readonly state: StepState;
  readonly note: string;
  /** 열 수 없으면 먼저 할 일. */
  readonly lock: string | null;
}

type Note = readonly [StepState, string];

export function videoSteps(v: VideoState): readonly VideoStepView[] {
  let current = false;
  return VIDEO_STEPS.map((step) => {
    const lock = lockOf(v, step);
    const [state, note] = lock === null ? noteOf(v, step) : (['locked', '잠김'] as const);
    // 할 일이 남은 첫 단계가 「지금」이다
    const first = !current && state !== 'done';
    current ||= first;
    return { step, label: VIDEO_STEP_LABELS[step], state: first && state === 'idle' ? 'cur' : state, note, lock };
  });
}

/** 영상을 열면 가는 단계: 할 일이 남은 첫 단계, 모두 끝났으면 업로드. */
export function videoEntry(v: VideoState): VideoStepView {
  const list = videoSteps(v);
  return list.find((s) => s.state !== 'done' && s.lock === null) ?? list.findLast((s) => s.lock === null)!;
}

/** 공개했거나 공개를 예약했다. */
export function videoDone(v: VideoState): boolean {
  return videoEntry(v).state === 'done';
}

/** 영상의 단계 화면. 승인한 대본으로 만드는 영상의 대본과 제작은 「제작」 화면이 맡는다. */
export function videoRoute(projectId: number, v: Pick<VideoState, 'id' | 'source'>, step: VideoStep): ProjectRoute {
  return v.source === 'SCRIPT' && (step === 'topic' || step === 'script' || step === 'making')
    ? { screen: 'finish', projectId }
    : { screen: 'video', projectId, episodeId: v.id, step };
}

function lockOf(v: VideoState, step: VideoStep): string | null {
  const made = v.videoSec !== null || v.privacy !== null;
  switch (step) {
    case 'topic':
    case 'script':
      return null;
    case 'making':
      return made || v.hasScript ? null : '대본을 만들면 열립니다.';
    case 'publish':
      return made ? null : '영상이 완성되면 열립니다.';
    case 'upload':
      return v.privacy !== null || v.status === 'UPLOADING' || v.failedStep === 'upload' ? null : '「공개 준비」에서 업로드하면 열립니다.';
  }
}

function noteOf(v: VideoState, step: VideoStep): Note {
  const made = v.videoSec !== null;
  if (v.failedStep === step) {
    return ['err', '실패'];
  }
  switch (step) {
    case 'topic':
      return ['done', '확정'];
    case 'script':
      if (v.status === 'WRITING') {
        return ['run', '작성 중'];
      }
      if (v.status === 'CHECKING') {
        return ['run', '내용 검증 중'];
      }
      if (v.waits === 'script' || v.waits === 'check') {
        return ['wait', v.waits === 'script' ? '승인 대기' : '검증 확인'];
      }
      return v.ownVideo && !v.hasScript ? ['done', '완성 파일'] : v.hasScript || made ? ['done', '완료'] : ['idle', '대본 전'];
    case 'making':
      if (v.status === 'REVIEWING' || v.status === 'RENDERING') {
        return ['run', v.status === 'REVIEWING' ? '영상 검증 중' : '만드는 중'];
      }
      if (v.waits === 'review') {
        return ['wait', '검증 확인'];
      }
      return made ? ['done', `${lengthText(v.videoSec!)} 완성`] : v.privacy !== null ? ['idle', '다시 만들기 전'] : ['idle', '제작 전'];
    case 'publish':
      if (v.status === 'PREPARING' || v.shortMaking) {
        return ['run', v.status === 'PREPARING' ? '후보 만드는 중' : '쇼츠 만드는 중'];
      }
      if (v.privacy !== null || v.status === 'UPLOADING' || v.failedStep === 'upload') {
        return ['done', '완료'];
      }
      return v.kit ? ['wait', '확인할 일'] : ['idle', '시작 전'];
    case 'upload':
      if (v.status === 'UPLOADING') {
        return ['run', '업로드 중'];
      }
      return v.privacy === 'public'
        ? ['done', '공개']
        : v.scheduled
          ? ['done', '공개 예약']
          : v.privacy === 'unlisted'
            ? ['done', '일부 공개']
            : ['wait', '공개 전'];
  }
}

function lengthText(sec: number): string {
  const s = Math.round(sec);
  return s < 60 ? `${s}초` : s % 60 === 0 ? `${s / 60}분` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}

/** 재생목록의 여러 영상 가운데 먼저 볼 것: 사람이 볼 차례, 문제, 도는 것, 만들던 것, 만들기 전인 것. 모두 끝났으면 null. */
export function focusOf<T extends VideoState>(list: readonly T[]): T | null {
  const rank = (v: T) => {
    const { state } = videoEntry(v);
    return state === 'wait' ? 0 : state === 'err' ? 1 : state === 'run' ? 2 : state === 'done' ? 5 : v.status === 'PLANNED' ? 4 : 3;
  };
  const best = list.map((v, i) => ({ v, i, r: rank(v) })).toSorted((a, b) => a.r - b.r || a.i - b.i)[0];
  return best === undefined || best.r === 5 ? null : best.v;
}
