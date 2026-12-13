/**
 * 크기와 길이의 상한. 아래쪽에 코멘트 글자 수와 목표 길이의 범위가 있다.
 *
 * 올리기 크기 상한: 서버(검사 `upload/check.ts`, HTTP 상한 `http/project-routes.ts`, 상태 API)와 화면(자료 화면의 안내와
 * 올리기 전 검사)이 모두 이 상수를 쓴다. 이 폴더 규칙대로 아무것도 가져오지 않는다.
 */

/**
 * HTTP 요청 본문 상한: Bun 기본값 128MB. core `listen` 에 본문 상한 옵션이 없어, 이보다 큰 본문은 처리기에 오기 전에
 * Bun 이 413 으로 끊는다(실측, `test/upload-limit.test.ts`). core 가 옵션을 내면 설계값(자료 200MB)에 맞춰 올린다.
 */
export const REQUEST_BODY_MAX_BYTES = 128 * 1024 * 1024;
/** 파일 하나를 올린 multipart 요청에서 파일 말고 붙는 몫(경계, 머리, 파일 이름). 실측은 1KB 안팎, 넉넉히 둔다. */
export const MULTIPART_MARGIN_BYTES = 1024 * 1024;
/**
 * 자료 파일 하나의 최대 크기(127MB). 파일 하나를 올린 요청이 본문 상한 안에 드는 값이다 — 128MB 꼭 맞는 파일은
 * multipart 머리 때문에 본문이 상한을 넘어 받을 수 없다(실측). 설계(6.4)는 200MB 다.
 */
export const MATERIAL_MAX_BYTES = REQUEST_BODY_MAX_BYTES - MULTIPART_MARGIN_BYTES;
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
