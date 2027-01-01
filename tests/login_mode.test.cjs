// ログインの選択(データを取得する / ログインだけ)と、並べ替えのあとの表の横の位置。
// google と Drive は偽物(本物へは1回もつながない)。値はすべて合成。SHOTS にフォルダを渡すと画面を残す
const assert = require("node:assert/strict"), path = require("node:path"), fs = require("node:fs");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), ORIGIN = "http://127.0.0.1:18772", TOKEN = "FAKE-TOKEN-xyz", MAIL = "dummy@example.test";
const GSI = `window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken(){ top.__asks=(top.__asks||0)+1;
  setTimeout(()=>top.__fail?o.error_callback({type:"popup_closed"}):o.callback({access_token:"${TOKEN}",expires_in:3600}),30);}})}}};`;
(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  const shot = async (p, n) => { if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, n + ".png") }); };
  async function open(url, { width = 1280, store = {}, folders = ["20180106", "20180107"], old = () => false } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: "block" }), page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const log = { urls: [], drive: 0, errors: [], console: [] };   // old: 更新前から開いたままのビューア(ログインの合図を知らない版)のまね
    page.on("pageerror", e => log.errors.push(e.message)); page.on("console", m => log.console.push(m.text()));
    await ctx.route("**/*", r => {
      const u = new URL(r.request().url()); log.urls.push(u.href);
      if (u.origin === ORIGIN) { const f = path.join(ROOT, decodeURIComponent(u.pathname));
        if (/predictions\.js$/.test(u.pathname) && old()) return r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(f, "utf8").replace('"drive-login-complete"', '"unknown"') });
        return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: "" }); }
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers });
      if (u.pathname === "/gsi/client") return r.fulfill({ contentType: "text/javascript", body: GSI });
      if (u.pathname === "/oauth2/v3/userinfo") return r.fulfill({ headers, json: { email: MAIL } });
      if (u.pathname === "/drive/v3/files") { log.drive++; return r.fulfill({ headers, json: { files: /10mpZ9x81Q5I1FOyWS3NF9ojLsIDSTMHT/.test(u.searchParams.get("q")) ? folders.map(n => ({ id: "d" + n, name: n, mimeType: "application/vnd.google-apps.folder" })) : [] } }); }
      return r.abort();
    });
    await page.addInitScript(s => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } }, store);
    await page.goto(ORIGIN + url);
    return { ctx, page, log };
  }
  const checked = f => f.locator("#loginMode input:checked").getAttribute("value");
  const clean = log => { assert.ok(!log.urls.some(u => u.includes(TOKEN) || /dummy/.test(u)), "URL にトークン・メール"); assert.ok(!log.console.some(t => t.includes(TOKEN) || t.includes("dummy")), "ログにトークン・メール"); assert.deepEqual(log.errors, []); };
  try {
    // 1. 単体・初めて: 取得が選ばれていて、日付の選択が出る
    { const { ctx, page, log } = await open("/index.html");
      assert.equal(await checked(page), "fetch"); await shot(page, "login-pc");
      await page.click("#login:not([disabled])"); await page.waitForSelector("#selection:not([hidden])");
      assert.equal(await page.locator("#date option").count(), 2); assert.ok(await page.locator("#loginMode").isHidden()); assert.ok(await page.locator("#download").isEnabled());
      clean(log); await ctx.close(); }
    // 2. 単体・ログインだけ: 日付を出さずにビューアへ。選び方を覚える。失敗したらやり直せる
    { const { ctx, page, log } = await open("/index.html", { width: 375 });
      await page.waitForSelector("#login:not([disabled])"); await page.evaluate(() => { window.__fail = true; });
      await page.click('#loginMode label:has(input[value="login"])'); await shot(page, "login-375");
      await page.click("#login"); await page.waitForFunction(() => /完了できません/.test(document.getElementById("status").textContent));
      assert.equal(await page.evaluate(() => document.getElementById("loginMode").disabled || document.getElementById("login").disabled), false);
      await page.evaluate(() => { window.__fail = false; }); await page.click("#login"); await page.waitForURL("**/predictions.html");
      assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem("drive-session")).expiresAt > Date.now() + 3500e3), true);
      assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(TOKEN));
      await page.goto(ORIGIN + "/index.html"); assert.equal(await checked(page), "login");
      await page.goto(ORIGIN + "/index.html?date=20180106"); assert.equal(await checked(page), "fetch");   // 日付の指定があるときは取得
      clean(log); await ctx.close(); }
    // 3. ビューアの「再ログイン」: 前回が取得でも ログインだけが選ばれ、済むと閉じて、続きの確認を1回する
    { const { ctx, page, log } = await open("/predictions.html", { store: { "drive-login-mode": "fetch" } });
      await page.waitForFunction(() => !driveBgFrame && driveNeedsLogin);
      await page.evaluate(() => {
        document.getElementById("app").hidden = false;
        const rid = "2018010106010101"; state.races.set(rid, Array.from({ length: 6 }, (_, i) => ({ race_id: rid, umaban: String(i + 1), horse_name: "合成馬" + i, 平均_順位: String(i + 1), "平均_勝率": String(.3 - i * .04), "平均_3着内": "0.5" })));
        state.current = rid; renderRace(rid); handleDriveCheck({ result: "login" }); updateAutoLamp();
        window.__checks = 0; const f = startBackgroundFrame; startBackgroundFrame = p => { if (p.get("check")) window.__checks++; f(p); };
      });
      assert.equal(await page.locator("#autoLamp .relog-min").textContent(), "0分");
      await page.click("#driveToast button"); const fr = page.frameLocator("#driveUpdateFrame");
      await fr.locator("#login:not([disabled])").waitFor(); assert.equal(await checked(fr), "login"); assert.equal(await page.locator("#driveUpdateTitle").textContent(), "再ログイン"); await shot(page, "relogin-dialog");
      await fr.locator("#login").click(); await page.waitForFunction(() => !driveUpdateDialog.open && !driveBgFrame);
      const s = await page.evaluate(() => ({ need: driveNeedsLogin, checks: window.__checks, min: document.querySelector("#autoLamp .relog-min").textContent, toast: driveToastEl.textContent, mode: localStorage.getItem("drive-login-mode"), races: state.races.size, asks: window.__asks }));
      assert.deepEqual({ ...s, min: +s.min.replace("分", "") >= 57 }, { need: false, checks: 1, min: true, toast: "ログインしました。自動更新を続けます", mode: "fetch", races: 1, asks: 1 });
      // 「データを更新」からは、覚えた選び方
      page.once("dialog", d => d.accept()); await page.evaluate(() => document.getElementById("driveReload").click()); await fr.locator("#login:not([disabled])").waitFor();
      assert.equal(await checked(fr), "fetch"); assert.equal(await page.locator("#driveUpdateTitle").textContent(), "データを更新");
      await fr.locator("#login").click(); await fr.locator("#download:not([disabled])").waitFor(); assert.ok(await page.evaluate(() => driveUpdateDialog.open)); await page.click("#driveUpdateClose");
      // close イベントが終わってから、ほかの所からの知らせだけを検査する。
      await page.waitForFunction(() => driveUpdateFrame.src === "about:blank");
      await page.evaluate(() => { driveNeedsLogin = true; window.postMessage({ type: "drive-login-complete" }, location.origin); }); await page.waitForTimeout(150); assert.equal(await page.evaluate(() => driveNeedsLogin), true);
      clean(log); await ctx.close(); }
    // 3b. 見えないアカウントでは完了にしない。閉じたら「再ログイン」を出し直す。取得を選んでログインだけ済ませて閉じたら再開
    for (const folders of [[], ["20180106"]]) {
      const { ctx, page, log } = await open("/predictions.html", { folders });
      await page.waitForFunction(() => !driveBgFrame && driveNeedsLogin);
      await page.evaluate(() => { document.getElementById("app").hidden = false; state.races.set("2018010106010101", []); handleDriveCheck({ result: "login" }); });
      await page.click("#driveToast button"); const fr = page.frameLocator("#driveUpdateFrame"); await fr.locator("#login:not([disabled])").waitFor();
      if (!folders.length) {
        await fr.locator("#login").click(); await fr.locator("#status", { hasText: "データが見えません" }).waitFor(); await fr.locator("#login:not([disabled])").waitFor();
        assert.deepEqual(await page.evaluate(() => [driveUpdateDialog.open, driveNeedsLogin, sessionStorage.getItem("drive-session")]), [true, true, null]);
        await page.click("#driveUpdateClose"); await page.waitForFunction(() => !driveToastEl.hidden && /再ログイン/.test(driveToastEl.textContent));
      } else {
        await fr.locator('#loginMode input[value="fetch"]').check(); await fr.locator("#login").click(); await fr.locator("#download:not([disabled])").waitFor();
        await page.click("#driveUpdateClose"); await page.waitForFunction(() => !driveNeedsLogin && driveToastEl.hidden && !driveBgFrame);
      }
      clean(log); await ctx.close(); }
    // 3c. 更新前から開いたままの古いビューアでも、読み込み直して戻る(ログインは残り、もう一度は聞かない)。今の版では読み込み直さない
    for (const isOld of [true, false]) {
      let n = 0; const { ctx, page, log } = await open("/predictions.html", { old: () => isOld && n++ === 0 });
      await page.waitForFunction(() => !driveBgFrame && driveNeedsLogin);
      await page.evaluate(() => { window.__same = true; document.getElementById("app").hidden = false; state.races.set("2018010106010101", []); handleDriveCheck({ result: "login" }); });
      await page.click("#driveToast button"); const fr = page.frameLocator("#driveUpdateFrame"); await fr.locator("#login:not([disabled])").waitFor(); await fr.locator("#login").click();
      if (isOld) await page.waitForFunction(() => !window.__same && typeof driveSessionAlive === "function" && !driveUpdateDialog.open && driveSessionAlive() && !driveNeedsLogin);
      else { await page.waitForFunction(() => !driveUpdateDialog.open); await page.waitForTimeout(2600); assert.equal(await page.evaluate(() => window.__same), true); }
      clean(log); await ctx.close(); }
    // 4. 並べ替えても表の横の位置とページの位置はそのまま(PC・携帯)
    for (const width of [1000, 375]) {
      const { ctx, page, log } = await open("/predictions.html", { width });
      const r = await page.evaluate(async () => {
        document.getElementById("app").hidden = false; document.body.classList.add("mobile-nav-collapsed");
        const rid = "2018010106010101"; state.races.set(rid, Array.from({ length: 16 }, (_, i) => ({ race_id: rid, umaban: String(i + 1), horse_name: "合成馬" + i, 平均_順位: String(i + 1), "平均_勝率": String(.3 - i * .015), "平均_3着内": "0.5" })));
        state.current = rid; renderRace(rid); const out = [];
        const box = () => document.querySelector(".horse-table").closest(".scroll"); box().scrollIntoView();
        for (let same = 0, last = ""; same < 5;) { await new Promise(r => setTimeout(r, 60)); const now = scrollY + "/" + document.documentElement.scrollHeight; same = now === last ? same + 1 : 0; last = now; }   // 表示が落ち着くまで待つ
        for (const left of [260, 90, 260]) { box().scrollLeft = left; const y = scrollY, x = box().scrollLeft, first = document.querySelector("tr.horse .uma").textContent;
          const th = [...document.querySelectorAll(".horse-table th.sortable")].find(t => /馬番/.test(t.textContent)); th.click(); await new Promise(r => setTimeout(r, 250));
          out.push([x, box().scrollLeft, Math.abs(scrollY - y) <= 1, first]); }
        return out;
      });
      for (const [a, b, y] of r) assert.ok(a > 0 && a === b && y, width + ": " + JSON.stringify(r));
      assert.notEqual(r[1][3], r[2][3]);   // 並べ替え自体は動いている
      clean(log); await ctx.close(); }
    console.log("ok login_mode");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
