// PC でも幅が 1,650px 未満なら、右の「結果」の欄は列にせず右から重ねる引き出しになること(12/23)。
// 1,280px でページが横にはみ出さない・「結果」ボタンと「→」で開閉・開いた状態は覚える・ヘッダに重ならない・1,700px では今までどおり列。
// 実行: node tests/result_drawer.test.cjs(playwright と Edge が要る)
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const {pathname} = new URL(route.request().url());
      if (!/^\/(predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({path: path.join(__dirname, "..", pathname)});
    });
    await page.goto("http://127.0.0.1:18773/predictions.html");
    await page.waitForFunction(() => typeof state !== "undefined" && typeof renderResult === "function");
    // 結果のあるレース(合成)を出す。結果の欄は 420px の幅の表
    const show = () => page.evaluate(() => {
      const rid = "2018010106010101";
      state.races.set(rid, [{race_id: rid, umaban: "1", horse_name: "合成1", "平均_順位": "1"}]);
      state.results.set(rid, [{race_id: rid, umaban: "1", "確定着順": "1", "馬名": "合成1"}]);
      document.body.classList.remove("day-page-active");
      document.getElementById("app").hidden = false; document.getElementById("drop").hidden = true;   // データを読んだあとの画面
      renderResult(rid);
    });
    const st = () => page.evaluate(() => {
      const r = document.getElementById("result"), b = r.getBoundingClientRect(), cs = getComputedStyle(r);
      return {w: Math.round(b.width), rt: cs.right, wd: cs.width, docW: document.documentElement.scrollWidth, disp: cs.display, pos: cs.position, left: Math.round(b.left), top: Math.round(b.top),
        header: Math.round(document.querySelector("header").getBoundingClientRect().bottom),
        drawer: document.body.classList.contains("result-drawer"), saved: localStorage.getItem("keiba-viewer:result-drawer")};
    });
    await page.evaluate(() => { localStorage.removeItem("keiba-viewer:result-drawer"); localStorage.removeItem("keiba-viewer:result-closed"); });
    await show();
    let s = await st();
    assert.equal(s.docW, 1280, "1,280px でページが横にはみ出さない");
    assert.equal(s.disp, "none", "引き出しは既定でたたむ");

    await page.click("#resOpen");
    s = await st();
    assert.equal(s.drawer, true);
    assert.equal(s.disp, "block");
    assert.equal(s.pos, "fixed", "本文に重ねて出す");
    assert.equal(s.left, 1280 - 420, "右端に 420px " + JSON.stringify(s));
    assert.ok(s.top >= s.header - 1, `ヘッダに重ならない(top ${s.top} / ヘッダの下 ${s.header})`);
    assert.equal(s.docW, 1280, "開いても横にはみ出さない");
    assert.equal(s.saved, "1", "開いたことを覚える");

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && typeof renderResult === "function");
    await show();
    s = await st();
    assert.equal(s.disp, "block", "再読み込みの後も開いたまま");

    await page.click("#resClose");
    s = await st();
    assert.equal(s.disp, "none", "→ でたたむ");
    assert.equal(s.saved, "0");
    await page.click("#resOpen");
    await page.click("#resOpen");
    assert.equal((await st()).disp, "none", "「結果」ボタンでも閉じる");

    // 1,700px では今までどおり列(本文の右)。引き出しの状態に左右されない
    await page.setViewportSize({width: 1700, height: 800});
    s = await st();
    assert.equal(s.disp, "block");
    assert.equal(s.pos, "sticky", "広い窓では列のまま");
    assert.equal(s.docW, 1700);
    await page.click("#resOpen");
    assert.equal((await st()).disp, "none", "広い窓の「結果」ボタンは列の開閉(今までどおり)");
    await page.evaluate(() => localStorage.removeItem("keiba-viewer:result-closed"));

    assert.deepEqual(errors, []);
    console.log("ok result_drawer");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
