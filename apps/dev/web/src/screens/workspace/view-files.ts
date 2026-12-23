import type { FileResult, WorkspaceTurnView } from '@api/workspace.ts';

import { isMarkdown } from './md-doc.ts';

/** 파일 패널과 바뀐 파일의 순수 함수: 바뀐 파일 목록, 보기 고르기, 경로, 파일 찾기. */

export type ChangeKind = 'A' | 'M' | 'D';

export interface ChangedFile {
  readonly kind: ChangeKind;
  readonly path: string;
}

/** `workspace_turn.changed`(줄마다 `A|M|D 경로`)를 읽는다. 모양이 다른 줄(생략 안내 등)은 뺀다. */
export function changedFiles(changed: string | null | undefined): { readonly files: readonly ChangedFile[]; readonly more: boolean } {
  if (!changed) {
    return { files: [], more: false };
  }
  const rows = changed.split('\n');
  const files: ChangedFile[] = [];
  for (const l of rows) {
    const k = l[0];
    if (l[1] === ' ' && (k === 'A' || k === 'M' || k === 'D') && l.length > 2) {
      files.push({ kind: k, path: l.slice(2) });
    }
  }
  return { files, more: rows.length > files.length };
}

/** 되돌리기 확인 창의 대상(`파일 3개를`, 서버가 목록을 잘랐으면 `200개가 넘는 파일을`) */
export function revertWhat(changed: string | null | undefined): string {
  const { files, more } = changedFiles(changed);
  return more ? `${files.length}개가 넘는 파일을` : `파일 ${files.length}개를`;
}

/** 대화에서 가장 최근에 파일을 바꾼 차례의 변경(경로 → A/M/D) — 트리의 점·파일 찾기의 표시. 되돌린 차례는 건너뛴다. */
export function changedMap(turns: readonly Pick<WorkspaceTurnView, 'changed' | 'revertedAt'>[]): ReadonlyMap<string, ChangeKind> {
  const m = new Map<string, ChangeKind>();
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t === undefined || !t.changed || t.revertedAt) {
      continue;
    }
    for (const f of changedFiles(t.changed).files) {
      m.set(f.path, f.kind);
    }
    break;
  }
  return m;
}

/** 바뀐 파일이 든 폴더(지운 것은 빼고) */
export function changedDirs(m: ReadonlyMap<string, ChangeKind>): ReadonlySet<string> {
  const dirs = new Set<string>();
  m.forEach((k, p) => {
    if (k !== 'D') {
      const ps = p.split('/');
      for (let i = 1; i < ps.length; i++) {
        dirs.add(ps.slice(0, i).join('/'));
      }
    }
  });
  return dirs;
}

export type ViewMode = 'source' | 'preview' | 'diff' | 'turn';

/** 파일 보기의 탭(이 요청의 변경 · 미리보기 · 원문 · 변경분). 글이 아니면 「이 요청의 변경」만. */
export function fileModes(path: string, data: FileResult | null, turn: number | null): readonly (readonly [ViewMode, string])[] {
  const text = data !== null && data.text !== undefined;
  const modes: (readonly [ViewMode, string])[] = turn !== null ? [['turn', '이 요청의 변경']] : [];
  if (text) {
    if (isMarkdown(path)) {
      modes.push(['preview', '미리보기']);
    }
    modes.push(['source', '원문'], ['diff', '변경분']);
  }
  return modes;
}

/** 파일을 열 때의 보기: 차례의 변경이면 그것, 마크다운이면 마지막으로 고른 것(기본 미리보기), 아니면 원문. */
export function initialMode(path: string, mode: ViewMode | null, turn: number | null, mdPref: string | null): ViewMode {
  if (turn !== null) {
    return 'turn';
  }
  if (mode !== null) {
    return mode;
  }
  return isMarkdown(path) ? (mdPref === 'source' ? 'source' : 'preview') : 'source';
}

/** 파일 경로를 폴더 부분과 이름으로(`a/b/c.md` → [`a/b/`, `c.md`]) */
export function splitPath(p: string): readonly [string, string] {
  const i = p.lastIndexOf('/') + 1;
  return [p.slice(0, i), p.slice(i)];
}

/** 파일이 있는 폴더(루트면 '') */
export const dirOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')));

/** 파일까지 가는 폴더들(`a/b/c.md` → `a`, `a/b`) */
export function ancestors(p: string): readonly string[] {
  const ps = p.split('/');
  const out: string[] = [];
  for (let i = 1; i < ps.length; i++) {
    out.push(ps.slice(0, i).join('/'));
  }
  return out;
}

export type DiffRowKind = 'h' | 'a' | 'd' | 'm' | '';

/** 통합 diff → 그릴 줄(파일 머리 — diff --git·index·---·+++ — 는 뺀다, 첫 `@@` 부터). */
export function diffRows(diff: string): readonly { readonly k: DiffRowKind; readonly text: string }[] {
  const out: { k: DiffRowKind; text: string }[] = [];
  let on = false;
  for (const l of diff.replace(/\r/g, '').replace(/\n+$/, '').split('\n')) {
    if (l.startsWith('@@')) {
      on = true;
      out.push({ k: 'h', text: l });
      continue;
    }
    if (!on) {
      continue;
    }
    const c = l[0];
    out.push({ k: c === '+' ? 'a' : c === '-' ? 'd' : c === '\\' ? 'm' : '', text: l });
  }
  return out;
}

/** 최근에 연 파일(맨 앞이 가장 최근, 12개까지). 저장해 둔 값의 모양을 믿지 않는다. */
export function pushRecent(raw: unknown, path: string, max = 12): readonly string[] {
  const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x !== path) : [];
  return [path, ...list].slice(0, max);
}

export function recentList(raw: unknown): readonly string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * 이름 맞추기 점수(클수록 앞). 파일 이름에 그대로 있으면 가장 앞(이름 첫머리면 더), 경로에 있으면 다음,
 * 글자가 순서대로만 있어도 맞는 것으로 본다(사이가 벌어질수록 뒤). 안 맞으면 -1. `q` 는 소문자·공백 없음.
 */
export function qoScore(path: string, q: string): number {
  const p = path.toLowerCase();
  const name = p.slice(p.lastIndexOf('/') + 1);
  let i = name.indexOf(q);
  if (i >= 0) {
    return 1000 - i * 3 - name.length * 0.2 + (i === 0 ? 150 : 0) - p.length * 0.02;
  }
  i = p.indexOf(q);
  if (i >= 0) {
    return 500 - p.length * 0.1;
  }
  let k = 0;
  let gaps = 0;
  let last = -1;
  for (let j = 0; j < p.length && k < q.length; j++) {
    if (p[j] === q[k]) {
      if (last >= 0) {
        gaps += j - last - 1;
      }
      last = j;
      k++;
    }
  }
  return k === q.length ? 200 - gaps - p.length * 0.05 : -1;
}

/**
 * 찾기 목록. 찾는 말이 없으면 최근에 연 파일 → 이 대화에서 바뀐 파일(지운 것 빼고) → 앞쪽 파일(40개까지),
 * 있으면 점수순 60개(같으면 짧은 경로가 앞).
 */
export function finderList(
  files: readonly string[],
  query: string,
  recent: readonly string[],
  changed: ReadonlyMap<string, ChangeKind>,
): readonly string[] {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (q === '') {
    const have = new Set(files);
    const seen = new Set<string>();
    const list: string[] = [];
    const lead = [...recent, ...[...changed.keys()].filter((p) => changed.get(p) !== 'D')];
    for (const p of lead) {
      if (have.has(p) && !seen.has(p)) {
        seen.add(p);
        list.push(p);
      }
    }
    for (const p of files) {
      if (list.length >= 40) {
        break;
      }
      if (!seen.has(p)) {
        list.push(p);
      }
    }
    return list;
  }
  return files
    .map((p) => [qoScore(p, q), p] as const)
    .filter((x) => x[0] >= 0)
    .sort((a, b) => b[0] - a[0] || a[1].length - b[1].length)
    .slice(0, 60)
    .map((x) => x[1]);
}

/**
 * 파일 패널이 보던 작업 공간의 폴더가 바뀌었나(같은 작업 공간인데 두 폴더를 다 알고, 다르다). 처음 알게 된 것·잠깐 모르는 것은 바뀐 것이 아니다.
 */
export function folderMoved(shownWs: number | null | undefined, shownRoot: string | null, ws: number | null, root: string | null): boolean {
  return ws !== null && shownWs === ws && shownRoot !== null && root !== null && shownRoot !== root;
}
