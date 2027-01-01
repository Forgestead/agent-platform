import type { ProjectScreen } from './screens.ts';
import type { JobStatusName } from './types.ts';

/**
 * 프로젝트 채팅: 사람이 도는 작업과 결과물(기획, 대본, 장면, 재생목록의 영상)을 묻고, 일부만 고치라고 시킨다.
 * 차례 하나가 작업 하나(`CHAT`)다. 앞쪽 칸(`jobId`~`sessionId`)은 research 의 `ChatTurn` 과 같은 이름을 쓴다(폰 웹앱이 함께 읽는다).
 */

/** 채팅이 고친 것 하나. */
export interface ChatChange {
  /** 고친 것의 이름(`대본 3판`, `영상 「RAID-5」`). */
  readonly label: string;
  /** 고친 항목(`구성 「도입」`, `장면 3`). */
  readonly items: readonly string[];
  /** 결과를 보는 화면. */
  readonly screen: ProjectScreen | 'video';
  /** `video` 면 그 영상. */
  readonly episodeId?: number;
}

export interface ChatTurn {
  readonly jobId: number;
  readonly message: string;
  readonly status: JobStatusName;
  /** Claude 의 답. 아직 없거나 실패했으면 null. */
  readonly answer: string | null;
  readonly error: string | null;
  readonly createdAt: number;
  readonly finishedAt: number | null;
  /** 이 답을 낸 세션(바뀌면 새 대화다). */
  readonly sessionId: string | null;
  /** 이 차례에 고친 것. */
  readonly changes: readonly ChatChange[];
  /** 도는 작업이 끝나면 이어서 하려고 기다리는 중이면 그 작업. */
  readonly waitingFor: { readonly jobId: number; readonly title: string } | null;
  /** 기다리던 작업이 끝나 저절로 이어진 차례면 처음 차례의 작업 id. */
  readonly resumeOf: number | null;
}

/** 채팅 글 하나의 상한(글자). */
export const CHAT_MESSAGE_MAX_CHARS = 4000;
/** 화면에 싣는 차례 수(새것부터 셈). */
export const CHAT_TURNS_MAX = 50;
