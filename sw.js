// Offline support. Online, every request goes to the network as usual; the
// caches are only read when the network fails. The app copy is written by the
// app itself when the reader turns offline mode on, and kept fresh here.
const APP = 'rakatain-shell';
const AUDIO = 'rakatain-verse-audio';
// Stamped per deploy so browsers notice the worker changed.
const BUILD = 'c4cfe62f9233';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    event.respondWith(fromNetworkThenApp(request));
  } else if (url.hostname === 'cdn.islamic.network') {
    event.respondWith(fromSavedAudio(request));
  }
});

async function fromNetworkThenApp(request) {
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && !request.headers.has('range') && (await caches.has(APP))) {
      const copy = response.clone();
      caches.open(APP).then((cache) => cache.put(request, copy));
    }
    return response;
  } catch (error) {
    const cache = await caches.open(APP);
    const saved = (await cache.match(request, { ignoreSearch: true })) ||
      (request.mode === 'navigate' ? await cache.match(new URL('./', self.registration.scope).href) : undefined);
    if (saved) return saved;
    throw error;
  }
}

async function fromSavedAudio(request) {
  const saved = await (await caches.open(AUDIO)).match(request.url);
  if (!saved) return fetch(request);
  return withRange(request, saved);
}

// Media elements ask for byte ranges, and Safari will not play without a
// partial answer. Opaque copies cannot be sliced and are returned whole.
async function withRange(request, response) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!range || response.type === 'opaque') return response;
  const body = await response.arrayBuffer();
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), body.byteLength - 1) : body.byteLength - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${body.byteLength}` } });
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': response.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${body.byteLength}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}

// Gentle reminders sent by the server. The payload carries the text and the
// in-app route to open; nothing else about the reader is in it.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {}
  if (!data.title) return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body || '',
      icon: 'icons/Icon-192.png',
      badge: 'icons/Icon-maskable-192.png',
      tag: data.tag || 'rakatain',
      lang: 'ar',
      dir: 'rtl',
      data: { route: data.route || '' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = (event.notification.data && event.notification.data.route) || '';
  const target = new URL('./' + (route ? '#' + route : ''), self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
