import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

/** 알림 폴더의 파일을 읽는 법: 링크를 따라가지 않고, `maxBytes` 이하의 보통 파일만 JSON 으로 읽는다. 아니면 null. 던지지 않는다. */
export function readSmallJson(file: string, maxBytes: number): unknown {
  let fd: number | null = null;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) {
      return null;
    }
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const n = readSync(fd, buffer, read, stat.size - read, read);
      if (n === 0) {
        break;
      }
      read += n;
    }
    return JSON.parse(buffer.toString('utf8', 0, read)) as unknown;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}
