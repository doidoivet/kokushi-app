/* 国家試験対策アプリ Web版 Service Worker
   アプリ本体はインストール時に先読みキャッシュし、問題データ（data/*.json）は
   初回アクセス時にキャッシュへ入れる（どちらも cache-first で返す）。
   成績送信（Googleフォーム）と有効チェック（Apps Script）へのリクエストは
   キャッシュせず、そのままネットワークへ通す。 */
var CACHE_NAME = "kt-web-v1";
var CORE_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_FILES);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_NAME) return caches.delete(k);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (e) {
  var url = e.request.url;
  /* 成績送信・有効チェックなど外部サービスへのリクエストは素通し */
  if (url.indexOf("docs.google.com") >= 0 ||
      url.indexOf("script.google.com") >= 0 ||
      url.indexOf("googleusercontent.com") >= 0) {
    return;
  }
  if (e.request.method !== "GET") return;
  if (url.indexOf(self.location.origin) !== 0) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(e.request).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(e.request, copy);
          });
        }
        return res;
      });
    })
  );
});
