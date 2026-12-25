/**
 * 크기와 길이의 상한. 아래쪽에 코멘트 글자 수와 목표 길이의 범위가 있다.
 *
 * 올리기 크기 상한: 서버(검사 `upload/check.ts`, HTTP 상한 `http/project-routes.ts`, 상태 API)와 화면(자료 화면의 안내와
 * 올리기 전 검사)이 모두 이 상수를 쓴다. 이 폴더 규칙대로 아무것도 가져오지 않는다.
 */

/** 자료 파일 하나의 최대 크기(200MB, 설계 6.4). */
export const MATERIAL_MAX_BYTES = 200 * 1024 * 1024;
/** 파일 하나를 올린 multipart 요청에서 파일 말고 붙는 몫(경계, 머리, 파일 이름). 실측은 1KB 안팎, 넉넉히 둔다. */
export const MULTIPART_MARGIN_BYTES = 1024 * 1024;
/**
 * HTTP 요청 본문 상한(201MB): 자료 최대 크기의 파일 하나를 올린 요청이 드는 값. `main.ts` 가 core `listen` 의
 * `maxRequestBodySize` 로 넘긴다(core 0.2.0). 이보다 큰 본문은 처리기에 오기 전에 Bun 이 413 으로 끊는다
 * (`test/upload-limit.test.ts`). 옵션을 넘기지 않으면 Bun 기본값 128MB 다.
 */
export const REQUEST_BODY_MAX_BYTES = MATERIAL_MAX_BYTES + MULTIPART_MARGIN_BYTES;
/** 사람이 만든 완성 영상 하나의 최대 크기(10GB). 조각으로 나눠 받아 위의 요청 본문 상한에 걸리지 않는다. */
export const OWN_VIDEO_MAX_BYTES = 10 * 1024 * 1024 * 1024;
/** 완성 영상을 나눠 보내는 조각 하나(16MB). */
export const OWN_VIDEO_CHUNK_BYTES = 16 * 1024 * 1024;
export const OWN_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm'] as const;
/** 설명 파일 하나의 최대 크기(1MB). */
export const BRIEF_MAX_BYTES = 1024 * 1024;

/** 프로젝트 이름의 최대 글자 수(코드 포인트). 서버 검사와 화면 입력 칸(새 프로젝트 창, 이름 바꾸기)이 함께 쓴다. */
export const PROJECT_NAME_MAX_CHARS = 80;

/** 자료와 설명에 붙이는 코멘트의 최대 글자 수. 서버 검사와 화면 입력 칸이 함께 쓴다. */
export const COMMENT_MAX_CHARS = 300;

/** 공백으로 보는 보이지 않는 글자: C0/C1 제어 문자(U+0085 포함), 폭 없는 글자(U+200B~200D, U+2060, U+FEFF). */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‍⁠﻿]/g;

/**
 * 코멘트를 한 줄로 다듬는다(프롬프트의 한 줄): 풀어쓴 한글(NFD)은 NFC 로 모으고, 보이지 않는 글자는 공백으로 바꾼 뒤
 * 줄바꿈과 이어진 공백을 한 칸으로 모으고 앞뒤 공백을 뗀다. 보이는 글자가 없으면 빈 글(코멘트 없음)이다.
 */
export function cleanComment(text: string): string {
  return text.normalize('NFC').replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
}

/** 다듬은 코멘트의 글자 수(코드 포인트). 화면의 글자 수 표시와 서버 검사가 같은 수를 본다. */
export function commentLength(text: string): number {
  return [...cleanComment(text)].length;
}

/**
 * 목표 길이의 범위(초): 1분부터 60분까지. 상한은 대본을 `save_script` 한 번에 저장하는 동안의 값이다
 * (한국어 초당 7자로 60분이면 내레이션 약 25,200자). 더 긴 영상은 대본을 나눠 저장하는 길이 생긴 뒤에 올린다.
 */
export const TARGET_MIN_SEC = 60;
export const TARGET_MAX_SEC = 60 * 60;
/** 화면이 바로 고르게 보이는 목표 길이(분). 그 밖은 직접 입력한다. */
export const TARGET_PRESET_MINUTES = [3, 5, 10, 15, 20, 30] as const;
/** 기획의 길이가 목표에서 벗어나도 되는 폭(%). `save_plan` 검사와 기획 화면의 어긋남 알림이 함께 쓴다. */
export const TARGET_TOLERANCE_PERCENT = 10;

/** 목표 길이에 맞는 기획 길이의 범위(초, 끝 값 포함). 나누어떨어지지 않으면 안쪽으로 맞춘다. */
export function targetRange(targetSec: number): { readonly min: number; readonly max: number } {
  return {
    min: Math.ceil((targetSec * (100 - TARGET_TOLERANCE_PERCENT)) / 100),
    max: Math.floor((targetSec * (100 + TARGET_TOLERANCE_PERCENT)) / 100),
  };
}

/** 기획 길이가 목표의 허용 폭 안인가. */
export function withinTarget(durationSec: number, targetSec: number): boolean {
  const { min, max } = targetRange(targetSec);
  return durationSec >= min && durationSec <= max;
}

/**
 * 말하기 속도(초당 글자, 공백 제외)의 범위와 단위. 프로젝트마다 정하고(비우면 기본 `CHARS_PER_SECOND` = 7), 대본의 읽는
 * 시간, 넘침, 프롬프터의 빠르기가 이 값을 쓴다. 서버 검사와 화면 설정 창이 함께 쓴다.
 */
export const SPEECH_RATE_MIN = 4;
export const SPEECH_RATE_MAX = 12;
export const SPEECH_RATE_STEP = 0.5;
/** 설정 창이 바로 고르게 보이는 말하기 속도(초당 글자). 그 밖은 직접 입력한다. 7 은 기본값과 같다. */
export const SPEECH_RATE_PRESETS = [
  { label: '느리게', rate: 6 },
  { label: '보통', rate: 7 },
  { label: '빠르게', rate: 8.5 },
] as const;

/** 말하기 속도가 범위 안이고 단위(0.5)로 떨어지면 그 값, 아니면 한국어 이유. */
export function checkSpeechRate(
  rate: number,
): { readonly ok: true; readonly rate: number } | { readonly ok: false; readonly reason: string } {
  if (!Number.isFinite(rate) || rate < SPEECH_RATE_MIN || rate > SPEECH_RATE_MAX) {
    return { ok: false, reason: `말하기 속도는 초당 ${SPEECH_RATE_MIN}~${SPEECH_RATE_MAX}자입니다.` };
  }
  if (Math.abs(rate / SPEECH_RATE_STEP - Math.round(rate / SPEECH_RATE_STEP)) > 1e-9) {
    return { ok: false, reason: `말하기 속도는 ${SPEECH_RATE_STEP}자 단위로 넣으세요(예: 6.5).` };
  }
  return { ok: true, rate };
}

/**
 * 대본 구성 하나의 상한: `save_script` 도구의 입력 검사, 사람의 직접 고치기(`stage/script-edit.ts`), 화면 편집 칸이
 * 함께 쓴다.
 */
export const SCRIPT_EDIT_LIMITS = { secondsMax: 3600, narrationMax: 6000, onScreenTextMax: 600 } as const;

/** 프로젝트에 붙이는 태그의 수와 글자 수. 서버 검사와 설정 창이 함께 쓴다. */
export const TAGS_MAX = 5;
export const TAG_MAX_CHARS = 20;

/** 태그를 다듬는다: 한 줄로 모으고 앞의 `#` 를 떼며, 빈 것과 (대소문자만 다른 것까지) 겹치는 것을 뺀다. 한도를 넘으면 이유. */
export function cleanTags(
  raw: readonly string[],
): { readonly ok: true; readonly tags: readonly string[] } | { readonly ok: false; readonly reason: string } {
  const tags = new Map<string, string>();
  for (const text of raw) {
    const tag = cleanComment(cleanComment(text).replace(/^#+/, ''));
    if ([...tag].length > TAG_MAX_CHARS) {
      return { ok: false, reason: `태그는 하나에 ${TAG_MAX_CHARS}자까지입니다.` };
    }
    if (tag !== '' && !tags.has(tag.toLowerCase())) {
      tags.set(tag.toLowerCase(), tag);
    }
  }
  return tags.size > TAGS_MAX
    ? { ok: false, reason: `태그는 프로젝트마다 ${TAGS_MAX}개까지 붙일 수 있습니다.` }
    : { ok: true, tags: [...tags.values()] };
}
