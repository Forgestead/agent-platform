import { useSyncExternalStore } from 'react';

import { api, ApiError } from './api.ts';

/**
 * 완성 파일 올리기. 영상은 몇 GB 가 될 수 있어 서버가 정한 크기의 조각으로 차례로 보낸다. 진행은 화면 밖(이 파일)에 두어
 * 다른 화면에 다녀와도 이어진다. 브라우저를 닫으면 끊기므로 올리는 동안은 닫기 전에 묻는다.
 */
export interface OwnUpload {
  readonly projectId: number;
  /** 강의의 편. 대본으로 만드는 영상이면 null. */
  readonly episodeId: number | null;
  readonly name: string;
  /** 0~1. 다 보내고 서버가 확인하는 동안은 1. */
  readonly ratio: number;
}

const RETRIES = 3;
const RETRY_WAIT_MS = 1000;

const listeners = new Set<() => void>();
let current: OwnUpload | null = null;
let stop: AbortController | null = null;

function set(next: OwnUpload | null): void {
  current = next;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const askBeforeClose = (e: BeforeUnloadEvent) => e.preventDefault();

export function useOwnUpload(): OwnUpload | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}

export function cancelOwnUpload(): void {
  stop?.abort();
}

/** 파일을 올려 편에 붙인다. 사람이 취소하면 false. 한 번에 하나만 올린다. */
export async function uploadOwnVideo(projectId: number, episodeId: number | null, file: File): Promise<boolean> {
  if (current !== null) {
    throw new Error('다른 영상 파일을 업로드하는 중입니다. 끝난 뒤 다시 시도하세요.');
  }
  const abort = new AbortController();
  stop = abort;
  const base = { projectId, episodeId, name: file.name };
  set({ ...base, ratio: 0 });
  window.addEventListener('beforeunload', askBeforeClose);
  let uploadId: string | null = null;
  try {
    const started = await api.startOwnVideo(projectId, episodeId, file.name, file.size);
    uploadId = started.uploadId;
    await sendChunks(
      file.size,
      started.chunkBytes,
      (from, to) => api.sendOwnVideo(started.uploadId, from, file.slice(from, to), abort.signal),
      (sent) => set({ ...base, ratio: sent / file.size }),
      abort.signal,
    );
    await api.finishOwnVideo(started.uploadId);
    return true;
  } catch (e) {
    if (uploadId !== null) {
      await api.cancelOwnVideo(uploadId).catch(() => undefined);
    }
    if (abort.signal.aborted) {
      return false;
    }
    throw e;
  } finally {
    window.removeEventListener('beforeunload', askBeforeClose);
    stop = null;
    set(null);
  }
}

/** 조각을 차례로 보낸다. 연결이 끊긴 것(상태 0)만 같은 자리부터 다시 보낸다. `test/own-video.test.ts` */
export async function sendChunks(
  size: number,
  chunkBytes: number,
  send: (from: number, to: number) => Promise<{ readonly received: number }>,
  onSent: (sent: number) => void,
  signal: AbortSignal,
  waitMs = RETRY_WAIT_MS,
): Promise<void> {
  let failed = 0;
  for (let at = 0; at < size;) {
    signal.throwIfAborted();
    try {
      at = (await send(at, Math.min(at + chunkBytes, size))).received;
      failed = 0;
      onSent(at);
    } catch (e) {
      failed += 1;
      if (signal.aborted || !(e instanceof ApiError) || e.status !== 0 || failed > RETRIES) {
        throw e;
      }
      await new Promise((done) => setTimeout(done, waitMs * failed));
    }
  }
}
