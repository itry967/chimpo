// 予想ビューアを Web アプリ(PWA)として入れられるようにする service worker(2026-12-21 ユーザーの指示)。
// 覚えるのは画面の部品(HTML・JS・CSS・アイコン)だけ。予想・結果などのデータ(CSV・Google Drive・days/)は覚えず、毎回取り直す。
// 部品も「まずネットから取り、取れなければ覚えた版」にするので、更新はすぐ反映される(電波が無いときだけ覚えた版を出す)。
// 印・買い目・My予想はブラウザの保存領域(localStorage)にあり、ここでは触らない。
const CACHE = "viewer-shell-v2";
const SHELL = /\.(html|js|css|png|ico|svg|webmanifest)$|\/$/;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => {
  // 消すのは自分の古い版だけ(同じアドレスのほかの仕組みのキャッシュは消さない。12/21 Codex Rv)
  for (const k of await caches.keys()) if (k.startsWith("viewer-shell-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;          // 外のサーバー(Google Drive など)は触らない
  if (url.searchParams.get("periodWorker") === "1") {   // 集計用 iframe。通常画面のオフライン用キャッシュは置き換えず、電波が無いときだけ借りる
    e.respondWith(fetch(req).catch(async err => (await caches.match(url.origin + url.pathname)) || (await caches.match(url.origin + url.pathname, { ignoreSearch: true })) || Promise.reject(err)));
    return;
  }
  if (/\/days\//.test(url.pathname) || /\.(csv|json|glb)$/i.test(url.pathname) || !SHELL.test(url.pathname)) return;   // データは覚えない
  e.respondWith((async () => {
    try {
      // ブラウザの HTTP キャッシュも確かめ直す(更新をすぐ反映。12/21 Codex Rv)
      const res = await fetch(url.href, { cache: "no-cache", credentials: "same-origin" });   // 画面の移動(navigate)の要求には cache を付けられないので URL で取り直す
      const copy = res.ok ? res.clone() : null;   // 返す前に写しを取る(返したあとでは中身が読まれて写せない)
      if (copy) e.waitUntil((async () => {
        // ?v= 付きのそのままの URL で覚え、同じファイルの古い版は消す(新しい HTML と古い JS が混ざらないように)
        const c = await caches.open(CACHE);
        for (const k of await c.keys()) { const u = new URL(k.url); if (u.pathname === url.pathname && u.search !== url.search) await c.delete(k); }
        await c.put(req, copy);
      })());
      return res;
    } catch (err) {
      const hit = await caches.match(req);   // 電波が無いときは、同じ版(同じ ?v=)を覚えていればそれを出す
      if (hit) return hit;
      throw err;
    }
  })());
});
