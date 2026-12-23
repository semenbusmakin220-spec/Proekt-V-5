/* Восточный компас · service worker v3 */
'use strict';

var CACHE_VERSION = 'orient-pwa-v3';
var META_CACHE = 'orient-pwa-meta';
var META_KEY = './__pwa_meta__.json';
var CONCURRENCY = 4;

var SHELL = [
  './', './index.html', './manifest.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-32.png'
];

var FALLBACK_ASSETS = ['./assets/covers/china.jpg', './assets/covers/vietnam.jpg'];
(function () {
  var i, d, k;
  for (i = 1; i <= 15; i++) FALLBACK_ASSETS.push('./assets/audio/china_' + i + '.mp3');
  for (i = 1; i <= 15; i++) FALLBACK_ASSETS.push('./assets/audio/Vietnam_' + (i < 10 ? '0' : '') + i + '.mp3');
  ['china', 'vietnam'].forEach(function (c) {
    for (d = 1; d <= 2; d++) for (k = 1; k <= 4; k++) FALLBACK_ASSETS.push('./assets/routes/' + c + '-' + d + '-' + k + '.jpg');
  });
})();

var discovered = null;

function broadcast(msg) {
  return self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(function (cs) {
    cs.forEach(function (c) { try { c.postMessage(msg); } catch (e) {} });
  });
}

async function readMeta() {
  try {
    var c = await caches.open(META_CACHE);
    var r = await c.match(META_KEY);
    if (!r) return { absent: {} };
    var j = await r.json();
    if (!j || typeof j !== 'object') return { absent: {} };
    if (!j.absent || typeof j.absent !== 'object') j.absent = {};
    return j;
  } catch (e) { return { absent: {} }; }
}

async function writeMeta(m) {
  try {
    var c = await caches.open(META_CACHE);
    await c.put(META_KEY, new Response(JSON.stringify(m), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) {}
}

async function discoverAssets() {
  if (discovered) return discovered;
  var set = new Set();
  try {
    var res = await fetch('./index.html', { cache: 'no-cache' });
    if (res && res.ok) {
      var text = await res.text();
      var re = /assets\/[A-Za-z0-9_./-]+\.(?:mp3|ogg|m4a|wav|jpe?g|png|webp)/gi;
      var m;
      while ((m = re.exec(text)) !== null) set.add('./' + m[0]);
    }
  } catch (e) {}
  FALLBACK_ASSETS.forEach(function (u) { set.add(u); });
  discovered = Array.from(set).filter(function (u) { return SHELL.indexOf(u) === -1; });
  return discovered;
}

async function fill(urls, opts) {
  opts = opts || {};
  var meta = await readMeta();
  var dirty = false;
  var targets = urls.filter(function (u) { return opts.recheck ? true : !meta.absent[u]; });
  var cache = await caches.open(CACHE_VERSION);
  var ok = [], missing = [], absent = [], done = 0, total = targets.length;
  for (var i = 0; i < targets.length; i += CONCURRENCY) {
    var batch = targets.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async function (u) {
      var stored = false, gone = false;
      try {
        if (!opts.force) { var hit = await cache.match(u); if (hit) stored = true; }
        if (!stored) {
          var res = await fetch(u, { cache: 'no-cache' });
          if (res && res.ok) { await cache.put(u, res.clone()); stored = true; }
          else if (res && (res.status === 404 || res.status === 410)) gone = true;
        }
      } catch (e) {}
      if (stored) {
        ok.push(u);
        if (meta.absent[u]) { delete meta.absent[u]; dirty = true; }
      } else if (gone) {
        absent.push(u);
        if (!meta.absent[u]) { meta.absent[u] = Date.now(); dirty = true; }
      } else {
        missing.push(u);
      }
      done++;
      broadcast({ type: 'PRECACHE_PROGRESS', done: done, total: total, cached: ok.length, failed: missing.length, absent: absent.length });
    }));
  }
  if (dirty) await writeMeta(meta);
  return { ok: ok, missing: missing, absent: absent, total: total };
}

async function packageStatus() {
  var assets = await discoverAssets();
  var all = SHELL.concat(assets);
  var meta = await readMeta();
  var cache = await caches.open(CACHE_VERSION);
  var cached = [], missing = [], absent = [];
  for (var i = 0; i < all.length; i += CONCURRENCY) {
    var batch = all.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async function (u) {
      if (meta.absent[u]) { absent.push(u); return; }
      var hit = null;
      try { hit = await cache.match(u); } catch (e) {}
      if (hit) cached.push(u); else missing.push(u);
    }));
  }
  return {
    type: 'PACKAGE_STATUS',
    total: cached.length + missing.length,
    cached: cached.length,
    missing: missing,
    absent: absent,
    allTotal: all.length
  };
}

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    await fill(SHELL, { force: true });
    var assets = await discoverAssets();
    await fill(assets, {});
    broadcast(await packageStatus());
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (k) {
      return k !== CACHE_VERSION && k !== META_CACHE;
    }).map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
    broadcast(await packageStatus());
  })());
});

self.addEventListener('message', function (event) {
  var data = event.data || {};
  var port = event.ports && event.ports[0];
  function reply(st) { if (port) { try { port.postMessage(st); } catch (e) {} } broadcast(st); }

  if (data.type === 'SKIP_WAITING') { self.skipWaiting(); return; }

  if (data.type === 'GET_STATUS') {
    event.waitUntil((async function () { reply(await packageStatus()); })());
    return;
  }

  if (data.type === 'PRECACHE_ALL') {
    event.waitUntil((async function () {
      var assets = await discoverAssets();
      await fill(SHELL, { force: !!data.force, recheck: !!data.recheck });
      await fill(assets, { force: !!data.force, recheck: !!data.recheck });
      reply(await packageStatus());
    })());
    return;
  }

  if (data.type === 'RECHECK_ABSENT') {
    event.waitUntil((async function () {
      var meta = await readMeta();
      var list = Object.keys(meta.absent);
      meta.absent = {};
      await writeMeta(meta);
      if (list.length) await fill(list, { force: true, recheck: true });
      reply(await packageStatus());
    })());
    return;
  }

  if (data.type === 'CLEAR_PACKAGE') {
    event.waitUntil((async function () {
      await caches.delete(CACHE_VERSION);
      reply(await packageStatus());
    })());
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('__pwa_meta__') !== -1) return;
  if (req.mode === 'navigate') { event.respondWith(networkFirstPage(req)); return; }
  if (/\.(mp3|ogg|m4a|wav)$/i.test(url.pathname)) { event.respondWith(handleAudio(req)); return; }
  event.respondWith(cacheFirst(req));
});

async function networkFirstPage(req) {
  var cache = await caches.open(CACHE_VERSION);
  try {
    var fresh = await fetch(req);
    if (fresh && fresh.ok) cache.put('./index.html', fresh.clone());
    return fresh;
  } catch (e) {
    var cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    var shell = await cache.match('./index.html');
    if (shell) return shell;
    return new Response('<!doctype html><meta charset="utf-8"><title>Офлайн</title><body style="font-family:system-ui;background:#fbf6ef;color:#2a211c;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px"><p>Нет сети. Откройте приложение один раз с интернетом, чтобы оно сохранилось.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

async function cacheFirst(req) {
  var cache = await caches.open(CACHE_VERSION);
  var hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  try {
    var fresh = await fetch(req);
    if (fresh && fresh.ok) cache.put(req, fresh.clone());
    return fresh;
  } catch (e) { return new Response('', { status: 503, statusText: 'Offline' }); }
}

async function handleAudio(req) {
  var cache = await caches.open(CACHE_VERSION);
  var res = await cache.match(req, { ignoreSearch: true });
  if (!res) {
    try {
      var net = await fetch(req.url, { cache: 'no-cache' });
      if (net && net.ok) { await cache.put(req.url, net.clone()); res = net; }
    } catch (e) { return new Response('', { status: 503, statusText: 'Offline' }); }
  }
  if (!res) return new Response('', { status: 503, statusText: 'Offline' });
  var range = req.headers.get('range');
  if (!range) return res;
  try {
    var blob = await res.blob(), size = blob.size;
    var m = /bytes=(\d*)-(\d*)/i.exec(range);
    if (!m) return res;
    var start, end;
    if (m[1] === '' && m[2] !== '') { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
    else { start = parseInt(m[1] || '0', 10); end = m[2] !== '' ? parseInt(m[2], 10) : size - 1; }
    end = Math.min(end, size - 1);
    if (isNaN(start) || isNaN(end) || start > end || start >= size) {
      return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    var slice = blob.slice(start, end + 1, blob.type || 'audio/mpeg');
    return new Response(slice, {
      status: 206, statusText: 'Partial Content',
      headers: {
        'Content-Type': blob.type || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(slice.size)
      }
    });
  } catch (e) { return res; }
}