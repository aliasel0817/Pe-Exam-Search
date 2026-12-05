// Study planner additive rollout; keep existing shell caching semantics.
const CACHE_NAME = 'pe-study-note-shell-v4-6-40-search-modes-audio-20261205';
const APP_SHELL = [
  './study-note.html',
  './tts/free-local/controller.js',
  './tts/free-local/supertonic-worker.mjs',
  './tts/free-local/model-assets.mjs',
  './tts/free-local/supertonic-helper.mjs',
  './image-upload-optimizer.js',
  './personal-note.js',
  './personal-note.css',
  './personal-note-cloud.js',
  './text-highlight-core.js',
  './text-highlight-storage.js',
  './text-highlights.js',
  './text-highlight.css',
  './assets/personal-note-answer-sheet-a4.svg',
  './manifest.webmanifest',
  './learning-sync-v2.js',
  './related-study-order.js',
  './study-planner.js',
  './study-planner-sync.js',
  './study-planner-sync-ux.js',
  './study-planner-migration.js',
  './study-planner-migration-ui.js',
  './study-plans/pe141-100days.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('pe-study-note-shell-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Notification settings require the live authenticated server. Never cache
  // OAuth callback queries or notification modules, including future shell additions.
  if (url.pathname.includes('/notification/')) return;

  // Exact pinned ORT runtime only; never download it until AI TTS is selected.
  const isFreeTtsRuntime = ['/tts/free-local/vendor/ort.webgpu.min.mjs',
    '/tts/free-local/vendor/ort-wasm-simd-threaded.asyncify.mjs'].some(asset => url.pathname.endsWith(asset));
  if (isFreeTtsRuntime) {
    event.respondWith((async () => {
      let cache;
      try { cache = await caches.open('pe-free-tts-runtime-ort-1.31.1'); } catch (_) {}
      const hit = await cache?.match(event.request).catch(() => null);
      if (hit) return hit;
      const response = await fetch(event.request);
      if (response.ok) { try { await cache?.put(event.request, response.clone()); } catch (_) {} }
      return response;
    })());
    return;
  }
  const isFreeTtsAsset = /\/tts\/free-local\/(?:controller\.js|supertonic-worker\.mjs|model-assets\.mjs|supertonic-helper\.mjs)$/.test(url.pathname);
  const isStudyNoteHtml = url.pathname.endsWith('/study-note.html');
  const isManifest = url.pathname.endsWith('/manifest.webmanifest');
  const isPlannerAsset = ['/study-planner.js','/study-planner-sync.js','/study-planner-sync-ux.js',
    '/study-planner-migration.js','/study-planner-migration-ui.js',
    '/study-plans/pe141-100days.json'].some(asset => url.pathname.endsWith(asset));
  const isLearningSyncAsset = url.pathname.endsWith('/learning-sync-v2.js');
  const isImageOptimizerAsset = url.pathname.endsWith('/image-upload-optimizer.js');
  const isPersonalNoteAsset = ['/personal-note.js','/personal-note.css','/personal-note-cloud.js']
    .some(asset => url.pathname.endsWith(asset));
  const isTextHighlightAsset = ['/text-highlight-core.js','/text-highlight-storage.js','/text-highlights.js','/text-highlight.css']
    .some(asset => url.pathname.endsWith(asset));
  if (!isFreeTtsAsset && !isStudyNoteHtml && !isManifest && !isPlannerAsset && !isLearningSyncAsset && !isImageOptimizerAsset && !isPersonalNoteAsset && !isTextHighlightAsset) return;

  // HTML은 network-first: GitHub에 새 버전을 올리면 다음 접속/새로고침에서 우선 최신 파일을 사용한다.
  if (isFreeTtsAsset || isStudyNoteHtml || isPlannerAsset || isLearningSyncAsset || isImageOptimizerAsset || isPersonalNoteAsset || isTextHighlightAsset) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {}));
          }
          return response;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
    return;
  }

  // manifest는 작고 자주 바뀌지 않으므로 cache-first + network fallback.
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      return response;
    }))
  );
});

