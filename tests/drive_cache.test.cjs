// 取得したデータの控えの入れ替え・別のタブとの版の食い違い・返還の精算・race_id の形・WIN5 の取り下げ・全10場のリンク(12/29)。合成データだけ。
const assert = require("node:assert/strict");
const path = require("node:path");
const zlib = require("node:zlib");
const { chromium } = require("playwright");

const DAY = "20180101", RID = "2018010106010101";
const pack = (kind, name, csv, generation, at, date = DAY) => ({ date, kind, modifiedTime: at,
  b64: zlib.gzipSync(JSON.stringify({ date, kind, generation, files: [{ p: name, c: csv }] })).toString("base64") });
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
    // 端末への控えの保存だけ失敗: Drive に更新があると言われても、画面がもうその版なら取り直さない
    const askedNew = have => page.evaluate(([d, have]) => {
      const real = startBackgroundFrame; let n = 0; startBackgroundFrame = () => { n++; };
      handleDriveCheck({ result: "update", date: d, categories: [], raceDay: true, have }); startBackgroundFrame = real; return n;
    }, [DAY, have]);
    assert.deepEqual([await askedNew({ main: "t1", odds: "t1" }), await askedNew({ main: "t2", odds: "t1" }), await askedNew(undefined)], [0, 1, 1]);
    // まとめファイルをまだ読めていない画面: 空か前の形の控えなら読み直す。手で入れた CSV だけなら触らない
    assert.deepEqual(await page.evaluate(d => { const p = previousBundles, l = state.loaded, r = state.races, have = { main: "t1" }; previousBundles = new Map();
      state.loaded = new Map(); const byHand = driveViewStale(d, have); state.loaded = new Map([["x", "y"]]); const old = driveViewStale(d, have);
      state.loaded = new Map(); state.races = new Map(); const none = driveViewStale(d, have); previousBundles = p; state.loaded = l; state.races = r; return [byHand, old, none]; }, DAY), [false, true, true]);
    const asked = have => page.evaluate(([d, have]) => {
      const real = startBackgroundFrame; let n = 0; startBackgroundFrame = () => { n++; };
      handleDriveCheck({ result: "none", date: d, categories: [], raceDay: true, have }); startBackgroundFrame = real; return n;
    }, [DAY, have]);
    assert.deepEqual([await asked({ main: "t1", odds: "t1" }), await asked({ main: "t2", odds: "t2" }), await asked(undefined)], [0, 1, 0]);
    await put([main("合成丙", B, "t2"), odds(B, "t2")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    assert.deepEqual([await horse(), ...await kept()], ["合成丙", false, "t2,t2"]);

    // 先に取得を始めたタブがあとから終わっても、新しい控えを古い版に戻さない
    await page.evaluate(async bundles => { const db = await openDriveTransferDb();
      await new Promise(done => { const tx = db.transaction("payload", "readwrite"); tx.objectStore("payload").put({ createdAt: 1, bundles }, "pending"); tx.oncomplete = done; }); db.close(); }, [main("合成甲", A, "t1"), odds(A, "t1")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    assert.deepEqual(await kept(), [false, "t2,t2"]);

    // 過去の1日だけ本体とオッズの版が違う: その日は控えの分のまま、今日の更新は反映する。控えにも正しい組だけを残す
    const DAY0 = "20171231", RID0 = "2017123106010101", past = (horse, gen, at) => pack("main", "予想.csv", `race_id,umaban,horse_name,平均_勝率,平均_3着内\n${RID0},1,${horse},0.6,0.8\n${RID0},2,合成乙,0.4,0.7\n`, gen, at, DAY0);
    const pastOdds = (gen, at) => pack("odds", "x.csv", "a,b\n1,2\n", gen, at, DAY0), horse0 = () => page.evaluate(rid => state.races.get(rid)?.[0].horse_name ?? null, RID0);
    await put([past("昔甲", A, "p1"), pastOdds(A, "p1"), main("合成丙", B, "t2"), odds(B, "t2")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    await put([past("昔乙", B, "p2"), pastOdds(A, "p1"), main("合成丁", A, "t3"), odds(A, "t3")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    assert.deepEqual([await horse0(), await horse(), (await kept())[1].split(",").sort().join()], ["昔甲", "合成丁", "p1,p1,t3,t3"]);

    // 予想の CSV があるのに1レースも読めない取得は、失敗として前の控えを残す
    const broken = pack("main", "予想.csv", 'race_id,umaban,平均_勝率\nx,1,0.5\n', B, "t4");
    await put([broken, odds(B, "t4")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), false);
    assert.deepEqual([await horse(), (await kept())[1].split(",").sort().join()], ["合成丁", "p1,p1,t3,t3"]);

    // 1レースだけ予想が壊れた取得も、そのレースだけを消した控えを残さない
    const half = pack("main", "予想.csv", `race_id,umaban,horse_name,平均_勝率\n${RID},1,合成戊,0.5\n`, B, "t5"), two = JSON.parse(zlib.gunzipSync(Buffer.from(half.b64, "base64")));
    two.files.push({ p: "予想_x.csv", c: "race_id,umaban,平均_勝率\n2018,1,0.5\n" }); half.b64 = zlib.gzipSync(JSON.stringify(two)).toString("base64");
    await put([half, odds(B, "t5")]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), false);
    assert.equal(await horse(), "合成丁");
    // 翌日の前日分だけ揃っていない: 今日の更新は止めない
    const DAY2 = "20180102", RID2 = "2018010206010101", next = [pack("main", "予想.csv", `race_id,umaban,horse_name,平均_勝率\n${RID2},1,明日甲,0.5\n`, A, "n1", DAY2), pack("odds", "x.csv", "a,b\n1,2\n", B, "n0", DAY2)];
    await page.evaluate(d => { window.__today = jstTodayYmd; jstTodayYmd = () => d; }, DAY);
    await put([main("合成己", B, "t6"), odds(B, "t6"), ...next]);
    assert.equal(await page.evaluate(() => applyDriveUpdate()), true);
    assert.deepEqual([await horse(), (await kept())[1]], ["合成己", "t6,t6"]);
    await page.evaluate(() => { jstTodayYmd = window.__today; });

    // 買ったあとに取消になった馬券: 返還が決まったら、購入額と払戻の両方に入れる。決まる前は数えない
    const bought = () => page.evaluate(([rid, day]) => {
      state.races.get(rid)[1]["オッズで取消"] = "1";
      boughtOf(day).splice(0, 99, { rid, kind: "単勝", t: ["2"], amount: 100 });
      state.dayPage = day; renderDayPage(day);
      return document.getElementById("main").innerHTML;
    }, [RID, DAY]);
    const waiting = await bought();
    assert.doesNotMatch(waiting, /総回収額\(1レース/); assert.match(waiting, /100円<\/div><div class="l">総投資金額\(1点・1レース\)/);   // 返還が決まるまでは、購入額に入れて結果待ち
    const review = () => page.evaluate(rid => { const x = reviewHits(rid, [{ kind: "単勝", t: ["2"], amount: 100 }]); return [x.cost, x.back, x.pending]; }, RID);
    assert.deepEqual(await review(), [0, 0, 1]);   // 返還が決まるまでは精算待ち
    await page.evaluate(rid => state.pays.set(rid, [{ 券種: "単勝", 組み合わせ: "1", 払戻金: "150", 精算区分: "的中", 返還馬番: "2" }]), RID);
    assert.match(await bought(), /総回収額\(1レース。収支 \+0円/);
    assert.deepEqual(await review(), [100, 100, 0]);   // レース回顧も日別ページと同じ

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
    // ログイン側の控え: 別のタブが別の日を入れていたら両方残す。同じ日は新しい版の組を残す
    const login = require("node:fs").readFileSync(path.join(__dirname, "../assets/js/login.js"), "utf8").replace(/\r\n/g, "\n");
    const merge = new Function("keepDateOnDevice", login.match(/function mergeBundleDays[\s\S]*?\n}\n/)[0] + "return mergeBundleDays;")(d => d !== "old");
    const day = at => ({ main: { b64: "x", modifiedTime: at }, odds: { b64: "x", modifiedTime: at } });
    assert.deepEqual(merge({ a: day("2") }, { a: day("1"), b: day("1"), old: day("1"), blob: { main: { blob: 1 } } }, ["a"]), { a: day("2"), b: day("1") });
    const mine = day("2"), size = day("2"); mine.main.size = 1; size.main.size = 2;
    assert.equal(merge({ a: mine }, { a: size }, ["a"]).a.main.size, 1);   // 時刻が同じなら、いま取った方
    assert.deepEqual(merge({ a: day("1"), b: day("1") }, { a: day("2"), b: day("2") }, ["a"]), { a: day("2"), b: day("2") });
    assert.deepEqual(errors, []);
    console.log("控えの入れ替え・版の食い違い・返還・race_id・WIN5・10場のリンク: 成功");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
