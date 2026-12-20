// 予想ビューアを Web アプリ(PWA)として入れられるようにする service worker(2026-12-21 ユーザーの指示)。
// 覚えるのは画面の部品(HTML・JS・CSS・アイコン)だけ。予想・結果などのデータ(CSV・Google Drive・days/)は覚えず、毎回取り直す。
// 部品も「まずネットから取り、取れなければ覚えた版」にするので、更新はすぐ反映される(電波が無いときだけ覚えた版を出す)。
// 印・買い目・My予想はブラウザの保存領域(localStorage)にあり、ここでは触らない。
const CACHE = "viewer-shell-v1";
const SHELL = /\.(html|js|css|png|ico|svg|webmanifest)$|\/$/;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;          // 外のサーバー(Google Drive など)は触らない
  if (/\/days\//.test(url.pathname) || /\.(csv|json|glb)$/i.test(url.pathname) || !SHELL.test(url.pathname)) return;   // データは覚えない
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) { const c = await caches.open(CACHE); c.put(url.origin + url.pathname, res.clone()); }   // ?v= を外して覚える(古い版がたまらないように)
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
