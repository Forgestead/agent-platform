import { closeSync, type Dirent, existsSync, openSync, readdirSync, readSync, type Stats, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { NotFoundError } from '../errors.ts';
import { insideRoot } from '../project/paths.ts';

/** 미리보기 종류(설계 5.4): 그림은 이미지, csv 는 앞 50행 표, 그 밖은 이름과 크기. */
export type FileKind = 'image' | 'csv' | 'other';

export interface ExperimentFile {
  /** 프로젝트 폴더 기준 경로(내려받기 주소에 쓴다). */
  readonly path: string;
  /** 실험 폴더 기준 경로(화면에 보인다). */
  readonly name: string;
  readonly size: number;
  readonly kind: FileKind;
  readonly modifiedAt: number;
}

export interface CsvPreview {
  readonly rows: readonly (readonly string[])[];
  /** 50행 뒤에 더 있다. */
  readonly truncated: boolean;
}

export const CSV_PREVIEW_ROWS = 50;
const CSV_READ_BYTES = 1024 * 1024;
const MAX_FILES = 300;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.venv', 'venv', '.git', '.ipynb_checkpoints']);
const IMAGE_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};
const TEXT_TYPES: Readonly<Record<string, string>> = {
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
};

export function fileKind(name: string): FileKind {
  const ext = extname(name).toLowerCase();
  if (ext in IMAGE_TYPES) {
    return 'image';
  }
  return ext === '.csv' ? 'csv' : 'other';
}

export function contentTypeOf(name: string): string {
  const ext = extname(name).toLowerCase();
  return IMAGE_TYPES[ext] ?? TEXT_TYPES[ext] ?? 'application/octet-stream';
}

/** 실험 폴더의 파일(숨김, 가상환경, 캐시는 건너뜀). 최근에 바뀐 것부터, 최대 300개. */
export function listExperimentFiles(root: string, dir: string): ExperimentFile[] {
  const base = join(root, dir);
  if (!existsSync(base) || insideRoot(root, base) === null) {
    return [];
  }
  const out: ExperimentFile[] = [];
  // 실험이 도는 중이라 파일이 사라지거나(ENOENT) 읽을 수 없는 폴더(EACCES)가 있을 수 있다: 그 항목만 건너뛴다
  const walk = (folder: string, depth: number) => {
    if (depth > 6 || out.length >= MAX_FILES * 2) {
      return;
    }
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const full = join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        let stat: Stats;
        try {
          stat = statSync(full);
        } catch {
          continue;
        }
        const name = relative(base, full).split(sep).join('/');
        out.push({ path: `${dir}/${name}`, name, size: stat.size, kind: fileKind(entry.name), modifiedAt: Math.floor(stat.mtimeMs) });
      }
    }
  };
  walk(base, 0);
  return out.sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name)).slice(0, MAX_FILES);
}

/**
 * 내려줄 파일의 실제 경로. 프로젝트 폴더 기준 경로를 받아 실제 경로가 폴더 안이고 있는 파일일 때만 돌려준다
 * (`..`, 밖을 가리키는 링크, 절대 경로는 거부).
 */
export function projectFile(root: string, rel: string): string {
  const path = rel.trim().replaceAll('\\', '/');
  if (path === '' || path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
    throw new InputError(`프로젝트 폴더 기준 상대 경로를 주세요: ${rel}`);
  }
  const real = insideRoot(root, path);
  if (real === null) {
    throw new InputError(`프로젝트 폴더 밖의 파일은 내주지 않습니다: ${rel}`);
  }
  if (!existsSync(real) || !statSync(real).isFile()) {
    throw new NotFoundError(`파일이 없습니다: ${rel}`);
  }
  return real;
}

/** CSV 앞 50행(따옴표, 쉼표, 줄바꿈이 든 칸을 안다). 앞 1MB 만 읽는다. */
export function csvPreview(file: string, maxRows = CSV_PREVIEW_ROWS): CsvPreview {
  const fd = openSync(file, 'r');
  let text: string;
  let partial: boolean;
  try {
    const buf = Buffer.alloc(CSV_READ_BYTES);
    const n = readSync(fd, buf, 0, CSV_READ_BYTES, 0);
    text = buf.subarray(0, n).toString('utf8').replace(/^﻿/, '');
    partial = n === CSV_READ_BYTES;
  } finally {
    closeSync(fd);
  }
  const rows = parseCsv(text, maxRows + 1);
  if (partial && rows.length <= maxRows) {
    rows.pop(); // 잘린 마지막 줄은 버린다
  }
  return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows || partial };
}

export function parseCsv(text: string, limit: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < limit; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') {
        i++;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if ((cell !== '' || row.length > 0) && rows.length < limit) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
