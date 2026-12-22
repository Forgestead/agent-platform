import { statSync } from 'node:fs';

/** 작업 공간 부품이 함께 쓰는 작은 함수. */

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
