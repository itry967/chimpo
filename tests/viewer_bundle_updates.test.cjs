const assert = require("node:assert/strict");
const { before, after, beforeEach, afterEach, test } = require("node:test");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const { chromium } = require("playwright");

const origin = "http://127.0.0.1:18773";
const today = "20180101", tomorrow = "20180102";
const header = "race_id,umaban,horse_name,平均_勝率";
const row = (date, horse) => date + "06010101,1," + horse + ",0.5";
const csv = (date, horse) => header + "\n" + row(date, horse);
function bundle(date, horse, at = "t1", content = csv(date, horse)) {
  const data = { date, kind: "main", files: [{ p: "予想.csv", c: content }] };
  return { date, kind: "main", modifiedTime: at, b64: gzipSync(JSON.stringify(data)).toString("base64") };
}

let browser, context, viewer, login;
before(async () => { browser = await chromium.launch({ channel: "msedge" }); });
after(async () => { await browser.close(); });
beforeEach(async () => {
  context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !/^\/(index\.html|predictions\.html|assets\/(css|js)\/[\w.-]+|sim\/race_sim\.js)$/.test(url.pathname)) return route.abort();
    return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
  });
  viewer = await context.newPage();
  await viewer.goto(origin + "/predictions.html");
  await viewer.evaluate(d => { jstTodayYmd = () => d; }, today);
  login = await context.newPage();
  await login.goto(origin + "/index.html");
});
afterEach(async () => { await context.close(); });

const send = (createdAt, bundles) => login.evaluate(p => saveTransfer(p), { createdAt, bundles });
const apply = () => viewer.evaluate(() => applyDriveUpdate());
const horse = date => viewer.evaluate(d => state.races.get(d + "06010101")?.[0].horse_name, date);
const stored = key => viewer.evaluate(async k => {
  const db = await openDriveTransferDb();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction("payload").objectStore("payload").get(k);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}, key);

for (const defect of ["gzip", "JSON", "内部日付"]) {
  test("① 翌日の" + defect + "が壊れても当日を更新し、翌日は控えを使う", async () => {
    const spare = bundle(tomorrow, "翌日甲");
    await send(1, [bundle(today, "当日甲"), spare]);
    assert.equal(await apply(), true);
    const replacement = bundle(today, "当日乙", "t2");
    const broken = { ...bundle(today, "当日乙"), date: tomorrow };
    if (defect === "gzip") broken.b64 = spare.b64.slice(0, 16);
    if (defect === "JSON") broken.b64 = gzipSync("{").toString("base64");
    await send(2, [broken, replacement]);
    assert.equal(await apply(), true);
    assert.deepEqual([await horse(today), await horse(tomorrow)], ["当日乙", "翌日甲"]);
    assert.deepEqual((await stored("cache")).bundles, [replacement, spare]);
  });
}

for (const [defect, invalid] of [
  ["ヘッダーのみ", header],
  ["平均_勝率なし", csv(today, "当日乙").replace("平均_勝率", "別列")],
  ["race_id混在", csv(today, "当日乙") + "\n" + row(tomorrow, "翌日乙")],
]) {
  test("② " + defect + "の予想CSVで表示・控えを置き換えない", async () => {
    const good = bundle(today, "当日甲");
    await send(1, [good]);
    assert.equal(await apply(), true);
    await send(2, [bundle(today, "", "t2", invalid)]);
    assert.equal(await apply(), false);
    assert.equal(await horse(today), "当日甲");
    assert.deepEqual((await stored("cache")).bundles, [good]);
  });
}

test("③ 遅いタブは未表示の新版も確定した控えも置き換えない", async () => {
  const fresh = bundle(today, "新版", "t2"), old = bundle(today, "旧版");
  await send(2, [fresh]);
  await send(1, [old]);
  assert.deepEqual((await stored("pending")).bundles, [fresh]);
  await send(2, [old]);
  assert.deepEqual((await stored("pending")).bundles, [fresh]);
  assert.equal(await apply(), true);
  await send(1, [old]);
  assert.equal(await stored("pending"), undefined);
  // 更新前から開いていた取得ページが古い pending を直接置いた場合。
  await viewer.evaluate(async p => {
    const db = await openDriveTransferDb();
    db.transaction("payload", "readwrite").objectStore("payload").put(p, "pending");
    db.close();
  }, { createdAt: 1, bundles: [old] });
  assert.equal(await apply(), true);
  assert.equal(await horse(today), "新版");
  assert.equal(await stored("pending"), undefined);
  assert.deepEqual((await stored("cache")).bundles, [fresh]);
});

test("③ 読み込み中に旧ページが置いた同時刻の別の組を消さない", async () => {
  const first = bundle(today, "先"), second = bundle(today, "後");
  await send(1, [first]);
  await viewer.evaluate(async replacement => {
    const original = showDrivePayload;
    showDrivePayload = async (...args) => {
      const shown = await original(...args);
      const db = await openDriveTransferDb();
      db.transaction("payload", "readwrite").objectStore("payload").put(replacement, "pending");
      db.close();
      return shown;
    };
    try { await consumeDriveTransfer(); } finally { showDrivePayload = original; }
  }, { createdAt: 1, bundles: [second] });
  assert.deepEqual((await stored("pending")).bundles, [second]);
  assert.equal(await apply(), true);
  assert.equal(await horse(today), "後");
  assert.deepEqual((await stored("cache")).bundles, [second]);
});

test("④ 同じ本体に別タブが追加したオッズを日別の控えに残す", async () => {
  const result = await login.evaluate(async d => {
    const main = { modifiedTime: "t1", size: 1, b64: "YQ==" };
    const odds = { modifiedTime: "t2", size: 1, b64: "Yg==" };
    const save = day => saveBundleCache("synthetic", { days: { [d]: day } }, [d]);
    await save({ main, odds });
    const merged = await save({ main });
    const cached = await loadBundleCache("synthetic");
    const removed = await saveBundleCache("synthetic", { days: { [d]: { main } } }, [d], cached.days);
    await save({ main, odds });
    const changed = await save({ main: { ...main, size: 2, b64: "YWE=" } });
    return [merged[d].odds?.b64, cached.days[d].odds?.b64, Object.keys(removed[d]), Object.keys(changed[d])];
  }, today);
  assert.deepEqual(result, ["Yg==", "Yg==", ["main"], ["main"]]);
});

test("⑤ 時刻が同じでサイズだけ変わると自動更新し、表示後は繰り返さない", async () => {
  const old = bundle(today, "旧"), fresh = bundle(today, "新しい合成馬");
  const bytes = b => Buffer.from(b.b64, "base64").length;
  assert.notEqual(bytes(old), bytes(fresh));
  await send(1, [old]);
  assert.equal(await apply(), true);
  const check = size => login.evaluate(async ({date, size, remoteSize}) => {
    useSession = () => true;
    loadDateFolders = async () => { dateFolders = [{ name: date }]; };
    jstToday = () => date;
    listDayBundles = async () => ({ main: { modifiedTime: "t1", size: String(remoteSize) } });
    loadBundleCache = async () => ({ days: { [date]: { main: { modifiedTime: "t1", size, b64: "YQ==" } } } });
    return checkForUpdate();
  }, { date: today, size, remoteSize: bytes(fresh) });
  const requests = c => viewer.evaluate(c => {
    let count = 0;
    const original = startBackgroundFrame;
    startBackgroundFrame = () => { count++; };
    try { handleDriveCheck(c); } finally { startBackgroundFrame = original; }
    return count;
  }, c);
  const staleCache = await check(bytes(old)), freshCache = await check(bytes(fresh));
  assert.deepEqual([staleCache.result, freshCache.result], ["update", "none"]);
  assert.deepEqual([await requests(staleCache), await requests(freshCache)], [1, 1]);
  await send(2, [fresh]);
  assert.equal(await apply(), true);
  assert.deepEqual([await requests(staleCache), await requests(freshCache)], [0, 0]);
});
