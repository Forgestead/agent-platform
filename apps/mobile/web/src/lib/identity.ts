import type { DeviceKey } from './signing.ts';

/** 페어링한 이 기기. 이 브라우저의 IndexedDB 에만 있다(열쇠는 꺼낼 수 없는 `CryptoKey`). */
export interface Identity {
  readonly deviceId: string;
  readonly key: DeviceKey;
  /** 승인을 기다리는 동안 PC 와 비교하는 숫자 */
  readonly verifyCode: string;
}

const DB = 'forgestead';
const STORE = 'identity';
const KEY = 'this';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('저장소를 열지 못했습니다.'));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error('저장하지 못했습니다.'));
    });
  } finally {
    db.close();
  }
}

export async function loadIdentity(): Promise<Identity | null> {
  return ((await run('readonly', (s) => s.get(KEY))) as Identity | undefined) ?? null;
}

export async function saveIdentity(identity: Identity): Promise<void> {
  await run('readwrite', (s) => s.put(identity, KEY));
  // 저장 공간이 모자랄 때 브라우저가 먼저 지우지 않게 부탁한다(거절해도 쓸 수 있다)
  await navigator.storage?.persist?.().catch(() => false);
}

export async function clearIdentity(): Promise<void> {
  await run('readwrite', (s) => s.delete(KEY));
}
