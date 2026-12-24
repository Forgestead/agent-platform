/*
 * 서비스 워커: 푸시 알림을 보이고, 누르면 그 화면을 연다. 화면 껍데기만 담아 두어 PC 가 꺼져 있어도 앱이 열리게 한다.
 * 제품 응답(/device/…)은 담지 않는다.
 */
const CACHE = 'shell-1';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add('/')));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/device/')) {
    return;
  }
  if (e.request.mode === 'navigate') {
    e.respondWith(networkFirst(e.request));
  } else if (url.pathname.startsWith('/assets/')) {
    e.respondWith(cacheFirst(e.request));
  }
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) {
      await cache.put('/', res.clone());
    }
    return res;
  } catch (err) {
    const saved = await cache.match('/');
    if (saved) {
      return saved;
    }
    throw err;
  }
}

/** 이름에 내용 해시가 든 파일. 새 판이 쌓이지 않게 옛 파일은 20개까지만 남긴다. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) {
    return saved;
  }
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    const old = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith('/assets/'));
    await Promise.all(old.slice(0, Math.max(0, old.length - 20)).map((r) => cache.delete(r)));
  }
  return res;
}

self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    // 읽지 못해도 알림은 보여야 한다(iOS 는 보이지 않는 푸시가 이어지면 구독을 끊는다)
  }
  e.waitUntil(
    self.registration.showNotification(data.title || 'Forgestead', {
      body: data.body || '새 소식이 있습니다.',
      tag: data.tag,
      icon: data.icon || '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: data.url || '/#/' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/#/', self.location.origin);
  if (target.origin !== self.location.origin) {
    return;
  }
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const open = list[0];
      if (open) {
        open.postMessage({ type: 'open', hash: target.hash });
        return open.focus();
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
