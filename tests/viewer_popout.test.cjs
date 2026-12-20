const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const serveViewer = route => {
      const { pathname } = new URL(route.request().url());
      if (!/^\/(predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({path: path.join(__dirname, "..", pathname)});
    };
    await page.context().route("**/*", serveViewer);
    await page.goto("http://127.0.0.1:18771/predictions.html");
    const seed = () => {
      document.getElementById("app").hidden = false;
      for (const n of ["01","02"]) {
        const rid = "20180101060101" + n;
        state.races.set(rid, [1,2,3].map(i => ({race_id:rid, umaban:String(i), horse_name:"合成馬"+n+i, "平均_勝率":"0.3", "平均_3着内":"0.6"})));
      }
      state.current = "2018010106010101";
      state.level = new Map([[state.current, {"メンバー":"65"}]]);
      state.results.set(state.current, [{"馬番":"1","着順":"1","馬名":"合成馬011"}]);
      renderRace(state.current);
    };
    await page.evaluate(seed);
    const touch = await browser.newPage({hasTouch:true, viewport:{width:1024, height:768}});
    await touch.route("**/*", serveViewer);
    await touch.goto(page.url());
    await touch.evaluate(seed);
    assert.equal(await touch.locator(".pop-btn:visible").count(), 0);
    await touch.close();
    const pop = async (name, host = page) => {
      const next = page.context().waitForEvent("page", {timeout:4000});
      await host.locator(".pop-btn[title^='" + name + "を']").click();
      const w = await next;
      w.setDefaultTimeout(3000);
      w.on("pageerror", e => errors.push(e.message));
      return w;
    };
    assert.equal(await page.locator("#main > .card:first-child .pop-btn").count(), 0);
    await page.setViewportSize({width: 760, height: 800});
    assert.equal(await page.locator(".pop-btn:visible").count(), 0);
    await page.setViewportSize({width: 1280, height: 800});
    const horses = await pop("出走馬"), review = await pop("レース回顧");
    const level = await pop("レースレベル", review);
    assert.equal(await page.locator(".pop-slot").count(), 2);
    const mark = 'select.mark[data-uma="1"]';
    await horses.locator(mark).selectOption("◎");
    assert.equal(await page.locator(".viz-card " + mark).inputValue(), "◎");
    await page.locator(".viz-card " + mark).selectOption("▲");
    assert.equal(await horses.locator(mark).inputValue(), "▲");
    assert.equal(await review.locator('td.rvmark[data-u="1"]').textContent(), "▲");
    const calc = await pop("買い目を入れて計算");
    await calc.locator('.calcBox[data-i="1"][data-u="1"]').click();
    await calc.locator('.calcBox[data-i="2"][data-u="2"]').click();
    await calc.locator("#calcAdd").click();
    assert.equal(await page.locator(".basket-card input.amt").count(), 1);
    const mine = await pop("My予想");
    const input = mine.locator("input[type=number]").first();
    await input.fill("2");
    assert.equal(await page.evaluate(() => raceInputActive()), true);
    await page.evaluate(async () => {
      state.races.get(state.current)[0].horse_name = "更新馬";
      state.renderPending = true;
      await loadFiles([], true);
    });
    assert.equal(await input.inputValue(), "2");
    assert.match(await horses.locator("body").innerText(), /更新馬/);
    assert.equal(await page.evaluate(() => state.renderPending), true);
    await input.blur();
    await page.evaluate(() => loadFiles([], true));
    assert.equal(await page.evaluate(() => state.renderPending), false);
    assert.equal(await input.inputValue(), "2");
    await page.evaluate(() => renderRace(state.current = "2018010106010102"));
    assert.match(await horses.title(), /出走馬 — 中山 2R/);
    assert.match(await horses.locator("body").innerText(), /合成馬021/);
    for (const w of [review,level]) assert.match(await w.locator("main").innerText(), /まだ出ていません/);
    await page.evaluate(() => renderRace(state.current = "2018010106010101"));
    assert.match(await level.locator("main").innerText(), /65/);
    await page.locator(".pop-slot").filter({hasText:"出走馬"}).getByText("戻す").click();
    assert.equal(await page.locator("tr.horse " + mark).inputValue(), "▲");
    await review.close();
    await page.waitForSelector(".review .pop-slot");
    await page.reload();
    await Promise.all([level,calc,mine,horses].map(w => w.isClosed() || w.waitForEvent("close",{timeout:3000})));
    assert.deepEqual(errors, []);
    console.log("ホップアウト成功");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });