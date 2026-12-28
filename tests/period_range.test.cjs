// 特定期間の「今週」(今日までで一番新しい開催)と、予想が無い期間の案内の確かめ(合成の日付だけ)。
// 使い方: node tests/period_range.test.cjs [ローカル用の season.html]
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, "../period.html"), "utf8");
for (const [, code] of html.matchAll(/<script(?: id="[^"]*")?>([\s\S]*?)<\/script>/g)) new Function(code);
const src = html.match(/function latestMeeting[\s\S]*?(?=  function preset\()/)[0];
const { latestMeeting, emptyText } = new Function(src + "return { latestMeeting, emptyText };")();
const days = ["20201219", "20201220", "20201226", "20201227", "20210104", "20210105"];
const week = (today, d = days) => latestMeeting(d, today);
assert.deepEqual(week("20201228"), ["20201226", "20201227"]);   // 先の開催の予想が出ていても、終わった開催を選ぶ
assert.deepEqual(week("20201226"), ["20201226", "20201226"]);   // 開催中は今日まで
assert.deepEqual(week("20210106"), ["20210104", "20210105"]);   // 年をまたぐ月・火の開催
assert.deepEqual(week("20210111", ["20210109", "20210111", "20210102"]), ["20210109", "20210111"]);
assert.equal(week("20201201"), null); assert.equal(week("20201201", []), null);
const t = "20201228", texts = [emptyText("20201229", "20210103", t), emptyText("20201228", "20210103", t, true), emptyText("20201201", "20201204", t)];
assert.match(texts[0], /これから/); assert.match(texts[1], /まだありません/); assert.doesNotMatch(texts[2], /これから|まだ/);
assert.equal(new Set(texts).size, 3);
assert.match(texts[1], /「今週」で選べます/); assert.doesNotMatch(emptyText("20201228", "20210103", t, false), /今週/);
assert.ok(!html.includes("指定期間に予想CSVの日付がありません。\";$(\"#pResult\")"));
console.log("ok");
