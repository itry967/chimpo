const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const dates = ["20180101", "20180102"];
    const csv = (day, horse) => "race_id,umaban,horse_name,平均_勝率,平均_3着内\n" + day + "06010101,1," + horse + ",0.3,0.6\n";
    const pack = (day, horse) => ({
      date: day, kind: "main", modifiedTime: "2018-01-01",
      b64: require("node:zlib").gzipSync(JSON.stringify({date: day, kind: "main",
        files: [{p:"予想.csv", c:csv(day, horse)}]})).toString("base64")
    });
    await page.route("**/*", route => {
      const {pathname} = new URL(route.request().url());
      if (!/^\/(predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({path:path.join(__dirname, "..", pathname)});
    });
    await page.addInitScript(() => {
      window.expansions = 0;
      window.DecompressionStream = class extends DecompressionStream {
        constructor(format) { super(format); window.expansions++; }
      };
    });
    await page.goto("http://127.0.0.1:18771/predictions.html?perf=1");
    const bundles = dates.map(d => pack(d, "合成甲"));
    await page.evaluate(async bundles => {
      sessionStorage.setItem("keiba-viewer:current", "2018010106010101");
      const db = await openDriveTransferDb();
      db.transaction("payload","readwrite").objectStore("payload").put({bundles: [...bundles].reverse()},"pending");
      db.close();
      const original = render, order = [];
      render = (...args) => { order.push([...state.races.keys()]); original(...args); };
      await consumeDriveTransfer();
      render = original;
      if (order[0].length !== 1 || order[0][0] !== "2018010106010101") throw Error("優先日が違います");
    }, bundles);
    assert.equal(await page.evaluate(() => expansions), 2);
    await page.reload();
    await page.waitForFunction(() => state.races.size === 2);
    assert.deepEqual(await page.evaluate(() => [expansions, state.current]), [0,"2018010106010101"]);
    // 保存した行が壊れた日だけ、元の gzip から読み直す。
    for (const defect of ["row","size","column","files"]) {
      await page.evaluate(async defect => {
        const db = await parsedStore("viewer-drive-parsed");
        const store = db.transaction("rows","readwrite").objectStore("rows");
        const key = JSON.stringify(["20180101","main"]);
        const req = store.get(key);
        req.onsuccess = () => {
          const {files} = req.result.value;
          if (defect === "row") files[0].rows = [null];
          if (defect === "size") delete files[0].size;
          if (defect === "column") delete files[0].rows[0].race_id;
          if (defect === "files") files.length = 0;
          store.put(req.result,key);
        };
        db.close();
      }, defect);
      await page.reload();
      await page.waitForFunction(() => state.races.size === 2);
      assert.equal(await page.evaluate(() => expansions),1,defect);
    }
    await page.evaluate(async bundles => {
      const original = render;
      const input = document.body.appendChild(document.createElement("input"));
      render = (...args) => { original(...args); input.focus(); };
      await loadBundles(bundles,false,()=>{});
      render = original;
      if (!state.renderPending) throw Error("描画保留なし");
      input.blur();
    }, bundles);
    await page.waitForFunction(() => !state.renderPending);
    assert.equal(await page.evaluate(async () => {
      const original = consumeDriveTransfer;
      const keys = ["history","times","people","training"];
      for (const key of keys) state[key] = new Map([["old",new Map()]]);
      consumeDriveTransfer = async () => {
        clearData();
        for (const key of keys) state[key].set("new",new Map());
        throw Error("更新途中");
      };
      const applied = await applyDriveUpdate();
      consumeDriveTransfer = original;
      return !applied && state.races.size === 2 && keys.every(k => state[k].has("old") && !state[k].has("new"));
    }),true);
    await page.evaluate(() => { window.expansions = 0; });
    const update = items => page.evaluate(async items => {
      await loadBundles(items, true, () => {});
      return [expansions, state.races.size, state.races.get(state.current)?.[0].horse_name];
    }, items);
    assert.deepEqual(await update(bundles), [0,2,"合成甲"]);
    await page.evaluate(() => {
      const card = document.querySelector("#main [data-pop]");
      openRacePopout(card,state.current);
      const p = [...racePopouts.values()][0];
      const input = p.doc.body.appendChild(p.doc.createElement("input"));
      input.focus();
      showRacePopout(p,card,state.current,true);
      if (!state.renderPending) throw Error("別画面の描画保留なし");
      input.blur();
    });
    await page.waitForFunction(() => !state.renderPending);
    await page.evaluate(() => closeRacePopouts());
    bundles[0] = pack(dates[0], "合成乙");
    assert.deepEqual(await update(bundles), [1,2,"合成乙"]);
    assert.deepEqual(await update(bundles.slice(1)), [1,1,"合成甲"]);
    await page.evaluate(() => {
      window.popClosed = false;
      racePopouts.set("test", {win:{close(){ window.popClosed = true; }}});
    });
    assert.deepEqual(await update([]), [1,0,undefined]);
    assert.equal(await page.evaluate(() => popClosed),true);
    assert.equal(await page.evaluate(async () => {
      const req = {};
      indexedDB.open = () => req;
      const pending = openDriveTransferDb();
      req.onblocked();
      return pending.then(() => false, () => true);
    }),true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
