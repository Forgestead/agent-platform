import type { EpisodeVisual } from './visual.ts';

/**
 * 강의 영상(설계 `docs/specs/2026-12-21-lecture-video.md`). 강의 프로젝트(분류 `LECTURE`)의 정리 노트를 주제별 편으로
 * 나누고, 편마다 화면 설계를 만들어 렌더링한다. 화면도 이 타입을 읽으므로 같은 폴더의 파일만 가져온다.
 */

/**
 * 편의 상태.
 * - `PLANNED`: 주제만 정했다(화면 설계 전).
 * - `WRITING`: 화면 설계 작업이 줄에 있거나 돈다.
 * - `WRITTEN`: 화면 설계가 있다(대본 승인을 켜면 승인을 기다린다).
 * - `RENDERING`: 렌더 작업이 줄에 있거나 돈다.
 * - `RENDERED`: 영상이 나왔다.
 * - `FAILED`: 마지막 작업이 실패했다(`error`).
 */
export const EPISODE_STATUSES = ['PLANNED', 'WRITING', 'WRITTEN', 'RENDERING', 'RENDERED', 'FAILED'] as const;
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];

export const EPISODE_STATUS_LABELS: Readonly<Record<EpisodeStatus, string>> = {
  PLANNED: '주제 정함',
  WRITING: '대본, 화면 쓰는 중',
  WRITTEN: '대본, 화면 완료',
  RENDERING: '영상 만드는 중',
  RENDERED: '영상 완료',
  FAILED: '실패',
};

/** 주제 나누기 결과의 한 편. */
export interface EpisodeTopic {
  readonly title: string;
  /** 이 편에서 시청자가 알게 될 것(1~2문장). */
  readonly goal: string;
  /** 다룰 노트의 절 제목(노트에 있는 글 그대로). */
  readonly covers: readonly string[];
  /** 목표 길이(초). */
  readonly targetSec: number;
}

/** 강의 프로젝트의 자동 진행 설정. 둘 다 끄면 노트에서 영상까지 멈추지 않고 간다. */
export interface LectureSettings {
  /** 주제 나누기 뒤 사람이 승인해야 편 작업을 시작한다. */
  readonly approveTopics: boolean;
  /** 편의 화면 설계 뒤 사람이 승인해야 렌더링한다. */
  readonly approveScripts: boolean;
}

export interface EpisodeView extends EpisodeTopic {
  readonly id: number;
  readonly projectId: number;
  /** 편 번호(1부터). */
  readonly number: number;
  readonly status: EpisodeStatus;
  readonly error: string | null;
  readonly visual: EpisodeVisual | null;
  /** 내레이션 글자 수(공백 제외)와 어림 길이(초). 화면 설계가 없으면 0. */
  readonly narrationChars: number;
  /** 렌더링한 영상의 길이(초). 없으면 null. */
  readonly videoSec: number | null;
  /** 영상 파일 주소(프로젝트 파일 주소). 없으면 null. */
  readonly videoUrl: string | null;
  readonly createdAt: number;
}

/** 편 목록의 한계: 강의 하나를 이보다 많이 나누지 않는다. */
export const EPISODES_MAX = 12;
/** 편 목표 길이의 범위(초). 정한 방향은 10분 안팎. */
export const EPISODE_MIN_SEC = 180;
export const EPISODE_MAX_SEC = 900;
