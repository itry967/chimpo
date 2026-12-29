// 取得したデータの控えの入れ替え・別のタブとの版の食い違い・返還の精算・race_id の形・WIN5 の取り下げ・全10場のリンク(12/29)。合成データだけ。
const assert = require("node:assert/strict");
const path = require("node:path");
const zlib = require("node:zlib");
const { chromium } = require("playwright");

const DAY = "20180101", RID = "2018010106010101";
const pack = (kind, name, csv, generation, at) => ({ date: DAY, kind, modifiedTime: at,
  b64: zlib.gzipSync(JSON.stringify({ date: DAY, kind, generation, files: [{ p: name, c: csv }] })).toString("base64") });
const main = (horse, gen, at) => pack("main", "予想.csv", `race_id,umaban,horse_name,平均_勝率,平均_3着内\n${RID},1,${horse},0.6,0.8\n${RID},2,合成乙,0.4,0.7\n`, gen, at);
const odds = (gen, at) => pack("odds", "x.csv", "a,b\n1,2\n", gen, at);
const A = "a".repeat(64), B = "b".repeat(64);

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url());
      if (!/^\/(predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({ path: path.join(__dirname, "..", pathname) });
    });
    const put = bundles => page.evaluate(async bundles => {
      const db = await openDriveTransferDb();
      await new Promise(done => { const tx = db.transaction("payload", "readwrite"); tx.objectStore("payload").put({ createdAt: Date.now() + Math.random(), bundles }, "pending"); tx.oncomplete = done; });
      db.close();
    }, bundles);
    const kept = () => page.evaluate(async () => {
      const db = await openDriveTransferDb(), get = k => new Promise(done => { const r = db.transaction("payload").objectStore("payload").get(k); r.onsuccess = () => done(r.result); });
      const out = [await get("pending"), await get("cache")]; db.close();
      return [!!out[0], out[1]?.bundles.map(b => b.modifiedTime).join() ?? null];
    });
    const horse = () => page.evaluate(rid => state.races.get(rid)?.[0].horse_name ?? null, RID);

    await page.goto("http://127.0.0.1:18772/predictions.html");
    await put([main("合成甲", A, "t1"), odds(A, "t1")]);
    assert.equal(await page.evaluate(() => consumeDriveTransfer()), true);
    assert.deepEqual([await horse(), ...await kept()], ["合成甲", false, "t1,t1"]);

    // 本体とオッズの版が違う取得: 表示中なら失敗を返し、控えは前の正しい組のまま。読み込み直しても前のデータが出る
    await put([main("合成丙", B, "t2"), odds(A, "t1")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), false);
    assert.deepEqual([await horse(), ...await kept()], ["合成甲", false, "t1,t1"]);
    await put([main("合成丙", B, "t2"), odds(A, "t1")]);
    await page.reload();
    await page.waitForFunction(rid => state.races.has(rid), RID);
    await page.waitForFunction(() => /前のデータを表示しています/.test(document.getElementById("status").textContent));
    assert.deepEqual([await horse(), ...await kept()], ["合成甲", false, "t1,t1"]);

    // 別のタブが控えだけ新しくした: この画面の版と比べて読み直す。同じ版なら何もしない
    const stale = have => page.evaluate(([d, h]) => driveViewStale(d, h), [DAY, have]);
    assert.equal(await stale({ main: "t1", odds: "t1" }), false);
    assert.equal(await stale({ main: "t2", odds: "t2" }), true);
    const asked = have => page.evaluate(([d, have]) => {
      const real = startBackgroundFrame; let n = 0; startBackgroundFrame = () => { n++; };
      handleDriveCheck({ result: "none", date: d, categories: [], raceDay: true, have }); startBackgroundFrame = real; return n;
    }, [DAY, have]);
    assert.deepEqual([await asked({ main: "t1", odds: "t1" }), await asked({ main: "t2", odds: "t2" }), await asked(undefined)], [0, 1, 0]);
    await put([main("合成丙", B, "t2"), odds(B, "t2")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    assert.deepEqual([await horse(), ...await kept()], ["合成丙", false, "t2,t2"]);

    // 買ったあとに取消になった馬券: 返還が決まったら、購入額と払戻の両方に入れる。決まる前は数えない
    const bought = () => page.evaluate(([rid, day]) => {
      state.races.get(rid)[1]["オッズで取消"] = "1";
      boughtOf(day).splice(0, 99, { rid, kind: "単勝", t: ["2"], amount: 100 });
      state.dayPage = day; renderDayPage(day);
      return document.getElementById("main").innerHTML;
    }, [RID, DAY]);
    assert.doesNotMatch(await bought(), /総回収額\(1レース/);
    await page.evaluate(rid => state.pays.set(rid, [{ 券種: "単勝", 組み合わせ: "1", 払戻金: "150", 精算区分: "的中", 返還馬番: "2" }]), RID);
    assert.match(await bought(), /総回収額\(1レース。収支 \+0円/);

    // race_id が16桁の数字でない CSV は読まない / 消す対象に WIN5 が入る / 10場のリンク(新潟の直線は出さない)
    assert.equal(await page.evaluate(async () => {
      const n = state.races.size;
      await loadFiles([[new File(['race_id,umaban,平均_勝率\n"2018"" onclick=""x",1,0.5\n'], "予想.csv"), "予想.csv", null]], true);
      return state.races.size - n;
    }), 0);
    assert.equal(await page.evaluate(() => { state.win5 = new Map([["d", []]]); state.win5snap = new Map([["d", new Map()]]); resetTables(); return state.win5.size + state.win5snap.size; }), 0);
    assert.deepEqual(await page.evaluate(() => ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"].map(j => {
      const rid = `20180101${j}010101`; state.info.set(rid, { 芝ダ: "芝", 距離: j === "05" || j === "09" ? "1400" : "1200" }); return !!raceSimLinks(rid, false);
    })), Array(10).fill(true));
    assert.equal(await page.evaluate(() => { const rid = "2018010104010101"; state.info.set(rid, { 芝ダ: "芝", 距離: "1000" }); return raceSimLinks(rid, false); }), "");
    assert.deepEqual(errors, []);
    console.log("控えの入れ替え・版の食い違い・返還・race_id・WIN5・10場のリンク: 成功");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
