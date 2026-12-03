/* 国家試験対策アプリ Web版 Service Worker
キャッシュは3つに分け、本体用・データ用は世代付きの名前で運用する：
- 本体用キャッシュ（CORE_CACHE）：index.html などアプリ本体用。
- データ用キャッシュ（DATA_CACHE）：問題データ（data/*.json。正解・解説もこの中）専用。
- 資料用キャッシュ（MATERIALS_CACHE）：資料PDF（materials/*.pdf）専用。
  世代は付けず、本体・データの世代が上がっても削除しない（PDFはファイル名が
  変わらない限り内容が変わらない前提。差し替えるときはファイル名も変える）。
  開いたPDFからキャッシュされ、次回からはオフラインでも開ける。


- 本体（index.html 等）だけを更新して push するときは、CORE_CACHE の世代だけを上げる。
データ用キャッシュはそのまま残るので、利用者はデータを再ダウンロードしない。
- 問題データ（data/*.json）を更新して push するときは、必ず DATA_CACHE の世代も上げる。
旧世代のデータ用キャッシュは activate 時にコピーせず削除され、次回アクセスで
新しいデータだけがダウンロードし直される（古い問題・解説が残らないようにするため）。
- 旧来の単一キャッシュ（kt-web-v1）からの移行コピーは、データ用キャッシュが
新規作成される初回だけ行う。

アプリ本体は network-first（オンラインなら常に最新を取得してキャッシュも更新し、
オフライン時のみキャッシュを返す）。問題データは cache-first。
成績送信（Googleフォーム）と有効チェック（Apps Script）へのリクエストは
キャッシュせず、そのままネットワークへ通す。 */
var CORE_CACHE = "kt-core-v44";
var DATA_CACHE = "kt-data-v20";
var MATERIALS_CACHE = "kt-materials-v1";
var LEGACY_CACHE = "kt-web-v1";
var CORE_FILES = [
"./",
"./index.html",
"./manifest.webmanifest",
"./icon-192.png",
"./icon-512.png"
];

function isDataPath(pathname) {
return pathname.indexOf("/data/") >= 0 && pathname.slice(-5) === ".json";
}

function isMaterialsPath(pathname) {
return pathname.indexOf("/materials/") >= 0 && pathname.slice(-4) === ".pdf";
}

self.addEventListener("install", function (e) {
e.waitUntil(
caches.open(CORE_CACHE).then(function (cache) {
return cache.addAll(CORE_FILES);
}).then(function () {
return self.skipWaiting();
})
);
});

self.addEventListener("activate", function (e) {
e.waitUntil(
caches.has(DATA_CACHE).then(function (dataExists) {
return caches.keys().then(function (keys) {
var migrate = Promise.resolve();
/* 移行コピーはデータ用キャッシュが新規作成される初回のみ。
旧単一キャッシュ（kt-web-v1）の問題データだけを引き継ぐ。
データ世代が上がった場合は、旧世代のデータをコピーしない。 */
if (!dataExists && keys.indexOf(LEGACY_CACHE) >= 0) {
migrate = caches.open(LEGACY_CACHE).then(function (old) {
return caches.open(DATA_CACHE).then(function (dataCache) {
return old.keys().then(function (reqs) {
return Promise.all(reqs.map(function (req) {
if (!isDataPath(new URL(req.url).pathname)) return null;
return old.match(req).then(function (res) {
if (res) return dataCache.put(req, res);
return null;
});
}));
});
});
});
}
return migrate.then(function () {
/* 現在の本体用・データ用・資料用以外のキャッシュ（旧世代含む）はすべて削除する。
データ世代が同じ間は DATA_CACHE は keys に残り、削除対象にならない。
資料用キャッシュは世代を持たず、常に残す。 */
return Promise.all(keys.map(function (k) {
if (k!== CORE_CACHE && k!== DATA_CACHE && k!== MATERIALS_CACHE) return caches.delete(k);
return null;
}));
});
});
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
if (e.request.method!== "GET") return;
if (url.indexOf(self.location.origin)!== 0) return;
var pathname = new URL(url).pathname;
if (isDataPath(pathname)) {
/* 問題データはデータ用キャッシュで cache-first */
e.respondWith(
caches.open(DATA_CACHE).then(function (cache) {
return cache.match(e.request, { ignoreSearch: true}).then(function (hit) {
if (hit) return hit;
return fetch(e.request).then(function (res) {
if (res && res.ok) cache.put(e.request, res.clone());
return res;
});
});
})
);
return;
}
if (isMaterialsPath(pathname)) {
/* 資料PDFは資料用キャッシュで cache-first（一度開けばオフラインでも開ける） */
e.respondWith(
caches.open(MATERIALS_CACHE).then(function (cache) {
return cache.match(e.request, { ignoreSearch: true}).then(function (hit) {
if (hit) return hit;
return fetch(e.request).then(function (res) {
if (res && res.ok) cache.put(e.request, res.clone());
return res;
});
});
})
);
return;
}
var isShell = e.request.mode === "navigate" || pathname.slice(-1) === "/" || pathname.slice(-11) === "/index.html";
if (isShell) {
/* アプリ本体は network-first：オンラインなら常に最新を取得しキャッシュも更新、
オフラインのときだけキャッシュを返す */
e.respondWith(
caches.open(CORE_CACHE).then(function (cache) {
return fetch(e.request).then(function (res) {
if (res && res.ok) cache.put(e.request, res.clone());
return res;
}).catch(function () {
return cache.match(e.request, { ignoreSearch: true});
});
})
);
return;
}
/* それ以外（アイコン・マニフェストなど）は本体用キャッシュで cache-first */
e.respondWith(
caches.open(CORE_CACHE).then(function (cache) {
return cache.match(e.request, { ignoreSearch: true}).then(function (hit) {
if (hit) return hit;
return fetch(e.request).then(function (res) {
if (res && res.ok) cache.put(e.request, res.clone());
return res;
});
});
})
);
});
