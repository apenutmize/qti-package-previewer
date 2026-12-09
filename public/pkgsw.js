/* apenutmize QTI 3 package previewer — service worker.
 * Serves the files of an unzipped QTI package under /pkgfs/<id>/... so that a
 * package's relative resources (PCI runtime JS, images, CSS) resolve by real
 * URLs — the way a hosted platform would serve an uploaded package.
 * State is in-memory per worker; fine for a dev verification tool. */

const STORE = new Map(); // full path "/pkgfs/<id>/<path>" -> { buf: ArrayBuffer, type: string }

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.cmd === 'put') {
    // data.base = "/pkgfs/<id>/", data.files = [{ path, buf(ArrayBuffer), type }]
    for (const f of data.files) {
      STORE.set(data.base + f.path, { buf: f.buf, type: f.type });
    }
    // Acknowledge via the provided message port.
    if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: true, count: data.files.length });
  } else if (data.cmd === 'clear') {
    if (data.base) {
      for (const k of [...STORE.keys()]) if (k.startsWith(data.base)) STORE.delete(k);
    } else {
      STORE.clear();
    }
    if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: true });
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith('/pkgfs/')) return; // let everything else pass through
  const entry = STORE.get(decodeURIComponent(url.pathname));
  if (!entry) {
    event.respondWith(new Response('Not found in package: ' + url.pathname, { status: 404 }));
    return;
  }
  event.respondWith(new Response(entry.buf, {
    status: 200,
    headers: {
      'Content-Type': entry.type || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    }
  }));
});
