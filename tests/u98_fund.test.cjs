// U98(予想1位の確度が低いレースの 600円以上は見送り)が資金配分・見送り推奨で効くこと、推奨買い目の欄の開閉の鍵、
// 表の混戦の目盛り(100段階)を、合成のレースで確かめる(12/23)。実行: node tests/u98_fund.test.cjs(playwright と Edge が要る)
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
    await page.goto("http://127.0.0.1:18772/predictions.html");
    await page.waitForFunction(() => typeof state !== "undefined" && typeof fundPlan === "function");
    const out = await page.evaluate(() => {
      const date = "20180101", A = "2018010106010101", B = "2018010106010102";
      const horses = (rid, time) => [0.30, 0.20, 0.15, 0.12, 0.09, 0.07, 0.05, 0.02].map((p, i) => ({
        race_id: rid, umaban: String(i + 1), horse_name: "合成" + (i + 1), hasso_time: time, "平均_勝率": String(p),
        "自信の段階": "8", "自信の上位%(平均)": "20", "混戦の段階": "4", "混戦の上位%": "62", "単勝オッズ": String((0.8 / p).toFixed(1))}));
      const plan = (rid, skip) => [["〜500円", "単勝", "単勝 1", "1", "1", "500", "90"], ["600〜1000円", "単勝", "単勝 1", "1", "1", "1000", "95"],
        ["1100〜3000円", "単勝", "単勝 1", "1", "1", "3000", "96"]].flatMap(([t, k, how, buy, n, unit, honest]) => {
        if (skip && t !== "〜500円") return ["おすすめ", "組み合わせ"].map(kind => ({ "種類": kind, "分け": kind, "予算": t, "券種": "見送り", "買い方": "見送り",
          "買い目": "(見送り: 予想1位の予想の確度が低いレース)", "点数": "0", "1点の金額": "0", "合計": "0", "根拠": "見送り: 合成(U98)。", race_id: rid }));
        return [{ "種類": "おすすめ", "分け": "おすすめ", "予算": t, "券種": k, "買い方": how, "買い目": buy, "点数": n, "1点の金額": unit, "合計": unit,
          "過去の回収率": "90", "過去の的中率": "30", "確かめの回収率": honest, "買い目のオッズ": "2.7", race_id: rid }];
      });
      const C = "2018010106010103";
      state.races.set(A, horses(A, "1000")); state.races.set(B, horses(B, "1030")); state.races.set(C, horses(C, "1100").map(r => ({...r, "自信の段階": "2", "自信の上位%(平均)": "85"})));
      state.plans.set(A, plan(A, true)); state.plans.set(B, plan(B, false));
      const optsA = fundOptions(A);
      const r = { skip800: u98Skip(optsA, 800), choose800: fundChoose(optsA, 800), choose400: fundChoose(optsA, 400)?.name,
        skipB: u98Skip(fundOptions(B), 800) };
      // 判定の額 533円(1,600円 ÷ 3レース。600〜1000円の区分): A は見送り(U98)、B と判定待ちの C に 800円ずつ
      localStorage.removeItem("keiba-viewer:fund:" + date);
      state.fund = {};
      const f = fundOf(date); f.past = true; f.budget = 1600;
      let P = fundPlan(date);
      const a1 = P.ok.find(x => x.rid === A), b1 = P.ok.find(x => x.rid === B);
      const c1 = P.ok.find(x => x.rid === C);
      r.judge = { aBuy: a1.autoBuy, aWhy: a1.autoWhy, bAmount: b1.amount, bTier: b1.opt?.name, cWait: c1.wait, cAmount: c1.amount, cSpent: c1.spent };
      r.estU98 = />1位の確度が低い<\/span>/.test(renderFund(date, rid => rid));
      r.skipJudgeA = skipJudge(date)(A);
      // 判定の額 333円(1,000円 ÷ 3レース。〜500円で買う)だが、B・C を手で外して A に 1,000円(見送りの区分)が配られる: 買い目なしで止まらない
      f.budget = 1000; f.picks = { [B]: false, [C]: false };
      P = fundPlan(date);
      const a2 = P.ok.find(x => x.rid === A);
      r.moved = { aBuy: a2.autoBuy, amount: a2.amount, spent: a2.spent, tickets: a2.tickets.length, u98Out: !!a2.u98Out };
      const html = renderFund(date, rid => rid);
      r.fundHtml = { u98Msg: html.includes("予想1位の予想の確度が低いレースでは見送り。買い目なし") && !/U\d{2,3}/.test(html.replace(/<[^>]*>/g, "")), mix100: html.includes("混戦<small>/100</small>") && !html.includes("混戦<small>/10</small>"),
        mixCell: /data-l="混戦" title="10段階で 4・やや堅い">38</.test(html) };
      // 推奨買い目の欄: 開閉の鍵を固定する data-fold
      state.current = A;
      r.planFold = renderPlan(A).includes('data-fold="推奨買い目と資金配分"');
      r.planSkipWithBudget = (() => { saveBudget(800); const h = renderPlan(A); saveBudget(null); return h.includes("見送り: 見送り: 合成。") && !h.includes("U98"); })();
      return r;
    });
    assert.deepEqual(errors, []);
    assert.equal(out.skip800, true, "A の 600〜1000円は見送り");
    assert.equal(out.choose800, null, "見送りの区分は下の区分で代えない");
    assert.equal(out.choose400, "〜500円");
    assert.equal(out.skipB, false);
    assert.equal(out.judge.aBuy, false);
    assert.match(out.judge.aWhy, /確度が低い/);
    assert.equal(out.judge.bAmount, 800);
    assert.equal(out.judge.bTier, "600〜1000円");
    assert.deepEqual([out.judge.cWait, out.judge.cAmount, out.judge.cSpent], [true, 800, 800], "判定待ちは配分額を取っておく");
    assert.equal(out.estU98, true, "見込みの欄は番号でなく言葉で");
    assert.equal(out.skipJudgeA.skip, true);
    assert.deepEqual(out.moved, { aBuy: true, amount: 1000, spent: 0, tickets: 0, u98Out: true });
    assert.deepEqual(out.fundHtml, { u98Msg: true, mix100: true, mixCell: true });
    assert.equal(out.planFold, true);
    assert.equal(out.planSkipWithBudget, true);
    console.log("ok u98_fund");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
