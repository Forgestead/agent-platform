import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';

import { isBlockedAddress } from '@forgestead/agent-core/http/net-guard.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { checkPath } from '../workspace/workspace.ts';

/** 프로젝트 설정의 「참고 문서」 경로: 저장소 안(상대 경로, 폴더나 Markdown 파일), PC 의 폴더(절대 경로), 웹 주소(`https://`). */

export const DOC_PATHS_MAX = 20;
const LENGTH_MAX = 500;

export const isPcPath = (path: string): boolean => isAbsolute(path);
export const isWebAddress = (path: string): boolean => /^https?:\/\//i.test(path);

/** 웹 주소를 저장할 꼴로. 받을 수 없으면 {@link InputError}. 내부망으로 풀리는 이름은 받을 때 다시 막는다. */
export function webDocAddress(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InputError(`웹 주소가 올바르지 않습니다: ${raw}`);
  }
  if (url.protocol !== 'https:') {
    throw new InputError(`https:// 로 시작하는 주소만 쓸 수 있습니다: ${raw}`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new InputError('아이디나 비밀번호가 든 주소는 쓸 수 없습니다.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)localhost$/i.test(host) || (isIP(host) !== 0 && isBlockedAddress(host))) {
    throw new InputError(`이 PC나 내부망 주소는 쓸 수 없습니다: ${raw}`);
  }
  url.hash = '';
  if (url.href.length > LENGTH_MAX) {
    throw new InputError(`웹 주소는 ${LENGTH_MAX}자까지 쓸 수 있습니다.`);
  }
  return url.href;
}

/** 저장소 안 경로를 `docs/api` 꼴로 다듬는다. 저장소를 벗어나거나 `.git` 안이면 null. 저장소 전체는 `.` 이다. */
export function repoDocPath(raw: string): string | null {
  const parts = raw
    .trim()
    .replaceAll('\\', '/')
    .split('/')
    .filter((p) => p !== '' && p !== '.');
  if (/^\s*[/\\]/.test(raw) || /^\s*[a-z]:/i.test(raw) || raw.includes('\0') || raw.length > LENGTH_MAX) {
    return null;
  }
  return parts.some((p) => p === '..' || p.toLowerCase() === '.git') ? null : parts.join('/') || '.';
}

/**
 * PC 폴더를 확인하고 링크를 푼 실제 경로를 돌려준다. 세션에 읽기로 열리므로 드라이브 전체, 홈 전체, 홈의 숨김 폴더
 * (`~/.ssh`, `~/.config` 처럼 비밀이 드는 자리)는 받지 않는다.
 */
export function pcDocFolder(raw: string, home: string = homedir()): string {
  const real = checkPath(raw, home);
  const homeReal = checkPathOrSelf(home);
  const inHome = relative(homeReal, real);
  if (inHome.startsWith('.') && !inHome.startsWith('..')) {
    throw new InputError(`홈의 숨김 폴더는 참고 문서로 쓸 수 없습니다: ${raw}`);
  }
  const homeInside = relative(real, homeReal);
  if (homeInside !== '' && !isAbsolute(homeInside) && homeInside.split(sep)[0] !== '..') {
    throw new InputError(`사용자 홈을 포함하는 폴더는 참고 문서로 쓸 수 없습니다: ${raw}`);
  }
  return real;
}

function checkPathOrSelf(home: string): string {
  try {
    return checkPath(home, null);
  } catch {
    return home;
  }
}

/** 화면 입력(한 줄에 경로 하나)을 저장할 목록으로. 받을 수 없으면 {@link InputError}. */
export function parseDocPaths(text: string, home: string = homedir()): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (raw === '') {
      continue;
    }
    const expanded = /^~[/\\]/.test(raw) ? join(home, raw.slice(2)) : raw;
    const path = isWebAddress(raw) ? webDocAddress(raw) : isPcPath(expanded) ? pcDocFolder(expanded, home) : repoDocPath(expanded);
    if (path === null) {
      throw new InputError(`저장소 안의 경로가 아닙니다: ${raw}`);
    }
    if (!out.includes(path)) {
      out.push(path);
    }
  }
  if (out.length > DOC_PATHS_MAX) {
    throw new InputError(`참고 문서는 ${DOC_PATHS_MAX}개까지 정할 수 있습니다.`);
  }
  return out;
}

/** 저장된 값 읽기: 모양이 틀린 항목은 뺀다. PC 폴더가 지금 있는지는 쓸 때 본다. */
export function storedDocPaths(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const paths = value.flatMap((v) => {
    if (typeof v !== 'string' || v.length > LENGTH_MAX) {
      return [];
    }
    const path = isWebAddress(v) ? storedAddress(v) : isPcPath(v) ? v : repoDocPath(v);
    return path === null ? [] : [path];
  });
  return [...new Set(paths)].slice(0, DOC_PATHS_MAX);
}

function storedAddress(value: string): string | null {
  try {
    return webDocAddress(value);
  } catch {
    return null;
  }
}
