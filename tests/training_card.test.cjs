// 個別レースの「調教の仕上がり」の欄(trainingCard)が、調教の表に無い馬がいて調教の補正で勝率が動いたレースでも止まらないこと(12/23)。
// 前は filter の中で map の引数 r を使っていて ReferenceError になり、個別レースの描画が止まった。ローカル版 analysis/tests/viewer_training_card.cjs と同じ中身。
// 実行: node tests/training_card.test.cjs(playwright と Edge が要る)
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const {pathname} = new URL(route.request().url());
      if (!/^\/(predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({path: path.join(__dirname, "..", pathname)});
    });
    await page.goto("http://127.0.0.1:18774/predictions.html");
    await page.waitForFunction(() => typeof state !== "undefined" && typeof trainingCard === "function");
    const assertSrc = `const assert = { ok: (v, m) => { if (!v) throw new Error(m || "ok"); }, equal: (a, b) => { if (a !== b) throw new Error(a + " !== " + b); } };`;
    await page.evaluate(src => eval(src), assertSrc + "(" + `function cases() {
  const rid = "2018010106010101";
  // 調教の補正で勝率が動いたレース(補正前の勝率が今の勝率と違う)
  const rows = [0.30, 0.20, 0.15, 0.12].map((p, i) => ({ race_id: rid, umaban: String(i + 1), horse_name: "合成" + (i + 1),
    "平均_勝率": String(p), "調教補正前_勝率": String(i === 0 ? p - 0.03 : i === 1 ? p + 0.03 : p) }));
  state.races.set(rid, rows);
  // ① 調教の表(調教_<日>.csv)が無い: 補正のある馬だけの表になり、止まらない
  state.training.delete(rid);
  const h1 = trainingCard(rid, rows);
  assert.ok(h1.includes("合成1") && h1.includes("合成4"), "調教の表が無くても補正の列を出す");
  // ② 調教の表に一部の馬だけ: 表に無い馬も補正の列で出る
  state.training.set(rid, new Map([[1, { "馬番": "1", "調教区分": "坂路", race_id: rid }]]));
  const h2 = trainingCard(rid, rows);
  assert.ok(h2.includes("合成1") && h2.includes("合成3"), "調教の表に無い馬も出す");
  // ③ 補正が無く調教の表も無い: 欄を出さない
  state.races.set(rid, rows.map(r => ({ ...r, "調教補正前_勝率": r["平均_勝率"] })));
  state.training.delete(rid);
  assert.equal(trainingCard(rid, state.races.get(rid)), "");
}` + ")()");
    assert.deepEqual(errors, []);
    console.log("ok training_card");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
