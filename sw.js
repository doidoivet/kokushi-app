/* 国家試験対策アプリ Web版 Service Worker
キャッシュは3つに分ける：
- 本体用キャッシュ（CORE_CACHE）：index.html などアプリ本体用。世代付き。
- データ用キャッシュ（DATA_CACHE）：問題データ（data/*.json）専用。
  2026-12-04 からは「年度ごとの版番号」方式：アプリは各年度ファイルを
  data/bank{YY}.json?v={版番号} で要求する。版番号は index.html の
  KT_DATA_VERSIONS とこのファイルの DATA_VERSIONS に同じ値を書く。
  データを直した年度だけ版番号を上げれば、その年度だけが
  再ダウンロードされ、他の年度はキャッシュがそのまま使われる。
  （旧方式はデータ全体で1つの世代名だったため、1年度の修正でも
  全員が全年度・約100MBを落とし直していた。）
- 資料用キャッシュ（MATERIALS_CACHE）：資料PDF（materials/*.pdf）専用。
  世代は付けず、本体・データの更新でも削除しない（PDFはファイル名が
  変わらない限り内容が変わらない前提。差し替えるときはファイル名も変える）。

- 本体（index.html 等）だけを更新するときは CORE_CACHE の世代だけを上げる。
- 問題データを更新するときは、直した年度の版番号だけを
  index.html の KT_DATA_VERSIONS とこのファイルの DATA_VERSIONS の
  両方で上げる（両方に同じ値を書くこと）。索引（data/index.json）の
  中身（科目・テーマ・連問ブロック等）が変わるときは索引を作り直し、
  index.html の KT_INDEX_VER も上げる。
- 旧世代のデータ用キャッシュ（kt-data-v24 以前）からは、初回の
  activate で中身を引き継ぐ（利用者に再ダウンロードさせないため）。
  引き継いだデータは全年度とも版番号24として扱う（v24 時点の内容と
  一致するため）。

アプリ本体は network-first（オンラインなら常に最新を取得してキャッシュも更新し、
オフライン時のみキャッシュを返す）。問題データは cache-first（URL の
クエリ＝版番号まで含めて一致を判定する）。
成績送信（Googleフォーム）と有効チェック（Apps Script）へのリクエストは
キャッシュせず、そのままネットワークへ通す。 */
var CORE_CACHE = "kt-core-v238";
var DATA_CACHE = "kt-data-y1";
var MATERIALS_CACHE = "kt-materials-v1";
var PREV_DATA_CACHE = "kt-data-v24";
var DATA_VERSIONS = {"64":61,"65":59,"66":99,"67":92,"68":101,"69":102,"70":97,"71":104,"72":107,"73":106,"74":107,"75":102,"76":105,"77":102};
var INDEX_VER = 3;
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
caches.open(DATA_CACHE).then(function (dataCache) {
return dataCache.keys().then(function (existing) {
/* 旧世代データ用キャッシュ（kt-data-v24）からの引き継ぎは、
新しいデータ用キャッシュにまだ何も無い初回だけ行う */
if (existing.length > 0) return null;
return caches.open(PREV_DATA_CACHE).then(function (old) {
return old.keys().then(function (reqs) {
return Promise.all(reqs.map(function (req) {
var m = /bank(\d+)(?:_\d+)?\.json$/.exec(new URL(req.url).pathname);
if (!m) return null;
var yy = m[1];
if (DATA_VERSIONS[yy] == null) return null;
return old.match(req).then(function (res) {
if (!res) return null;
var url = new URL(req.url);
url.search = "?v=" + DATA_VERSIONS[yy];
return dataCache.put(url.toString(), res);
});
}));
});
});
}).then(function () {
/* 版番号が進んだ年度の古いエントリと、古い索引を掃除する */
return dataCache.keys().then(function (reqs) {
return Promise.all(reqs.map(function (req) {
var url = new URL(req.url);
var v = parseInt((url.searchParams.get("v") || ""), 10);
var m = /bank(\d+)(?:_\d+)?\.json$/.exec(url.pathname);
if (m) {
if (DATA_VERSIONS[m[1]] != null && v !== DATA_VERSIONS[m[1]]) return dataCache.delete(req);
return null;
}
var em = /expl(\d+)_\d+\.json$/.exec(url.pathname);
if (em) {
if (DATA_VERSIONS[em[1]] != null && v !== DATA_VERSIONS[em[1]]) return dataCache.delete(req);
return null;
}
if (/index\.json$/.exec(url.pathname)) {
if (!isNaN(v) && v !== INDEX_VER) return dataCache.delete(req);
}
return null;
}));
});
}).then(function () {
/* 現在の本体用・データ用・資料用以外のキャッシュ（旧世代含む）はすべて削除する */
return caches.keys().then(function (keys) {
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
/* 問題データはデータ用キャッシュで cache-first。
版番号（クエリ）まで含めて一致を判定するので、版が上がった年度だけ
キャッシュに無く、自動で取り直しになる */
e.respondWith(
caches.open(DATA_CACHE).then(function (cache) {
return cache.match(e.request).then(function (hit) {
if (hit) return hit;
return fetch(e.request).then(function (res) {
if (res && res.ok) { try { cache.put(e.request, res.clone()).catch(function(){}); } catch (err) {} }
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
if (res && res.ok) { try { cache.put(e.request, res.clone()).catch(function(){}); } catch (err) {} }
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
if (res && res.ok) { try { cache.put(e.request, res.clone()).catch(function(){}); } catch (err) {} }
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
if (res && res.ok) { try { cache.put(e.request, res.clone()).catch(function(){}); } catch (err) {} }
return res;
});
});
})
);
});
