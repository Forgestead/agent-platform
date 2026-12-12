import { existsSync, readdirSync } from 'node:fs';

import { extensionOf } from './check.ts';

/** 파일 이름 최대 길이(글자). 경로 전체가 OS 한도를 넘지 않게 넉넉히 줄인다. */
export const MAX_NAME_LENGTH = 120;

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * 올린 파일의 이름을 폴더 안에 둘 수 있게 정리한다.
 * - 경로를 떼고(`/`, `\` 앞을 버림) 경로·예약 문자(`<>:"|?*`)와 제어 문자를 지운다.
 * - 앞뒤 공백·점을 떼고(숨김 파일, Windows 의 끝 점) 공백을 하나로 줄인다. 한글은 NFC 로 맞춘다.
 * - 확장자는 소문자. 이름이 비면 `file`, Windows 예약 이름(`con` 등)은 앞에 `_`.
 */
export function cleanFileName(name: string): string {
  const base = name.normalize('NFC').split(/[/\\]/).pop() ?? '';
  // 공백(탭 포함)을 먼저 한 칸으로 바꾼 뒤 남은 제어 문자와 예약 문자를 지우고, 끝의 점·공백을 뗀다
  const cleaned = base
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/[\s.]+$/g, '');
  // 확장자는 앞 점을 떼기 전에 본다 — `.pdf` 만 남은 이름은 이름 없는 PDF 다
  const dot = cleaned.lastIndexOf('.');
  const tail = dot >= 0 ? cleaned.slice(dot).toLowerCase() : '';
  const ext = /^\.[a-z0-9]{1,10}$/.test(tail) ? tail : '';
  let stem = (ext === '' ? cleaned : cleaned.slice(0, dot)).replace(/^[\s.]+|[\s.]+$/g, '');
  if (stem === '') {
    stem = 'file';
  }
  if (RESERVED.test(stem)) {
    stem = `_${stem}`;
  }
  const room = MAX_NAME_LENGTH - ext.length;
  return `${stem.length > room ? stem.slice(0, room).trimEnd() : stem}${ext}`;
}

/**
 * 폴더 안에서 겹치지 않는 이름. 겹치면 `이름 (2).확장자`, `이름 (3).확장자` …
 * 대소문자만 다른 이름도 겹친 것으로 본다(macOS·Windows 의 파일 시스템). `sidecars` 는 함께 생기는 파일의
 * 덧붙는 확장자(예: PPTX 의 `.md`) — 그 이름도 비어 있어야 한다.
 */
export function uniqueFileName(dir: string, name: string, sidecars: readonly string[] = []): string {
  const taken = new Set(existsSync(dir) ? readdirSync(dir).map((f) => f.normalize('NFC').toLowerCase()) : []);
  const free = (candidate: string) =>
    [candidate, ...sidecars.map((s) => `${candidate}${s}`)].every((c) => !taken.has(c.toLowerCase()));
  if (free(name)) {
    return name;
  }
  const ext = extensionOf(name);
  const stem = ext === '' ? name : name.slice(0, -ext.length);
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (free(candidate)) {
      return candidate;
    }
  }
}
