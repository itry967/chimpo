
"use strict";
const JYO = {"01":"札幌","02":"函館","03":"福島","04":"新潟","05":"東京","06":"中山","07":"中京","08":"京都","09":"阪神","10":"小倉"};
const RACE_INFO = [  // レースで同じ値の列(展開・馬場)
  "仮柵", "開催日目", "連続開催の何日目", "連続開催の何週目", "仮柵を替えて何日目",
];
const BIAS = [  // 馬場傾向: [表示名, 値の列, 目安の列]
  ["この開催の内外", "この開催の内外(マイナス=内有利)", "この開催の内外の目安"],
  ["この開催の前後", "この開催の前後(マイナス=前有利)", "この開催の前後の目安"],
  ["過去の同じ週の内外", "過去の同じ週の内外(マイナス=内有利)", "過去の同じ週の内外の目安"],   // 2026-11-23 から
  ["過去の同じ週の前後", "過去の同じ週の前後(マイナス=前有利)", "過去の同じ週の前後の目安"],
  ["前の開催日の内外", "前の開催日の内外", "前の開催日の内外の目安"],
  ["前の開催日の前後", "前の開催日の前後", "前の開催日の前後の目安"]];
const PACE = [  // 展開の数字: [表示名, 値の列, 目安の列, 値の書き方]
  ["逃げ馬の数", "レースの逃げ馬の数", "逃げ馬の数の目安", v => `${Math.round(v)}頭`],
  ["逃げ・先行馬の数", "レースの逃げ・先行馬の数", "逃げ・先行馬の数の目安", v => `${Math.round(v)}頭`],
  ["ペース予想", "ペース予想(前に行く3頭の前半の速さ)", "ペース予想の目安",
   v => `前に行く3頭のテン: コースの基準より ${Math.abs(v).toFixed(1)}% ${v >= 0 ? "速い" : "遅い"}`]];
const state = { races: new Map(), combos: new Map(), plans: new Map(), odds: new Map(), oddsKind: new Map(), calc: {},
  info: new Map(), results: new Map(), pays: new Map(), review: new Map(), paceEst: new Map(), fileUpdated: new Map(), fileTime: new Map(),
  band: null, strength: null, current: null, dayPage: null, open: new Set(), training: new Map(),
  loaded: new Map() };   // Drive から読んだ CSV: パス → 更新日時|サイズ(次の更新で変わったものだけ読むため)

// 読んだデータを空にする(見ているレースと開いている行はそのまま)
function clearData() {
  resetTables();
  state.loaded.clear();
}

// ---------- CSV ----------
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0];
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
const num = v => (v === "" || v == null || isNaN(+v)) ? null : +v;
const pct = (v, d = 1) => v == null ? "" : (v * 100).toFixed(d) + "%";
const fix = (v, d = 1) => v == null ? "" : (+v).toFixed(d);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const raceKey = rid => rid;  // race_id(16桁)そのもの

// CSV の更新時刻(Drive なら modifiedTime、手元のファイルなら lastModified)を種類 × レースごとに持つ。各欄の見出しに出す
function noteFileTime(kind, rid, stamp) {
  const k = kind + ":" + rid, prev = state.fileTime.get(k);
  if (!prev || new Date(stamp) > new Date(prev)) state.fileTime.set(k, stamp);
}
function fmtStamp(stamp, withDate = false) {
  if (!stamp) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("ja-JP", {timeZone: "Asia/Tokyo", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"}).formatToParts(new Date(stamp)).map(x => [x.type, x.value]));
  return (withDate ? `${p.month}/${p.day} ` : "") + `${p.hour}:${p.minute}`;
}
function updTag(kinds, rids) {
  // 欄の見出しに付ける「更新 HH:MM」。kinds の CSV のうち一番新しい時刻(rids が複数ならその中の一番新しいもの)。日付が今日でなければ月日も
  let best = "";
  for (const rid of [].concat(rids)) for (const k of [].concat(kinds)) {
    const jyo = JYO[String(rid).slice(8, 10)];   // race_id の列が無い CSV(組み合わせ)は 年月日_場名_R数2桁R で持つ
    const t = state.fileTime.get(k + ":" + rid) ?? (jyo ? state.fileTime.get(`${k}:${rid.slice(0, 8)}_${jyo}_${rid.slice(14, 16)}R`) : null);
    if (t && (!best || new Date(t) > new Date(best))) best = t;
  }
  if (!best) return "";
  const today = fmtStamp(new Date().toISOString(), true).split(" ")[0], d = fmtStamp(best, true);
  return `<span class="sec-upd" title="この欄の CSV(${[].concat(kinds).join("・")})の更新時刻">更新 ${esc(d.startsWith(today + " ") ? d.split(" ")[1] : d)}</span>`;
}

async function readFile(file, path, modifiedTime) {
  const rows = file.rows ?? parseCSV(await file.text());
  const name = (path || file.webkitRelativePath || file.name).replace(/\\/g, "/");
  const conditionDay = name.match(/(?:^|\/)(\d{8})\/人のレーティング_条件別\.csv$/)?.[1];
  if (!rows.length && conditionDay) {
    state.peopleConditions ??= new Map();
    state.peopleConditions.set(conditionDay, []);
    return 1;
  }
  if (!rows.length) return 0;
  const cols = Object.keys(rows[0]);
  // race_id は16桁の数字だけ(画面の部品の属性にそのまま入るので、違う形の CSV は読まない12/29 Codex Rv)
  if (cols.includes("race_id") && rows.some(r => r.race_id && !/^\d{16}$/.test(r.race_id))) return 0;
  if (cols.includes("調教区分")) {   // 調教_<日>.csv(U87 調教の仕上がり。表示だけ)
    rows.forEach(r => { if (!state.training.has(r.race_id)) state.training.set(r.race_id, new Map()); state.training.get(r.race_id).set(+r["馬番"], r); });
    return rows.length;
  }
  const raceFolder = name.match(/(?:^|\/)([^/]+_\d{2}R)\/[^/]*_(\d{8})_[^/]+$/);
  const stamp = modifiedTime || (file.lastModified ? new Date(file.lastModified).toISOString() : "");
  const kindName = (name.split("/").pop().match(/^([^_]+)_/) || [])[1];   // 予想・推奨買い目・オッズ・組み合わせ・結果・払戻・回顧
  if (stamp && kindName && rows[0].race_id) noteFileTime(kindName, String(rows[0].race_id), stamp);
  else if (stamp && kindName && raceFolder) noteFileTime(kindName, raceFolder[2] + "_" + raceFolder[1], stamp);   // 組み合わせ(race_id の列が無い)
  if (raceFolder) {
    if (stamp) {
      const folderKey = raceFolder[2] + "_" + raceFolder[1];   // 日付も入れる(同じ場・R が別の日にもあるため)
      const prev = state.fileUpdated.get(folderKey);
      if (!prev || new Date(stamp) > new Date(prev)) state.fileUpdated.set(folderKey, stamp);
    }
  }
  if (cols.includes("テーマ") && cols.includes("更新") && cols.length === 2) {   // 見た目.csv(ヘッダの飾り。12/20)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day || !rows.length) return 0;
    state.decor = state.decor || new Map();
    state.decor.set(day, { theme: rows[0]["テーマ"], at: rows[0]["更新"] || "" });
    paintDecor();
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("順") && cols.includes("中止") && cols.includes("キャリーオーバー")) {   // WIN5.csv(WIN5 の対象レース。12/23)
    const day = String(rows[0].race_id).slice(0, 8);
    state.win5 = state.win5 || new Map();
    state.win5.set(day, rows.slice().sort((a, b) => num(a["順"]) - num(b["順"])));
    return 1;
  }
  if (cols.includes("締切前の時刻") && cols.includes("平均_勝率") && cols.includes("race_id")) {   // WIN5_締切時の予想.csv(締切の時点の勝率。12/23)
    const day = String(rows[0].race_id).slice(0, 8), m = new Map();
    rows.forEach(r => { const k = String(r.race_id); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    state.win5snap = state.win5snap || new Map();
    state.win5snap.set(day, m);
    return 1;
  }
  // (WIN5 の読み込みここまで)
  if (cols.includes("race_id") && cols.includes("想定_良") && cols.includes("予報どおりなら")) {   // レースごとの馬場の想定.csv(U106。12/20)
    state.goingRace = state.goingRace || new Map();
    for (const r of rows) state.goingRace.set(r.race_id, r);
    return 1;
  }
  if (cols.includes("確率_良") && cols.includes("想定") && cols.includes("jyo_cd")) {   // 想定の馬場状態.csv(B。2026-12-20)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.goingEst = state.goingEst || new Map();
    state.goingEst.set(day, rows);
    return 1;
  }
  if (cols.includes("馬場状態") && cols.includes("内外") && cols.includes("レース数") && !cols.includes("開催日目")) {   // 馬場状態ごとの傾向.csv(V4。2026-11-28)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.stateBias = state.stateBias || new Map();
    state.stateBias.set(day, rows);
    return 1;
  }
  if (cols.includes("時計_例年同開催") && cols.includes("芝ダ")) {   // 時計の比べ.csv(V3。2026-11-28)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.clockCmp = state.clockCmp || new Map();
    state.clockCmp.set(day, rows);
    return 1;
  }
  if (cols.includes("含水率_例年同開催") && cols.includes("芝ダ")) {   // 馬場の比べ.csv(V2。2026-11-28)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.babaCmp = state.babaCmp || new Map();
    state.babaCmp.set(day, rows);
    return 1;
  }
  if (["区分", "コード", "場", "芝ダ", "距離", "値", "走数"].every(c => cols.includes(c))) {
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.peopleConditions ??= new Map();
    state.peopleConditions.set(day, rows);
    return 1;
  }
  if (cols.includes("区分") && cols.includes("コード") && cols.includes("3年")) {   // 人のレーティング.csv(騎手・調教師・馬主。2026-11-28)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.people = state.people || new Map();
    state.people.set(day, rows);
    return 1;
  }
  if (cols.includes("開催日目") && cols.includes("内外") && cols.includes("jyo_cd")) {   // 馬場傾向の推移.csv(この開催の日ごとの実績。11/23)
    const day = (name.match(/(\d{8})\/[^/]+$/) || [])[1];
    if (!day) return 0;
    state.blockBias = state.blockBias || new Map();
    state.blockBias.set(day, rows);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("メンバーの指数") && cols.includes("タイムの指数")) {   // レースレベル_….csv(その4。12/20)
    state.level = state.level || new Map();
    for (const r of rows) state.level.set(r.race_id, r);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("予想走行距離")) {   // 予想走行距離_….csv(予想の隊列で3Dシミュと同じ計算。12/20)
    state.predTravel = state.predTravel || new Map();
    state.predTravel.set(rows[0].race_id, new Map(rows.map(r => [String(+r.umaban), num(r["予想走行距離"])])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("推定走行距離")) {   // 走行距離_….csv(その3。レース再現と同じ計算の推定走行距離。12/20)
    state.travel = state.travel || new Map();
    state.travel.set(rows[0].race_id, new Map(rows.map(r => [String(+r.umaban), num(r["推定走行距離"])])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("きっかけ") && cols.includes("時刻")) {   // 予想の履歴_….csv(作り直しの時刻ときっかけ。12/20)
    state.history = state.history || new Map();
    state.history.set(rows[0].race_id, rows);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("馬場抜き_勝率")) {   // 馬場抜き_….csv(V6。馬場傾向をふだんに置き換えた予想。2026-11-28)
    state.nobias = state.nobias || new Map();
    state.nobias.set(rows[0].race_id, new Map(rows.map(r => [String(+r.umaban), r])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("秒差_下") && cols.includes("秒差_上")) {   // タイム_….csv(U69 の走破タイムの予想と幅。2026-11-28)
    const pre = /(^|\/)タイム前_/.test(name);   // 馬体重が出る前の版(タイム前_….csv)
    if (pre) { state.timesPre = state.timesPre || new Map(); }
    else state.times = state.times || new Map();
    (pre ? state.timesPre : state.times).set(rows[0].race_id, new Map(rows.map(r => [String(+r.umaban), { s: num(r["予想秒差"]), lo: num(r["秒差_下"]), hi: num(r["秒差_上"]),
      t: num(r["予想タイム"]), tl: num(r["タイム_下"]), th: num(r["タイム_上"]) }])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("毛色") && cols.includes("騎手_前に行く度合い")) {   // 展開図_….csv(展開予想図の枠・毛色・出遅れ率・騎手の傾向。表示だけ。12/26)
    const rid = rows[0].race_id;
    if (!rid || rows.some(r => r.race_id !== rid)) return 0;
    state.formation = state.formation || new Map();
    state.formation.set(rid, new Map(rows.map(r => [String(+r.umaban), r])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("項目") && cols.includes("区分") && cols.includes("血統の値")) {   // 適性_….csv(芝ダ・距離・競馬場・馬場の適性。表示だけ)
    const rid = rows[0].race_id;
    if (!rid || rows.some(r => r.race_id !== rid)) return 0;
    const m = new Map();
    for (const r of rows) { const k = String(+r.umaban); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    state.aptitude = state.aptitude || new Map();
    state.aptitude.set(rid, m);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("JRA風_前日まで")) {   // レーティング_….csv(JRA風。地方の走りからの値は 12/13 から)
    const rid = rows[0].race_id;
    if (!rid || rows.some(r => r.race_id !== rid)) return 0;
    state.jraRate = state.jraRate || new Map();
    state.jraRate.set(rid, new Map(rows.map(r => [String(+r.umaban), r])));
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("平均_勝率")) {
    const rid = rows[0].race_id;
    if (rows.some(r => r.race_id !== rid)) return 0;   // 複数のレースが入った CSV(昔の形)は読まない
    state.races.set(rid, rows);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("レースの状態")) {      // レース情報.csv(行はレース)
    for (const r of rows) state.info.set(r.race_id, r);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("着順") && cols.includes("走破タイム")) {   // 結果
    state.results.set(rows[0].race_id, rows);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("前半_残り600まで")) {      // 各馬のペースの推測(11/30)
    state.paceEst.set(rows[0].race_id, rows);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("ペース") && cols.includes("ラップ")) {      // 回顧(ラップと基準)
    state.review.set(rows[0].race_id, rows[0]);
    return 1;
  }
  if (cols.includes("race_id") && cols.includes("払戻金") && cols.includes("券種")) {      // 払戻
    state.pays.set(rows[0].race_id, rows);
    return 1;
  }
  if (cols.includes("券種") && cols.includes("組") && cols.includes("オッズ") && cols.includes("race_id")) {
    // 全券種・全組のオッズ(オッズ フォルダ)
    const m = new Map(rows.map(r => [ticketKey(r["券種"], String(r["組"]).split("-")), num(r["オッズ"])]));
    state.odds.set(rows[0].race_id, m);
    state.oddsKind.set(rows[0].race_id, rows[0]["オッズの種類"] || "");
    return 1;
  }
  if (cols.includes("予算") && cols.includes("買い目") && cols.includes("race_id")) {
    state.plans.set(rows[0].race_id, rows);
    return 1;
  }
  if (cols.includes("券種") && cols.includes("組番")) {
    state.combos.set(name.split("/").pop(), rows);
    return 1;
  }
  // 自信の区分ごとの回収率.csv。昔の形の「自信_モデル別.csv」(レースごとの行で race_id があり、回収率の列が無い)は読まない
  if (cols.includes("自信の区分") && cols.includes("モデル") && !cols.includes("race_id") && cols.some(c => c.endsWith("_回収率"))) {
    state.band = rows; return 1;
  }
  // モデルの得意・苦手.csv(検証期間の予想を条件で分けた表。回収率のモーダルに出す)
  if (cols.includes("種類") && cols.includes("他の4本との差") && cols.includes("モデル")) {
    state.strength = rows; return 1;
  }
  return 0;
}

// 読むフォルダ: 日付のフォルダと、その中の R ごとのフォルダ(場名_R数2桁、例: 東京_06R)だけ(bk などは読まない)。
// 昔の形の CSV の置き場(オッズ・組み合わせ…)も読む
const SUBDIRS = new Set(["オッズ", "組み合わせ", "推奨買い目", "結果", "払戻", "回顧", "各馬のペース"]);
const wantDir = name => /^\d{8}$/.test(name) || /^.+_\d{2}R$/.test(name) || SUBDIRS.has(name);
async function walk(entry, out, path = "", top = true) {
  if (entry.isFile) {
    if (entry.name.toLowerCase().endsWith(".csv")) out.push(await new Promise((res, rej) => entry.file(f => res([f, path + entry.name]), rej)));
  } else if (entry.isDirectory) {
    if (!top && !wantDir(entry.name)) return;
    const reader = entry.createReader();
    let batch;
    do {
      batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      for (const e of batch) await walk(e, out, path + entry.name + "/", false);
    } while (batch.length);
  }
}

// 解析形式を変えたら版を上げる。元データの保存とは別の、失ってもよいキャッシュ。
const parsedVersion = 1;
async function parsedStore(name) {
  try {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, parsedVersion);
      req.onupgradeneeded = () => {
        if (req.result.objectStoreNames.contains("rows")) req.result.deleteObjectStore("rows");
        req.result.createObjectStore("rows");
      };
      let blocked = false;
      req.onerror = reject;
      req.onblocked = () => { blocked = true; reject(); };
      req.onsuccess = () => blocked ? req.result.close() : resolve(req.result);
    });
    db.onversionchange = () => db.close();
    return db;
  } catch { return null; }
}
async function cachedRows(db, key, sig, read, valid) {
  if (!db || !sig) return read();
  try {
    const entry = await new Promise((resolve, reject) => {
      const req = db.transaction("rows").objectStore("rows").get(key);
      req.onerror = reject;
      req.onsuccess = () => resolve(req.result);
    });
    if (entry?.version === parsedVersion && entry.sig === sig && valid(entry.value)) return entry.value;
  } catch {}
  const value = await read();
  if (value !== null) {
    try {
      const tx = db.transaction("rows", "readwrite");
      tx.onerror = e => e.preventDefault();
      const store = tx.objectStore("rows");
      if (Array.isArray(value) && !value.length) store.delete(key);
      else store.put({ version: parsedVersion, sig, value }, key);
    } catch {}
  }
  return value;
}
function pruneRows(db, keys) {
  if (!db) return;
  try {
    const store = db.transaction("rows", "readwrite").objectStore("rows");
    const req = store.getAllKeys();
    req.onsuccess = () => {
      for (const key of req.result) if (!keys.has(key)) store.delete(key);
    };
  } catch {}
}
// CSV ごとに元の列名を保存し、種類によって異なる必須列の欠落も検出する。
function validRows(rows, columns) {
  return Array.isArray(columns) && columns.length > 0 && Array.isArray(rows) && rows.length > 0 &&
    rows.every(row => row && !Array.isArray(row) && columns.every(col => Object.hasOwn(row, col) && typeof row[col] === "string"));
}
// 見ていたレース・日別ページの控え。12/23 ユーザーの指示: 携帯はリロードの後も日別ページを保つ。iPhone のホーム画面のアプリは
// 開き直すと sessionStorage が消えるので、携帯の幅では sessionStorage に無いとき localStorage の控え(render で書く)を読む
function savedView(key) {
  let v = null;
  try {
    v = sessionStorage.getItem(key);
    if (v == null && window.matchMedia("(max-width: 760px)").matches) v = localStorage.getItem(key);
  } catch (e) {}
  return v;
}
function loadGroups(items, dateOf) {
  const dates = new Set(items.map(dateOf).filter(Boolean));
  let day = savedView("keiba-viewer:dayPage") || savedView("keiba-viewer:current")?.slice(0, 8);
  if (!dates.has(day)) {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "");
    const stamp = d => Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6));
    const distance = d => Math.abs(stamp(d) - stamp(today));
    day = [...dates].sort((a, b) => distance(a) - distance(b) || b.localeCompare(a))[0];
  }
  const groups = [[], []];
  for (const item of items) groups[dateOf(item) && dateOf(item) !== day ? 1 : 0].push(item);
  return items.length ? groups.filter(group => group.length) : [[]];
}
function loadTimer() {
  if (new URLSearchParams(location.search).get("perf") !== "1") return () => {};
  const start = performance.mark("viewer-start"), times = {};
  return label => {
    const end = performance.mark("viewer-" + label);
    times[label] = Math.round(performance.measure("viewer-" + label, {start: start.startTime, end: end.startTime}).duration);
    if (label === "total") console.info("viewer (ms)", times);
  };
}
const tableKeys = "races combos plans odds oddsKind info results pays secs review paceEst fileUpdated fileTime training babaCmp blockBias clockCmp decor goingEst goingRace history jraRate aptitude formation level nobias people peopleConditions predTravel stateBias times timesPre travel win5 win5snap".split(" ");
function resetTables() {
  for (const key of tableKeys) {
    state[key]?.clear();
  }
  state.band = state.strength = null;
  paintDecor();
}

async function loadFiles(list, keepView = false) {
  // 読み直しで変わったファイルが無ければ描き直さない(12/21 Codex の速さの案 ⑥。発走の表示などは別のタイマーで更新)。
  // 入力中で描き直しを見送った分があれば描く(12/21 Codex Rv)
  if (keepView && !list.length && !state.renderPending && state.races.size) return;
  for (const item of list) {
    const [f, p, modifiedTime] = Array.isArray(item) ? item : [item, null, null];
    if (f.name.toLowerCase().endsWith(".csv")) await readFile(f, p, modifiedTime);
  }
  if (state.dayPage && ![...state.races.keys()].some(id => id.startsWith(state.dayPage))) state.dayPage = null;
  if (!state.races.size) {
    state.current = null;
    state.renderPending = false;
    closeRacePopouts();
    document.getElementById("main").replaceChildren();
  }
  if (!state.races.size && !state.band) {
    document.getElementById("app").hidden = true;
    document.getElementById("drop").hidden = false;
    document.getElementById("status").textContent = "レースデータがありません。";
  }
  if (state.races.size || state.band) {
    document.getElementById("drop").hidden = true;
    document.getElementById("app").hidden = false;
    if (!state.current) {   // 再読み込みの前に見ていたレースと日別ページ(日別ページを見ていたら、その日の日別ページに戻る)
      try {
        state.current = savedView("keiba-viewer:current");
        const day = savedView("keiba-viewer:dayPage");
        if (day && !state.dayPage && sortedRaces().some(rid => rid.slice(0, 8) === day)) state.dayPage = day;
      } catch (e) {}
    }
    if (!state.races.has(state.current)) state.current = sortedRaces()[0] || null;
    if (keepView && document.activeElement?.matches(EDITING_SEL)) { state.renderPending = true; return; }   // 入力中は書き換えない(次の回に)
    state.renderPending = false;
    keepView ? render(false, true) : render();
  }
}
window.loadFiles = loadFiles;


// ---------- Drive取得ページから受け取ったCSV ----------
// index.html がGoogle認証・Drive取得を行い、IndexedDB経由でCSVを引き渡す。
function openDriveTransferDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("predictions-drive-transfer", 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("payload")) req.result.createObjectStore("payload"); };
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error("別タブで保存先を使用中です。閉じて再試行してください。"));
    };
    req.onsuccess = () => blocked ? req.result.close() : resolve(req.result);
    req.onerror = () => reject(req.error || new Error("この端末への保存の読み書きが中断されました。もう一度お試しください。"));
  });
}
let previousBundles = new Map();
let usedBundles = null;   // 直前の読み込みで実際に使ったまとめファイル(版の揃っていない日は、控えの分に差し替えたもの)
// spare: 前の控えのまとめファイル。過去の1日だけ本体とオッズの版が揃っていないときは、その日だけ控えの分を使い、ほかの日の更新は止めない(12/29 Codex Rv 3)
async function loadBundles(bundles, keepView, timer, spare = []) {
  const db = await parsedStore("viewer-drive-parsed");
  const next = new Map();
  const keyOf = b => JSON.stringify([b.date, b.kind]);
  async function unpack(b, read) {
    const key = keyOf(b);
    let sig;
    try {
      const bytes = b.blob ? await b.blob.arrayBuffer() : new TextEncoder().encode(b.b64);
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      sig = (b.modifiedTime || "") + "|" + Array.from(new Uint8Array(hash)).join(".");
    } catch {}
    const old = previousBundles.get(key);
    const parse = async () => {
      const data = await read();
      data.files = (data.files || []).map(({p, t, c}) => {
        const rows = parseCSV(c);
        return {p, t, size: c.length, rows, columns: Object.keys(rows[0] || {})};
      });
      return data;
    };
    const value = sig && old?.sig === sig ? old.value : await cachedRows(db, key, sig, parse,
      data => data?.date === b.date && data.kind === b.kind && Array.isArray(data.files) &&
        data.files.length && data.files.every(f => typeof f?.p === "string" && f.p &&
          Number.isSafeInteger(f.size) && f.size >= 0 && validRows(f.rows, f.columns)));
    // 旧版の受け渡しにもある圧縮済みの中身からバイト数を求める。
    const size = b.blob?.size ?? (b.b64.length * 3 / 4 - (b.b64.endsWith("==") ? 2 : b.b64.endsWith("=") ? 1 : 0));
    next.set(key, {sig, value, size});
    return value;
  }
  try {
    // 更新は全日分の世代を確認してから一括で反映する。
    const groups = keepView ? [bundles] : loadGroups(bundles, b => b.date);
    // 揃っていなければ更新ごと失敗にする日: 今日の分(無ければ一番新しい日)。翌日の前日分が揃わなくても、今日の更新は止めない(12/30 Codex Rv 5)
    const dates = bundles.map(b => b.date).sort(), newest = dates.includes(jstTodayYmd()) ? jstTodayYmd() : dates.at(-1), used = [], held = [];
    const forget = d => { for (const key of next.keys()) if (JSON.parse(key)[0] === d) next.delete(key); };
    for (const [i, group] of groups.entries()) {
      const bad = new Set(), files = await expandBundles(group, unpack, bad, newest);
      if (bad.has(newest)) throw new Error(BUNDLE_MISMATCH);
      used.push(...group.filter(b => !bad.has(b.date)));
      for (const d of bad) {
        forget(d); held.push(d);
        const old = spare.filter(b => b.date === d);
        try { files.push(...await expandBundles(old, unpack)); used.push(...old); } catch (e) { forget(d); }
      }
      if (keepView && next.size && next.size === previousBundles.size &&
          [...next].every(([key, entry]) => entry.sig && previousBundles.get(key)?.sig === entry.sig)) {
        usedBundles = used;
        await loadFiles([], true);
        updateRaceStatus();
        return true;
      }
      if (!i) clearData();
      await loadFiles(files.map(f => [f, f.path, f.modifiedTime]), keepView || i > 0);
      if (!i) timer("first");
      if (i + 1 < groups.length) await new Promise(resolve => setTimeout(resolve, 20));
    }
    usedBundles = used;
    if (held.length && !PERIOD_WORKER) showDriveToast(held.map(d => `${+d.slice(4, 6)}/${+d.slice(6, 8)}`).join("・") + " の分は更新が揃っていないため、前のデータのままです(その日を選んで取り直せます)", {hideAfter:10000});
    previousBundles = next;
    pruneRows(db, new Set(next.keys()));
    updateRaceStatus();
    return true;
  } finally { db?.close(); }
}

async function consumeDriveTransfer(keepView = false) {
  if (!window.indexedDB) return false;
  const timer = loadTimer();
  const db = await openDriveTransferDb();
  const store = (mode, run) => new Promise((resolve, reject) => {
    const tx = db.transaction("payload", mode), out = run(tx.objectStore("payload"));
    tx.oncomplete = () => resolve(out?.result ?? null);
    tx.onerror = () => reject(tx.error || new Error("この端末への保存の読み書きが中断されました。もう一度お試しください。"));
    tx.onabort = () => reject(tx.error || new Error("この端末への保存の読み書きが中断されました。もう一度お試しください。"));
  });
  // 取得したデータ(pending)は、正しく読めてから次回の F5 用の控え(cache)と入れ替える。読めなければ捨てて、前の控えを残す(12/29 Codex Rv)
  try {
    const pending = await store("readonly", st => st.get("pending"));
    if (!pending) return await showDrivePayload(await store("readonly", st => st.get("cache")), keepView, timer);
    // 読んでいる間に別の取得が入れ替えた分は、消したり上書きしたりしない
    const before = await store("readonly", st => st.get("cache"));
    // 端末の時計が戻ったときは、先の時刻が付いた控えを新しいとみなさない
    const newerCache = held => held?.createdAt >= pending.createdAt && held.createdAt <= Date.now();
    const settle = keep => store("readwrite", st => {
      const held = keep && st.get("cache"), now = st.get("pending");
      now.onsuccess = () => {
        const current = now.result;
        if (!current) return;
        const sameTime = current.createdAt === pending.createdAt;
        // 古い取得ページは同じミリ秒の別の組も置ける。読んだ組だけを確定・削除する。
        if (sameTime && (pending.bundles || current.bundles)) {
          if (!pending.bundles || !current.bundles || pending.bundles.length !== current.bundles.length ||
              !pending.bundles.every((b, i) => {
                const c = current.bundles[i];
                return b.date === c.date && b.kind === c.kind && b.modifiedTime === c.modifiedTime && b.b64 === c.b64;
              })) return;
        }
        if (keep && !newerCache(held.result)) {
          st.put(pending.bundles && usedBundles ? {...pending, bundles:usedBundles} : pending, "cache");
        }
        if (sameTime) st.delete("pending");
      };
    }).catch(e => console.warn("取得したデータの控えを入れ替えられませんでした:", e));
    if (newerCache(before)) {
      await settle(false);
      return await showDrivePayload(before, keepView, timer);
    }
    let shown;
    try { shown = await showDrivePayload(pending, keepView, timer, before?.bundles || []); }
    catch (error) {
      await settle(false);
      const cached = keepView ? null : await store("readonly", st => st.get("cache"));
      if (!cached || !(await showDrivePayload(cached, false, timer))) throw error;
      document.getElementById("status").textContent = "取得したデータを読み込めなかったため、前のデータを表示しています: " + (error?.message || error);
      return true;
    }
    await settle(shown);
    return shown;
  } finally { db.close(); }
}
async function showDrivePayload(payload, keepView, timer, spare) {
  if (Array.isArray(payload?.bundles)) {
    document.getElementById("status").textContent = "データを読み込み中…";
    try { return await loadBundles(payload.bundles, keepView, timer, spare); }
    finally { timer("total"); }
  }
  if (!payload?.files?.length) return false;
  document.getElementById("status").textContent = "データを読み込み中…";
  // 取得データは Drive の保存分すべて(変わらなかった分も入る)。表示中の更新(keepView)なら、前回読んだものと比べて
  // 新しく増えた・中身が変わった CSV だけを読む(CSV 1つが表の1か所を丸ごと持つので、読み直せば置き換わる)。
  // 前回あった CSV が消えていたら、消えた分を表から外すために全部を読み直す。
  previousBundles.clear();
  const pathOf = item => item.path || item.name;
  const sigOf = item => (item.generation || "") + "|" + (item.modifiedTime || "") + "|" + (item.size ?? item.blob?.size ?? "");
  const now = new Map(payload.files.map(item => [pathOf(item), sigOf(item)]));
  let items = payload.files;
  if (keepView && state.loaded.size) {
    const removed = [...state.loaded.keys()].some(k => !now.has(k));
    if (removed) clearData();
    else items = payload.files.filter(item => state.loaded.get(pathOf(item)) !== sigOf(item));
  } else {
    clearData();
  }
  state.lastLoad = { read: items.length, total: payload.files.length };
  const files = items.map(item => [new File([item.blob], item.name, {type:"text/csv"}), item.path, item.modifiedTime]);
  await loadFiles(files, keepView);
  state.loaded = now;
  updateRaceStatus();
  return true;
}
// 1日分のまとめファイル(gzip の JSON。index.html が Drive から取る。2026-11-15 から)を、CSV 1件ずつの形に戻す。
// 形は {date, kind, files: [{p: 日付のフォルダからのパス, t: CSV の更新時刻, c: CSV の中身}]}
// bad を渡すと、本体とオッズの版が揃っていない日を bad に入れて、その日の分だけを除いて返す(渡さなければエラー)
async function expandBundles(bundles, unpack = (b, read) => read(), bad = null, requiredDate = null) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("このブラウザは圧縮したデータを戻せません。iPhone は iOS 16.4 以降、または新しいブラウザでお試しください。");
  }
  const out = [], versions = new Map();
  async function expandOne(b) {
    if (!b.blob && !b.b64) return;   // 中身の無い分(前の版のキャッシュ)は飛ばす
    const data = await unpack(b, async () => {
      const text = await new Response((b.blob || new Blob([Uint8Array.from(atob(b.b64), ch => ch.charCodeAt(0))])).stream().pipeThrough(new DecompressionStream("gzip"))).text();
      return JSON.parse(text);
    });
    const date = data.date || b.date;
    if (!date || (b.date && data.date && data.date !== b.date) || (b.kind && data.kind && b.kind !== data.kind)) throw new Error("まとめファイルの日付・種類が一致しません。");
    const entries = versions.get(date) || new Map();
    const kind = data.kind || b.kind;
    if (entries.has(kind)) throw new Error("まとめファイルの種類が重複しています。");
    entries.set(kind, data.generation || null); versions.set(date, entries);
    // 予想の CSV が1つでも壊れていれば、その日は版が揃っていないのと同じに扱う(壊れたレースだけが消えた控えを残さない。12/30 Codex Rv 5)
    for (const f of data.files || []) {
      if (/(^|\/)予想[_.][^/]*$/.test(f.p)) {
        const rows = f.rows ?? parseCSV(f.c), first = rows[0];
        if (!first || !Object.hasOwn(first, "平均_勝率") || !/^\d{16}$/.test(first.race_id || "") ||
            rows.some(r => r.race_id !== first.race_id)) entries.set("broken", "broken");
      }
      out.push({ name: f.p.split("/").pop(), path: "predictions/" + date + "/" + f.p, modifiedTime: f.t, generation: data.generation || "", size: f.size ?? f.c.length, rows: f.rows });
    }
  }
  for (const b of bundles) {
    if (bad?.has(b.date)) continue;
    try { await expandOne(b); }
    catch (error) {
      if (!bad || !b.date || b.date === requiredDate) throw error;
      bad.add(b.date);
    }
  }
  for (const [date, entries] of versions) {
    if (entries.has("broken")) { if (!bad) throw new Error(BUNDLE_MISMATCH); bad.add(date); }
    else if ([...entries.values()].some(Boolean)) {
      const main = entries.get('main'), odds = entries.get('odds');
      if (!/^[0-9a-f]{64}$/.test(main || '') || main !== odds) { if (!bad) throw new Error(BUNDLE_MISMATCH); bad.add(date); }
    }
  }
  return bad?.size ? out.filter(f => !bad.has(f.path.split("/")[1])) : out;
}
const BUNDLE_MISMATCH = "予想とオッズの更新がまだ揃っていません(または予想の一部を読めません)。少し待って再取得してください。";
async function clearDriveTransferCache() {
  previousBundles.clear();
  const parsed = await parsedStore("viewer-drive-parsed");
  pruneRows(parsed, new Set());
  parsed?.close();
  if (!window.indexedDB) return;
  const db = await openDriveTransferDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("payload", "readwrite");
    const store = tx.objectStore("payload");
    store.delete("pending");
    store.delete("cache");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("この端末への保存の読み書きが中断されました。もう一度お試しください。"));
    tx.onabort = () => reject(tx.error || new Error("この端末への保存の読み書きが中断されました。もう一度お試しください。"));
  });
  db.close();
}


// ---------- 画面 ----------
const PRE = "枠順時_";     // 枠順確定の時点の値を持ち越した列の頭。モデルの列として数えない
function models(rows) {
  // 調教補正前_勝率(U64 の補正前の6モデル平均)・当日前_勝率(馬体重の版の最初の値)は比べる用の列でモデルではない(12/20 ユーザーの指摘で外した)
  return Object.keys(rows[0]).filter(c => c.endsWith("_勝率") && !c.startsWith("平均") && !c.startsWith(PRE) && !c.startsWith("調教補正前") && !c.startsWith("当日前")).map(c => c.slice(0, -3));
}
function sortedRaces() {
  return [...state.races.keys()].sort((a, b) => {
    const ra = state.races.get(a)[0], rb = state.races.get(b)[0];
    const t = r => String(r.hasso_time || "9999").padStart(4, "0");     // 9:45 は "945" なので4桁にそろえて比べる
    return (a.slice(0, 8) + t(ra) + a.slice(8)).localeCompare(b.slice(0, 8) + t(rb) + b.slice(8));
  });
}
// レースの概要(芝ダ・距離・回り・レース名・グレード・馬場)と状態。レース情報.csv が無ければ出さない
const STATUS_TONE = { "結果確定後": "gray", "馬体重発表後": "up", "枠順確定(馬体重未発表)": "", "枠順確定前": "warn", "特別登録発表後": "warn" };
// 当日の馬場傾向が予想に入っているか(2026-11-23 ユーザーの指示「馬体重確定後みたいにわかる表示を追加」)。予想 CSV の「今日のレース数」
// (同じ日・同じ競馬場・同じ芝ダで、このレースより前に結果の出たレースの数)。列が無い昔の CSV では出さない
function j2Chip(rid) {
  const r0 = state.races.get(rid)?.[0];
  if (!r0 || !("今日のレース数" in r0)) return "";
  const n = num(r0["今日のレース数"]);
  return n ? `<span class="chip up" title="当日の馬場傾向(このレースより前の同じ競馬場・芝ダの ${n}レースの結果)を予想に入れている。発走15分前に計算し直す">当日の馬場傾向 反映済(${n}R)</span>`
    : `<span class="chip gray" title="この競馬場・芝ダで、このレースより前に結果の出たレースがまだ無いので、当日の馬場傾向は入っていない">当日の馬場傾向 まだ無し</span>`;
}
function overview(rid) {
  const i = state.info.get(rid);
  if (!i) return "";
  const stage = state.races.get(rid)?.[0]?.["予想の段階"];   // 枠順確定の版か、馬体重を入れた版か
  const course = [i["芝ダ"], i["距離"] ? `${i["距離"]}m` : "", i["回り"] ? `(${i["回り"]})` : ""].join("");
  const venueName = JYO[rid.slice(8, 10)];
  const folderKey = venueName ? `${rid.slice(0, 8)}_${venueName}_${rid.slice(14, 16)}R` : "";
  const updated = state.fileUpdated.get(folderKey);
  const updatedText = updated ? new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"}).format(new Date(updated)).replace(/年|月/g, "/").replace("日", "") : "";
  return `<div class="overview"><b>${esc(course)}</b><span class="rname">${esc(i["レース名"] || "")}</span>` +
    (i["グレード"] ? `<span class="chip grade">${esc(i["グレード"])}</span>` : "") +
    // 11/29 ユーザーの指示: ハンデ戦・牝馬限定戦はレース名の横に印
    String(i["条件の印"] || "").split("・").filter(Boolean).map(x => `<span class="chip ${x === "牝馬限定" ? "filly" : x === "ハンデ" ? "handicap" : "gray"}" title="${x === "ハンデ" ? "ハンデキャップ競走(馬ごとに斤量が違う)" : "牝馬だけのレース"}">${esc(x)}</span>`).join("") +
    (i["馬場状態"] ? `<span class="muted">馬場 ${esc(i["馬場状態"])}</span>` : "") +
    (stage ? `<span class="chip ${stage === "馬体重あり" ? "up" : "warn"}" title="予想 CSV の段階。枠順確定の版は馬体重・当日の馬場の計測値を入れる前の予想で、馬体重が出ると作り直す">予想: ${esc(stage)}</span>` : "") +
    `<span class="chip ${STATUS_TONE[i["レースの状態"]] ?? ""}" title="DB にあるデータから決めた状態">${esc(i["レースの状態"] || "")}</span>` +
    j2Chip(rid) +
    (updatedText ? `<span class="data-updated">データ更新：${esc(updatedText)}</span>` : "") + `</div>`;
}

// ---------- レース回顧(結果のあるレースだけ。表示だけで、モデルへのフィードバックはしない) ----------
const lastPos = r => { const v = String(r["通過"] || "").split("-").filter(Boolean); return v.length ? +v[v.length - 1] : null; };
const sec = v => v == null ? "" : `${Math.floor(v / 60) ? Math.floor(v / 60) + ":" + (v % 60).toFixed(1).padStart(4, "0") : v.toFixed(1)}`;
const diffTxt = (v, base, unit = "秒") => v == null || base == null ? "" :
  `<span class="${v - base < 0 ? "up" : v - base > 0 ? "down" : ""}">${v - base >= 0 ? "+" : ""}${(v - base).toFixed(1)}${unit}</span>`;
// 基準の並び: 同じコースの過去3年の平均(全体)と、同じクラス・同じ馬場状態・その両方に絞った平均。かっこ内は今回 − 基準とレース数。
// 5レース未満の基準は少ないので薄く出す(参考)
const BASE_KINDS = [["全体", "基準"], ["クラス", "クラス"], ["馬場", "馬場"], ["馬場クラス", "馬場&クラス"]];
// 速い・遅いの判定: いちばん条件の近い基準(馬場&クラス → クラス → 馬場 → 全体の順に、10レース以上あるもの)と比べ、
// 「今回 − 平均」がいつものばらつき(標準偏差)の何倍かで5段階にする(±0.4倍で「やや」、±1.0倍を超えると「速い・遅い」。
// ふつうのレースの3分の2が ±1.0倍に入る)。乖離率(今回 − 平均)÷ 平均 も一緒に出す
function judgeChip(rv, item, v) {
  if (v == null) return "";
  const k = ["馬場クラス", "クラス", "馬場", "全体"].find(k => (num(rv[`基準_${item}_${k}_数`]) ?? 0) >= 10 && num(rv[`基準_${item}_${k}_ばらつき`]) > 0);
  if (!k) return "";
  const m = num(rv[`基準_${item}_${k}`]), sd = num(rv[`基準_${item}_${k}_ばらつき`]), n = num(rv[`基準_${item}_${k}_数`]);
  const z = (v - m) / sd, rate = (v - m) / m * 100;
  const [word, tone] = z <= -1.0 ? ["速い", "up"] : z <= -0.4 ? ["やや速い", "up"] : z >= 1.0 ? ["遅い", "down"] : z >= 0.4 ? ["やや遅い", "warn"] : ["普通", "gray"];
  const label = BASE_KINDS.find(([kk]) => kk === k)[1];
  return ` <span class="chip ${tone}" title="${esc(`${label}の基準(${n} レース)の平均 ${m.toFixed(2)}・ばらつき ${sd.toFixed(2)} と比べた判定`)}">${word}</span>` +
    `<span class="muted"> 乖離率 ${rate >= 0 ? "+" : ""}${rate.toFixed(1)}%・ばらつきの ${z >= 0 ? "+" : ""}${z.toFixed(1)}倍(${label}と比べて)</span>`;
}
function baseList(rv, item, v, fmt) {
  const parts = BASE_KINDS.map(([k, label]) => {
    const b = num(rv[`基準_${item}_${k}`]), n = num(rv[`基準_${item}_${k}_数`]) ?? 0;
    if (b == null) return `<span class="dim">${label} -</span>`;
    const d = Math.round((v - b) * 10) / 10;   // 表示と同じ 0.1秒で丸めてから色を決める(+0.0 を赤にしない)
    return `<span class="${n < 5 ? "dim" : ""}" title="${label}の基準: 同じコースの過去3年 ${n} レースの平均${n < 5 ? "(少ないので参考)" : ""}">` +
      `${label} ${fmt(b)}(<span class="${n < 5 ? "" : d < 0 ? "up" : d > 0 ? "down" : ""}">${d >= 0 ? "+" : ""}${d.toFixed(1)}</span>・${n})</span>`;
  });
  return `<div class="bases">${parts.join("")}</div>`;
}
// 予想ラップ: コースのいつものラップの形(レース情報.csv の「ラップの形」= 同じ競馬場・芝ダ・距離・馬場状態の過去3年の平均)を、
// 前半1000m の予想と勝ちタイムの予想に合うように、1000m までと 1000m からで別々に伸び縮みさせたもの。
// 1000m 以下や前半1000m の予想が無いときは、勝ちタイムの予想だけで全体を合わせる。途中の形はいつもの形のまま
function lapMarks(distance, n) {
  const first = distance - 200 * (n - 1);
  return [...Array(n)].map((_, i) => first + 200 * i);
}
function predictedLaps(r0, info) {
  const prof = String(info?.["ラップの形"] || "").split(",").filter(Boolean).map(Number), dist = num(info?.["距離"]);
  if (!prof.length || !dist) return null;
  const marks = lapMarks(dist, prof.length), cum = prof.reduce((a, v) => [...a, (a.at(-1) || 0) + v], []);
  // 1ハロンごとに直接予想したラップ(12/28)がある日は、それをそのまま使う(合計 = 勝ちタイムの予想)。無い日は下の前の作り方
  const direct = String(info["予想ラップ"] || "").split(",").filter(Boolean).map(Number);
  if (direct.length === prof.length && direct.every(v => v > 0)) {
    return { laps: direct, marks, avg: prof, conf: info["勝ちタイムの確度"] || "低",
      why: `1ハロンごとに、いつものラップ(同じコースの過去3年 ${Math.round(num(info["ラップの形のレース数"]) || 0)} レースの平均)との差を予想したもの。` +
        `合計が勝ちタイムの予想。${info["勝ちタイムの確度の根拠"] || ""}` };
  }
  const tAt = x => { // 距離 x の通過タイム(区間の中は線形に補う)
    if (x <= marks[0]) return cum[0] * x / marks[0];
    const i = marks.findIndex(m => m >= x);
    return cum[i - 1] + (cum[i] - cum[i - 1]) * (x - marks[i - 1]) / (marks[i] - marks[i - 1]);
  };
  const total = cum.at(-1), p1000 = num(r0["前半1000mの予想"]), pwin = num(info["勝ちタイムの予想"]);
  let a, b;
  if (dist > 1000 && p1000 != null) {
    const t1 = tAt(1000);
    a = p1000 / t1;
    b = pwin != null ? (pwin - p1000) / (total - t1) : a;
  } else if (pwin != null) a = b = pwin / total;
  else return null;
  const t1 = dist > 1000 ? tAt(1000) : total;
  const newCum = marks.map((m, i) => m <= 1000 ? a * cum[i] : a * t1 + b * (cum[i] - t1));
  const laps = newCum.map((v, i) => v - (i ? newCum[i - 1] : 0));
  // 確度: 前半1000m と勝ちタイムの確度の低い方。ラップの形が馬場状態を問わない平均なら一段下げる
  const order = { "高": 2, "中": 1, "低": 0 }, word = ["低", "中", "高"];
  const cs = [r0["前半1000mの確度"], info["勝ちタイムの確度"]].filter(c => c in order);
  let lv = cs.length ? Math.min(...cs.map(c => order[c])) : 0;
  if (info["ラップの形の馬場状態"] !== "馬場状態ごと") lv = Math.max(0, lv - 1);
  const why = `ラップの形: 同じコースの過去3年 ${Math.round(num(info["ラップの形のレース数"]) || 0)} レースの平均(${info["ラップの形の馬場状態"]})。` +
    `前半1000m の予想 ${p1000 != null && dist > 1000 ? p1000.toFixed(1) + "(確度 " + (r0["前半1000mの確度"] || "-") + ")" : "なし"}・` +
    `勝ちタイムの予想 ${pwin != null ? clock(pwin) + "(確度 " + (info["勝ちタイムの確度"] || "-") + ")" : "なし"} に合わせた。途中の形はそのコースのいつもの形のまま`;
  return { laps, marks, avg: prof, conf: word[lv], why };
}
// ラップの折れ線グラフ(ラップ推移)。横は距離(200m ごと)、縦は秒で速い方が上。実際は実線、予想ラップは点線、
// いつものラップ(同じコースの過去3年の平均)は薄い線。最初の区間が200mより短い距離は、比べられるように200m あたりに直して描く
// (数字は実際の値のまま)。前半3F の終わりと後半3F の始まりに縦の線。pred があれば下に「実際 − 予想」を出す
function lapSeries(laps, marks) {
  const first = marks[0];
  return laps.map((v, i) => i === 0 && first < 200 ? v * 200 / first : v);
}
function lapLine(opts) {
  const { marks, series } = opts;           // series: [{laps, cls, label, dash, dots, labels}]
  const n = marks.length, dist = marks.at(-1), w = Math.max(30, Math.min(44, 560 / n)), left = 34, top = 18, h = 110;
  const width = left + n * w + 10;
  const all = series.flatMap(sr => lapSeries(sr.laps, marks));
  let lo = Math.floor((Math.min(...all) - 0.2) * 2) / 2, hi = Math.ceil((Math.max(...all) + 0.2) * 2) / 2;
  if (hi - lo < 1.5) hi = lo + 1.5;
  const y = v => top + (v - lo) / (hi - lo) * h;           // 速い(小さい)ほど上
  const x = i => left + i * w + w / 2;
  let g = "";
  for (let t = Math.ceil(lo * 2) / 2; t <= hi + 1e-9; t += 0.5) {   // 縦の目盛り(0.5秒ごと)
    g += `<line x1="${left}" x2="${width - 6}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"></line>` +
      `<text x="${left - 4}" y="${y(t) + 3}" font-size="9" text-anchor="end" fill="var(--muted)">${t.toFixed(1)}</text>`;
  }
  // 前半3F の終わり(600m)と後半3F の始まり(残り600m)
  const xs = [];
  for (const [m, label] of [[600, "前半3F"], [dist - 600, "後半3F"]]) {
    const i = marks.findIndex(v => v >= m);
    if (i < 0 || i >= n) continue;
    const xx = label === "前半3F" ? x(i) + w / 2 : x(i) - w / 2;
    const near = xs.some(v => Math.abs(v - xx) < 70);      // 短い距離で2本の線が近いときは、後半3F の字をグラフの下の方に出す
    xs.push(xx);
    g += `<line x1="${xx}" x2="${xx}" y1="${top - 6}" y2="${top + h}" stroke="var(--muted)" stroke-dasharray="2 3" opacity="0.6"></line>` +
      `<text x="${label === "前半3F" ? xx - 3 : xx + 3}" y="${near ? top + h - 4 : top - 8}" font-size="9" text-anchor="${label === "前半3F" ? "end" : "start"}" fill="var(--muted)">${label}</text>`;
  }
  marks.forEach((m, i) => { g += `<text x="${x(i)}" y="${top + h + 12}" font-size="9" text-anchor="middle" fill="var(--muted)">${m}</text>`; });
  for (const sr of series) {
    const v = lapSeries(sr.laps, marks);
    g += `<polyline points="${v.map((vv, i) => `${x(i)},${y(vv)}`).join(" ")}" fill="none" stroke="${sr.color}" stroke-width="${sr.width || 2}"` +
      `${sr.dash ? ` stroke-dasharray="${sr.dash}"` : ""} opacity="${sr.opacity || 1}"></polyline>`;
    if (sr.dots) g += v.map((vv, i) => `<circle cx="${x(i)}" cy="${y(vv)}" r="${sr.dots}" fill="${sr.color}"><title>${sr.label} ${sr.laps[i].toFixed(1)}</title></circle>`).join("");
    if (sr.labels) g += v.map((vv, i) => `<text x="${x(i)}" y="${y(vv) - 6}" font-size="10" text-anchor="middle" fill="var(--text)">${sr.laps[i].toFixed(1)}</text>`).join("");
  }
  let extra = 0;
  if (opts.diff) {
    g += opts.diff.map((d, i) => { const r = Math.round(d * 10) / 10;
      return `<text x="${x(i)}" y="${top + h + 26}" font-size="10" text-anchor="middle" fill="${r < 0 ? "var(--up)" : r > 0 ? "var(--down)" : "var(--muted)"}">${r > 0 ? "+" : ""}${r.toFixed(1)}</text>`; }).join("") +
      `<text x="${left - 4}" y="${top + h + 26}" font-size="9" text-anchor="end" fill="var(--muted)">差</text>`;
    extra = 16;
  }
  const H = top + h + 18 + extra;
  return `<svg class="laps" viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" role="img" aria-label="ラップ推移">${g}</svg>`;
}
// 「いつも」の線に使う基準(全体・クラス・馬場・馬場&クラス)。選んだものはこのブラウザに覚えておく。
// 選んでいないとき・選んだものが0レースのときは、馬場&クラス → クラス → 馬場 → 全体 の順に10レース以上あるものを使う。
// 1レースから選べるが、5レース未満は少ないので注意の文を出す
function lapBase(info) {
  if (!info) return null;
  const n = k => num(info[`ラップの形_${k}_数`]) ?? 0;
  let k = null;
  try { k = localStorage.getItem("keiba-viewer:lap-base"); } catch (e) { k = state.lapBase; }
  if (!k || n(k) < 1 || !info[`ラップの形_${k}`]) k = ["馬場クラス", "クラス", "馬場", "全体"].find(x => n(x) >= 10) || null;
  if (!k) return null;
  return { k, laps: String(info[`ラップの形_${k}`]).split(",").filter(Boolean).map(Number), n: n(k) };
}
function lapBaseTabs(info) {
  if (!info || !info["ラップの形_全体"]) return "";
  const base = lapBase(info), cur = base?.k;
  return `<div class="tabs lapbase" style="margin:4px 0">` + BASE_KINDS.map(([k, l]) => {
    const label = k === "全体" ? "全体" : l;
    const n = num(info[`ラップの形_${k}_数`]) ?? 0;
    return `<button data-k="${k}" class="${k === cur ? "on" : ""}" ${n < 1 || !info[`ラップの形_${k}`] ? "disabled" : ""} title="${label}: 同じコースの過去3年 ${n} レースの平均ラップ">${label} ${n}</button>`;
  }).join("") + `<span class="muted" style="font-size:12px;margin-left:6px">灰色の線(いつも)に使う基準</span></div>` +
    (base && base.n < 5 ? `<div class="muted" style="font-size:12px;margin:0 0 4px">基準が ${base.n} レースしかないので、平均は少ないレースの展開に左右されます。参考程度に見てください。</div>` : "");
}
function setupLapBase(root) {
  root.querySelectorAll(".lapbase button").forEach(b => b.onclick = e => {
    e.stopPropagation();
    state.lapBase = b.dataset.k;
    try { localStorage.setItem("keiba-viewer:lap-base", b.dataset.k); } catch (err) {}
    render(false);
  });
}
function lapText(laps, f3, l3) {
  // 数字の並び「12.5-11.2-…」と、前半3F-後半3F
  return `<div class="laptext"><b>${laps.map(v => v.toFixed(1)).join("-")}</b>` +
    (f3 != null && l3 != null ? `<span class="muted">(前半3F-後半3F ${f3.toFixed(1)}-${l3.toFixed(1)})</span>` : "") + `</div>`;
}
function lapChart(laps, pred, marks, avg, base) {
  if (!laps.length) return "";
  const ok = a => a && a.length === laps.length;
  const series = [];
  if (ok(avg)) series.push({ laps: avg, color: "var(--muted)", width: 1.5, opacity: 0.6, label: "いつも" });
  if (ok(pred)) series.push({ laps: pred, color: "var(--warn)", dash: "4 3", dots: 2.5, label: "予想" });
  series.push({ laps, color: "var(--accent)", width: 2.5, dots: 3, labels: true, label: "実際" });
  const legend = `<div class="note" style="margin:0"><span style="color:var(--accent)">━ 実際</span>` +
    (ok(pred) ? `　<span style="color:var(--warn)">┅ 予想ラップ</span>` : "") +
    (ok(avg) ? `　<span class="muted">━ いつも(同じコースの過去3年の${base ? (base.k === "全体" ? "全体" : BASE_KINDS.find(([k]) => k === base.k)[1]) + "で " + base.n + " レースの" : ""}平均)</span>` : "") +
    `。縦は1ハロン(200m)の秒で、上ほど速い。${ok(pred) ? "下の「差」は 実際 − 予想(マイナスの緑は予想より速い)。" : ""}` +
    `${marks[0] < 200 ? `最初の ${marks[0]}m は200m あたりに直して描いている。` : ""}</div>`;
  return lapLine({ marks, series, diff: ok(pred) ? laps.map((v, i) => v - pred[i]) : null }) + legend;
}
function predLapChart(laps, marks, avg) {
  const series = [];
  if (avg && avg.length === laps.length) series.push({ laps: avg, color: "var(--muted)", width: 1.5, opacity: 0.6, label: "いつも" });
  series.push({ laps, color: "var(--warn)", dash: "4 3", dots: 2.5, labels: true, label: "予想" });
  return lapLine({ marks, series });
}
function predLapRow(r0, info) {
  const p = predictedLaps(r0, info);
  if (!p) return "";
  const lb = lapBase(info);
  return `<div class="pace"><div class="pl">予想ラップ</div><div>${lapText(p.laps)}${lapBaseTabs(info)}<div class="scroll">${predLapChart(p.laps, p.marks, lb?.laps ?? p.avg)}</div>` +
    confPie(p.conf, null, p.why) + `<div class="note" style="margin:0">${esc(p.why)}</div></div></div>`;
}
function lapGap(laps, pred, marks) {
  // ラップのずれ: ハロンごとの 実際 − 予想 の絶対値の平均(最初の短い区間は除く)と、いちばんずれた区間
  if (!pred || pred.length !== laps.length || laps.length < 3) return "";
  const d = laps.map((v, i) => v - pred[i]).slice(1), mae = d.reduce((a, v) => a + Math.abs(v), 0) / d.length;
  const k = d.reduce((m, v, i) => Math.abs(v) > Math.abs(d[m]) ? i : m, 0) + 1;
  const word = mae <= 0.2 ? "ほぼ予想どおり" : mae <= 0.4 ? "ややずれた" : "大きくずれた";
  const tone = mae <= 0.2 ? "up" : mae <= 0.4 ? "warn" : "down";
  const from = k ? marks[k - 1] : 0, dk = laps[k] - pred[k];
  return `<dt>ラップのずれ</dt><dd><span class="chip ${tone}">${word}</span> 1ハロンあたり平均 <b>${mae.toFixed(2)}秒</b>` +
    `<span class="muted">(いちばんずれたのは ${from}〜${marks[k]}m の ${dk > 0 ? "+" : ""}${dk.toFixed(1)}秒。` +
    `平均のずれが 0.2秒以内なら「ほぼ予想どおり」、0.4秒を超えると「大きく」)</span></dd>`;
}
// ---------- 枠順確定 → 馬体重の変化 ----------
// raceday が馬体重の版を作るときに、枠順確定の時点の値を 枠順時_順位・枠順時_勝率・枠順時_自信の段階・枠順時_混戦の段階 の列で持ち越す
const hasPre = rows => rows.some(r => num(r["枠順時_順位"]) != null);
const preCol = c => c === "平均_順位" ? "枠順時_順位" : c === "平均_勝率" ? "枠順時_勝率" : PRE + c;
const curCol = c => c === "枠順時_順位" ? "平均_順位" : c === "枠順時_勝率" ? "平均_勝率" : c.slice(PRE.length);
const decimals = v => (String(v).split(".")[1] || "").length;
function valueMove(b, a, digits = 1, lower = false) {
  if (a == null || b == null) return "";
  const d = b - a;
  if (Math.abs(d) < 0.5 * 10 ** -digits) return "";
  return `<span class="chg ${(d > 0) !== lower ? "up" : "down"}">${d > 0 ? "+" : ""}${d.toFixed(digits)}</span>`;
}
// 数字の変化の印。lower は小さいほど良い列(オッズ・着順・タイム)。枠順時_ の列が無ければ何も出さない
function colMove(r, col, digits = 1, lower = false) {
  return changeView() ? valueMove(num(r[col]), num(r[preCol(col)]), digits, lower) : "";
}
// 馬の詳細の中の、枠順確定の時点と値が違う項目の一覧
function preDiffList(r) {
  const rows = Object.keys(r).filter(c => c.startsWith(PRE) && curCol(c) in r && r[c] !== "" && r[curCol(c)] !== "" && r[c] !== r[curCol(c)]).map(c => {
    const a = r[c], b = r[curCol(c)], x = num(a), y = num(b);
    if (x != null && x === y) return "";
    const d = x != null && y != null ? Math.max(decimals(a), decimals(b)) : null;
    return `<tr><td>${esc(curCol(c))}</td><td class="n">${esc(a)}</td><td class="n">${esc(b)}</td><td class="n">${d == null ? "" : `${y > x ? "+" : ""}${(y - x).toFixed(d)}`}</td></tr>`;
  }).filter(Boolean);
  return rows.length ? `<details style="margin-top:8px"><summary>枠順確定からの変化(${rows.length} 項目)</summary><div class="scroll"><table>` +
    `<tr><th>項目</th><th class="n">枠順確定</th><th class="n">今</th><th class="n">差</th></tr>${rows.join("")}</table></div></details>` : "";
}
// レースで同じ値の列のうち、枠順確定の時点と変わったもの(自信・混戦の段階は別に出す)
function preRaceRows(rows) {
  const first = rows[0];
  const same = c => rows.every(r => r[c] === first[c]);
  return Object.keys(first).filter(c => c.startsWith(PRE) && curCol(c) in first && !["枠順時_自信の段階", "枠順時_混戦の段階"].includes(c) &&
      same(c) && same(curCol(c)) && first[c] !== "" && first[curCol(c)] !== "" && first[c] !== first[curCol(c)] &&
      !(num(first[c]) != null && num(first[c]) === num(first[curCol(c)])))
    .map(c => `<dt>${esc(curCol(c))}</dt><dd>${esc(first[c])} → <b>${esc(first[curCol(c)])}</b></dd>`).join("");
}
function changeSaved() {
  // 「馬体重確定前からの変化」の✓の保存値(得意モデルのみの表示中も✓は保存どおりに出す。12/19 ユーザーの指摘: SP で✓が付かないように見えた)
  try { return localStorage.getItem("keiba-viewer:change") === "1"; } catch (e) { return !!state.change; }
}
function changeView() {
  // 出走馬の表の変化とレース一覧の印を出すか(このブラウザに覚えておく)。得意モデルのみの表示でも出す(12/19。枠順時_ は favPreApply で作り直す)
  try { return localStorage.getItem("keiba-viewer:change") === "1"; } catch (e) { return !!state.change; }
}
function favView() {
  // 得意モデルのみの予想を表示するか(このブラウザに覚えておく)
  try { return localStorage.getItem("keiba-viewer:fav") === "1"; } catch (e) { return !!state.fav; }
}
// そのレースが得意条件に当たるモデル(予想 CSV の「得意モデル」。当日予想のモデルにあるものだけ)
function favModels(rows) {
  const ms = new Set(models(rows));
  return String(rows[0]?.["得意モデル"] || "").split("・").filter(m => ms.has(m));
}
// 得意モデルだけの平均で、予想の項目(勝率・順位・2着内・3着内・妥当オッズ・順位の幅・1〜5着の確率・予想着順)を出し直した行。
// 作り方は予想 CSV と同じ(勝率はモデルの平均をレースの中で合計1にし、1〜5着は勝率の比で1着から順に決める抽選)
function raceFactors(rows) {
  if (!rows.length) return null;
  const get = (name) => {
    if (rows.every(r => !(name in r))) return 1;
    if (rows.some(r => !(name in r))) return null;
    const values = rows.map(r => num(r[name]));
    if (values.some(v => v == null || !Number.isFinite(v) || v <= 0)) return null;
    return values.every(v => Math.abs(v - values[0]) < 1e-12) ? values[0] : null;
  };
  const temp = get("平均の温度"), l2 = get("着順の補正_2着"), l3 = get("着順の補正_3着");
  return temp == null || l2 == null || l3 == null ? null : {temp, l2, l3};
}
function probabilityReady(rows) {
  const active = activeRows(rows), factors = raceFactors(rows);
  if (!active.length || !factors) return false;
  const values = active.map(r => num(r["平均_勝率"]));
  return values.every(v => v != null && Number.isFinite(v) && v >= 0 && v <= 1) && values.some(v => v > 0);
}
function canFavorite(rows, fav) {
  const active = activeRows(rows);
  if (!active.length || !fav.length || !raceFactors(rows) || placeCount(rows) == null) return false;
  const values = active.flatMap(r => fav.map(m => num(r[`${m}_勝率`])));
  return values.every(v => v != null && Number.isFinite(v) && v >= 0 && v <= 1) && values.some(v => v > 0);
}
// 12/19 ユーザーの指示: 得意モデルのみの表示でも「馬体重確定前からの変化」を出す。枠順時_ のモデル別の勝率から、今と同じ重み・温度で平均し直す
// (どれかのモデルの枠順時_ が無ければ出さない)。作り直さない列の枠順時_ は、全モデルの平均の値なので消しておく
function favPreApply(src, out, fav, temp, lam = [1, 1]) {
  const PRE = "枠順時_";   // テストは関数だけを取り出して動かすので、ここでも決めておく
  const pm = r => { let s = 0, w = 0; for (const m of fav) { const x = num(r[`${PRE}${m}_勝率`]); if (x == null) return null; const k = num(r[`${m}_重み`]) ?? 1; s += k * x; w += k; } return w > 0 ? s / w : null; };
  const raw = src.map(r => { const v = pm(r); return v != null && v > 0 ? Math.pow(v, temp) : null; });
  const ok = raw.length && raw.every(v => v != null), tot = ok ? raw.reduce((a, b) => a + b, 0) : 0;
  const p = raw.map(v => ok && tot > 0 ? v / tot : null);
  const rank = new Array(p.length); p.map((v, i) => i).sort((a, b) => (p[b] ?? -1) - (p[a] ?? -1)).forEach((i, k) => { rank[i] = p[i] == null ? null : k + 1; });
  // 12/21 Codex Rv: 2着内・3着内の変化を今の値と同じ出し方で比べるため、枠順時も同じ重みの勝率から λ(枠順時の列があればそれ)で出し直す
  const pl = k => num(src[0]?.[`${PRE}着順の補正_${k}着`]) ?? lam[k - 2];
  const fin = ok && tot > 0 && typeof finishDist === "function" ? finishDist(p, 4000, [pl(2), pl(3)]) : null;
  const drop = ["妥当オッズ_単勝", "妥当オッズ_複勝", "平均_2着内", "平均_3着内", "予想着順", "順位の幅", "1着の確率", "2着の確率", "3着の確率", "4着の確率", "5着の確率"];
  out.forEach((o, i) => {
    for (const c of drop) if (PRE + c in o) o[PRE + c] = null;
    o["枠順時_勝率"] = p[i]; o["枠順時_順位"] = rank[i];
    if (fin) { o[PRE + "平均_2着内"] = fin.pos[0][i] + fin.pos[1][i]; o[PRE + "平均_3着内"] = o[PRE + "平均_2着内"] + fin.pos[2][i]; }
  });
  return out;
}
function favRows(rows, fav) {
  if (!canFavorite(rows, fav)) return [];
  const active = activeRows(rows), factors = raceFactors(rows);
  // U96(12/16): 予想 CSV に「<モデル>_重み」があれば、当日の平均と同じ重みで平均する(無い日は等しい重み)
  const mean = (r, suf) => { let s = 0, w = 0; for (const m of fav) { const x = num(r[`${m}${suf}`]); if (x == null) continue; const k = num(r[`${m}_重み`]) ?? 1; s += k * x; w += k; } return w > 0 ? s / w : null; };
  const raw = active.map(r => Math.pow(mean(r, "_勝率"), factors.temp));
  const total = raw.reduce((a, b) => a + b, 0);
  const p = raw.map(v => v / total);
  const order = p.map((v, i) => i).sort((a, b) => p[b] - p[a]);
  const rank = new Array(p.length); order.forEach((i, k) => { rank[i] = k + 1; });
  const fin = finishDist(p, 4000, [factors.l2, factors.l3]);
  const converted = active.map((r, i) => {
    const ranks = fav.map(m => num(r[`${m}_順位`])).filter(x => x != null);
    const top2 = fin.pos[0][i] + fin.pos[1][i], top3 = top2 + fin.pos[2][i];
    const place = placeCount(rows), placeProb = place === 2 ? top2 : place === 3 ? top3 : null;
    const out = { ...r, "平均_勝率": p[i], "平均_順位": rank[i], "平均_2着内": top2, "平均_3着内": top3,
      "妥当オッズ_単勝": p[i] > 0 ? Math.round(10 / p[i]) / 10 : null,
      "妥当オッズ_複勝": placeProb > 0 ? Math.round(10 / placeProb) / 10 : null,
      "順位の幅": ranks.length ? Math.max(...ranks) - Math.min(...ranks) : null, "予想着順": fin.mean[i] };
    for (let k = 1; k <= 5; k++) out[`${k}着の確率`] = fin.pos[k - 1][i];
    return out;
  });
  favPreApply(active, converted, fav, factors.temp, [factors.l2, factors.l3]);
  const mapped = new Map(active.map((r, i) => [r, converted[i]]));
  return rows.map(r => {
    if (mapped.has(r)) return mapped.get(r);
    const cancelled = { ...r, "平均_勝率": null, "平均_順位": null, "平均_2着内": null, "平均_3着内": null,
      "妥当オッズ_単勝": null, "妥当オッズ_複勝": null, "予想着順": null };
    for (let k = 1; k <= 5; k++) cancelled[`${k}着の確率`] = null;
    return cancelled;
  });
}
// 12/20 ユーザーの指示: 調教の仕上がり分(U64 の調教の補正)を予想から外す。予想 CSV の 調教補正前_勝率(補正前の6モデル平均)から、
// favRows と同じ作り方で順位・2着内・3着内・妥当オッズ・1〜5着の確率を出し直す。推奨買い目・組み合わせ・自信・混戦は CSV(補正込み)のまま
const TRAIN_BEFORE = "調教補正前_勝率";
function noTrainSaved() { try { return localStorage.getItem("keiba-viewer:noTrain") === "1"; } catch (e) { return !!state.noTrainSaved; } }
// 勝率の出どころ(pOf)だけ替えて、順位・2着内・3着内・妥当オッズ・1〜5着を出し直す(調教の補正を外す・馬場傾向を外す で共通)。
// preOf: 枠順確定の時点の同じ値(無ければ変化の印を出さない)。topOf: 2着内・3着内が別にあればその値(無ければ勝率から抽選で)
function canAltWin(rows, pOf) {
  const active = activeRows(rows);
  if (!active.length || !raceFactors(rows) || placeCount(rows) == null) return false;
  const v = active.map(pOf);
  return v.every(x => x != null && x >= 0 && x <= 1) && v.some(x => x > 0);
}
function canNoTrain(rows) { return canAltWin(rows, r => num(r[TRAIN_BEFORE])); }
const rankOf = p => { const rank = new Array(p.length); p.map((v, i) => i).sort((a, b) => (p[b] ?? -1) - (p[a] ?? -1)).forEach((i, k) => { rank[i] = p[i] == null ? null : k + 1; }); return rank; };
function altWinRows(rows, pOf, preOf) {
  if (!canAltWin(rows, pOf)) return rows;
  const active = activeRows(rows), factors = raceFactors(rows), place = placeCount(rows), lam = [factors.l2, factors.l3];
  const raw = active.map(pOf), tot = raw.reduce((a, b) => a + b, 0);
  const p = raw.map(v => v / tot), rank = rankOf(p), fin = finishDist(p, 4000, lam);
  // 12/20 Rv 指摘1: 2着内・3着内・1〜5着・予想着順は、今の勝率でも同じ抽選を回し、その差だけを CSV の値(専門モデルを重ねた値など)に足す。
  // 出し方の違いが打ち消し合い、外した分だけが動く。CSV に値が無い列は抽選の値をそのまま使う
  const cr = active.map(r => num(r["平均_勝率"])), cOk = cr.every(v => v != null && v >= 0), cTot = cOk ? cr.reduce((a, b) => a + b, 0) : 0;
  const cfin = cOk && cTot > 0 ? finishDist(cr.map(v => v / cTot), 4000, lam) : null;
  const shift = (csvV, altV, curV, lo = 0, hi = 1) => csvV != null && curV != null ? Math.min(hi, Math.max(lo, csvV + altV - curV)) : altV;
  const preRaw = active.map(preOf), preOk = preRaw.every(v => v != null && v >= 0), preTot = preOk ? preRaw.reduce((a, b) => a + b, 0) : 0;
  const pp = preRaw.map(v => preOk && preTot > 0 ? v / preTot : null), prank = rankOf(pp);
  const drop = ["妥当オッズ_単勝", "妥当オッズ_複勝", "平均_2着内", "平均_3着内", "予想着順", "1着の確率", "2着の確率", "3着の確率", "4着の確率", "5着の確率"];
  const sum = (f, i, k) => f ? f.pos.slice(0, k).reduce((a, x) => a + x[i], 0) : null;
  const scratchedAny = active.length < rows.length;
  const mapped = new Map(active.map((r, i) => {
    const top2 = shift(num(r["平均_2着内"]), sum(fin, i, 2), sum(cfin, i, 2)), top3 = shift(num(r["平均_3着内"]), sum(fin, i, 3), sum(cfin, i, 3));
    // 2着内・3着内は別々に差を足すので、勝率 ≤ 2着内 ≤ 3着内 にそろえる(12/20 Rv の再確認の nit)。複勝の妥当オッズも同じ値から(Codex Rv)
    const t2 = top2 != null && p[i] != null ? Math.max(p[i], top2) : top2, t3 = top3 != null && t2 != null ? Math.max(t2, top3) : top3;
    const placeProb = place === 2 ? t2 : place === 3 ? t3 : null;
    const o = { ...r, "平均_勝率": p[i], "平均_順位": rank[i], "平均_2着内": t2, "平均_3着内": t3,
      "妥当オッズ_単勝": p[i] > 0 ? Math.round(10 / p[i]) / 10 : null, "妥当オッズ_複勝": placeProb > 0 ? Math.round(10 / placeProb) / 10 : null,
      "予想着順": shift(num(r["予想着順"]), fin.mean[i], cfin ? cfin.mean[i] : null, 1, Infinity) };
    // 取消があると CSV の1〜5着の確率に取消の馬の分が残るので、抽選の値をそのまま使う。1着は表の勝率と同じ値(Codex Rv)
    for (let k = 1; k <= 5; k++) o[`${k}着の確率`] = scratchedAny ? fin.pos[k - 1][i] : shift(num(r[`${k}着の確率`]), fin.pos[k - 1][i], cfin ? cfin.pos[k - 1][i] : null);
    o["1着の確率"] = p[i];
    for (const c of drop) if (PRE + c in o) o[PRE + c] = null;
    o["枠順時_勝率"] = pp[i]; o["枠順時_順位"] = prank[i];
    return [r, o];
  }));
  // 指摘4: 取消の馬は favRows と同じく予想の値を空にする(古い順位が出し直した順位とぶつからないように)
  return rows.map(r => {
    if (mapped.has(r)) return mapped.get(r);
    const c = { ...r, "平均_勝率": null, "平均_順位": null, "平均_2着内": null, "平均_3着内": null, "妥当オッズ_単勝": null, "妥当オッズ_複勝": null, "予想着順": null };
    for (let k = 1; k <= 5; k++) c[`${k}着の確率`] = null;
    return c;
  });
}
function noTrainRows(rows) { return altWinRows(rows, r => num(r[TRAIN_BEFORE]), r => num(r[PRE + TRAIN_BEFORE])); }
// 12/20 ユーザーの指示: 馬場傾向の分を予想から外す(馬場抜き_*.csv の勝率・2着内・3着内。既定OFF)。
// 馬場抜きは raceday が調教の補正(U64)をかける前の6モデル平均から作るので、調教の補正も入らない。枠順確定の時点の馬場抜きは無いので変化の印は出さない
function noBiasSaved() { try { return localStorage.getItem("keiba-viewer:noBias") === "1"; } catch (e) { return !!state.noBiasSaved; } }
const nbOf = (rid, r) => state.nobias?.get(rid)?.get(String(+r.umaban));
function canNoBias(rid, rows) { return !!state.nobias?.get(rid) && canAltWin(rows, r => num(nbOf(rid, r)?.["馬場抜き_勝率"])); }
function noBiasRows(rid, rows) {
  // 2着内・3着内も、馬場抜きの勝率から altWinRows と同じ差の足し方で出す(馬場抜き_2着内 は別の式なので混ぜない。12/20 Rv 指摘1)
  return altWinRows(rows, r => num(nbOf(rid, r)?.["馬場抜き_勝率"]), () => null);
}// 勝率 p から、1〜5着の確率と平均の着順(勝率の比で1着から順に決める抽選を n 回。乱数は毎回同じ)
function finishDist(p, n = 4000, lam = [1, 1]) {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  const pos = [0, 1, 2, 3, 4].map(() => new Array(p.length).fill(0)), sum = new Array(p.length).fill(0);
  const logp = p.map(v => Math.log(Math.max(v, 1e-12)));
  for (let t = 0; t < n; t++) {
    const used = new Set();
    for (let k = 0; k < p.length; k++) {
      const power = k === 0 ? 1 : k === 1 ? lam[0] : lam[1];
      let best = -Infinity, pick = -1;
      for (let i = 0; i < p.length; i++) {
        if (used.has(i)) continue;
        const key = power * logp[i] - Math.log(-Math.log(rnd()));
        if (key > best) { best = key; pick = i; }
      }
      if (pick < 0) break;
      used.add(pick); sum[pick] += k + 1;
      if (k < 5) pos[k][pick]++;
    }
  }
  return { pos: pos.map(a => a.map(v => v / n)), mean: sum.map(v => v / n) };
}
const honmei = (rows, col) => rows.find(r => num(r[col]) === 1);
const honmeiChanged = rows => { const a = honmei(rows, "枠順時_順位"), b = honmei(rows, "平均_順位"); return !!(a && b && +a.umaban !== +b.umaban); };
const rankMove = r => { const a = num(r["枠順時_順位"]), b = num(r["平均_順位"]); return a == null || b == null ? null : a - b; };   // プラスは順位が上がった
const moveMark = d => d == null || d === 0 ? "" : `<span class="chg ${d > 0 ? "up" : "down"}">${d > 0 ? "↑" : "↓"}${Math.abs(d)}</span>`;
function winMove(r) {
  const a = num(r["枠順時_勝率"]), b = num(r["平均_勝率"]);
  if (a == null || b == null) return "";
  const d = (b - a) * 100;
  return Math.abs(d) < 0.05 ? "" : `<span class="chg ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : ""}${d.toFixed(1)}%</span>`;
}
function changeCard(rows) {
  if (!hasPre(rows)) return "";
  const a = honmei(rows, "枠順時_順位"), b = honmei(rows, "平均_順位");
  const who = r => r ? `${esc(r.umaban)}番 ${esc(r.horse_name || "")}` : "-";
  const weight = r => { const w = num(r["馬体重"]), z = num(r["増減"]); return w == null ? "" : `(馬体重 ${w}${z == null ? "" : ` ${z > 0 ? "+" : ""}${z}`})`; };
  const moved = rows.map(r => [r, rankMove(r)]).filter(([, d]) => d);
  const ranks = r => `(${num(r["枠順時_順位"])}位 → <b>${num(r["平均_順位"])}位</b>)`;   // 枠順確定の時点 → 今の予想順位
  const top = (list) => list.slice(0, 3).map(([r, d]) => `${moveMark(d)} ${who(r)} ${ranks(r)}${weight(r)}`).join("<br>") || "なし";
  const stage = (col, now) => { const x = num(rows[0][col]), y = num(rows[0][now]); return x == null || y == null ? "-" : x === y ? `${y}(変わらず)` : `${x} → <b>${y}</b>`; };
  return `<div class="card" data-pop="枠順確定 → 馬体重の変化"><h3>枠順確定 → 馬体重の変化${updTag("予想", rows[0].race_id)}</h3><dl class="kv kv-stack">` +
    `<dt>本命</dt><dd>${a && b && +a.umaban === +b.umaban ? `変わらず(${who(b)})` : `${who(a)} → <b>${who(b)}</b> <span class="chip warn">本命変更</span>`}</dd>` +
    `<dt>順位が上がった馬</dt><dd>${top(moved.filter(([, d]) => d > 0).sort((x, y) => y[1] - x[1]))}</dd>` +
    `<dt>順位が下がった馬</dt><dd>${top(moved.filter(([, d]) => d < 0).sort((x, y) => x[1] - y[1]))}</dd>` +
    `<dt>自信の段階</dt><dd>${stage("枠順時_自信の段階", "自信の段階")}</dd>` +
    `<dt>混戦の段階</dt><dd>${stage("枠順時_混戦の段階", "混戦の段階")}</dd>${preRaceRows(rows)}</dl>` +
    `<div class="note">予想順位を、枠順確定の時点と馬体重を入れた今で比べたもの(↑2 は2つ上がった、↓1 は1つ下がった)。かっこ内は枠順確定の時点 → 今の予想順位と、馬体重と前走からの増減。変化の理由は馬体重だけではない。馬体重の版には、前日の天候・当日のクッション値と含水率・当日の馬場傾向も入っている。</div></div>`;
}

// 当日の馬場傾向(2026-11-22 ユーザーの指示「足したい」「ビューアから見れるようにしたい」)。予想 CSV の「今日の内外・前後・レース数」
// (同じ日・同じ競馬場・同じ芝ダで発走が前のレース)。当日前_ の列があれば、馬体重の版の最初の値からの変化も出す
function todayBiasRows(r0, rid) {
  if (!("今日のレース数" in r0)) return "";
  const n = num(r0["今日のレース数"]), n0 = num(r0["当日前_今日のレース数"]);
  const f = v => v == null ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
  const side = (v, a, b) => v == null ? "" : Math.abs(v) < BIAS_FLAT ? `<span class="chip gray">ほぼ互角</span>` : `<span class="chip ${v < 0 ? "up" : "warn"}">${v < 0 ? a : b}</span>`;
  const row = (label, c, a, b) => {
    const v = num(r0[c]), v0 = num(r0[`当日前_${c}`]);
    const mv = v0 != null && v != null && v0 !== v ? ` <span class="dim">(馬体重の版の最初 ${f(v0)} → 今)</span>` : "";
    const ax = c.includes("内外") ? "inner" : "front", ra = rid ? raceBiasActual(rid) : null;
    return `<div class="pace"><div class="pl">${label}</div><div><b>${f(v)}</b> ${side(v, a, b)}${mv}` +
      `</div></div>`;
  };
  if (!n) return `<div style="margin-top:6px"><div class="pace"><div class="pl">今日のここまで</div><div><span class="muted">この競馬場・芝ダで、このレースより前の結果はまだ無い</span></div></div></div>`;
  return `<div style="margin-top:6px">` + row(`今日の内外(${n}レース)`, "今日の内外", "内有利", "外有利") + row(`今日の前後(${n}レース)`, "今日の前後", "前有利", "後ろ有利") +
    `<div class="note">今日の内外・前後は、同じ日・同じ競馬場・同じ芝ダで、このレースより前に発走したレース(${n}レース${n0 != null && n0 !== n ? `。馬体重の版の最初は ${n0}レース` : ""})の3着以内の馬の位置の平均 − 全馬の平均。` +
    `予想にも使っていて、前のレースの結果が出るたびと発走15分前に計算し直す。レースが少ないうちはぶれが大きい。</div></div>`;
}
// ヘッダの飾り(一番新しい日の 見た目.csv のテーマが「牧場」のとき)
function paintDecor(now = new Date()) {
  if (typeof document === "undefined") return;
  const el = document.getElementById("decor");
  if (!el) return;
  el.hidden = !decorOn(now);
}
// 読み込みの順番によらず判定し直すよう、開いている間は1分ごとに判定する(12/20 Rv)
if (typeof window !== "undefined") setInterval(() => { try { paintDecor(); } catch (_) {} }, 60000);
// 飾りを出すか: 最新の日のテーマが「牧場」か、その日が今日で、見た目.csv の更新が60分より前のまま、発走から40分過ぎても結果の無いレースがある
// (当日の処理が止まって 見た目.csv が書かれなくなったとき。12/20 Rv)。見た目.csv は30分ごとと、テーマが変わったときに書かれる
function decorOn(now = new Date()) {
  const days = [...(state.decor || new Map()).keys()].sort(), last = days[days.length - 1];
  if (!last) return false;
  const d = state.decor.get(last);
  if (d.theme === "牧場") return true;
  const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const at = new Date(String(d.at).replace(" ", "T"));
  if (last !== today || isNaN(at) || now - at < 60 * 60000) return false;
  for (const [rid, rows] of state.races || []) {
    if (String(rid).slice(0, 8) !== today || state.results?.has(rid)) continue;
    const t = String(rows?.[0]?.hasso_time || "").padStart(4, "0");
    if (!/^\d{4}$/.test(t)) continue;
    const post = new Date(now); post.setHours(+t.slice(0, 2), +t.slice(2), 0, 0);
    if (now - post > 40 * 60000) return true;
  }
  return false;
}
// 予想が変わったタイミング(12/20 ユーザーの指示「予想が変わったタイミング(馬体重なのか、馬場傾向なのか)を記載してわかるように」)。
// 予想の履歴_*.csv の回ごとに、時刻・きっかけと、前の回から順位・勝率が動いた馬(勝率の差の大きい順に3頭)を出す
function historyRows(rid, rows) {
  const h = state.history?.get(rid);
  if (!h?.length) return `<dt>変わったタイミング</dt><dd class="muted">記録なし(予想の履歴は 12/21 以降の予想から残す)</dd>`;
  const name = new Map(rows.map(r => [String(+r.umaban), r.horse_name || ""]));
  const times = [...new Set(h.map(r => r["時刻"]))];
  const snap = t => new Map(h.filter(r => r["時刻"] === t).map(r => [String(+r.umaban), { k: num(r["順位"]), p: num(r["勝率"]), why: r["きっかけ"], n: num(r["今日のレース数"]) }]));
  const items = times.map((t, i) => {
    const cur = snap(t), prev = i ? snap(times[i - 1]) : null, why = [...cur.values()][0]?.why || "";
    const n = [...cur.values()][0]?.n;
    const tag = `${esc(t.slice(0, 5))} <span class="chip gray">${esc(why)}</span>${n != null && /馬場傾向/.test(why) ? ` <span class="dim">(前のレース ${n}件)</span>` : ""}`;
    if (!prev) {
      const top = [...cur.entries()].find(([, v]) => v.k === 1);
      return `${tag} 最初の予想${top ? `(本命 ${esc(top[0])}番 ${esc(name.get(top[0]) || "")})` : ""}`;
    }
    const top0 = [...prev.entries()].find(([, v]) => v.k === 1)?.[0], top1 = [...cur.entries()].find(([, v]) => v.k === 1)?.[0];
    const mv = [...cur.entries()].map(([u, v]) => ({ u, v, o: prev.get(u) })).filter(x => x.o && (x.o.k !== x.v.k || Math.abs((x.v.p - x.o.p) * 100) >= 0.5))
      .sort((a, b) => Math.abs(b.v.p - b.o.p) - Math.abs(a.v.p - a.o.p)).slice(0, 3)
      .map(x => `${moveMark(x.o.k - x.v.k)} ${esc(x.u)}番 ${esc(name.get(x.u) || "")}(${x.o.k}位 → <b>${x.v.k}位</b>・${pct(x.o.p)} → <b>${pct(x.v.p)}</b>)`).join("、");
    return `${tag}${top0 && top1 && top0 !== top1 ? ` <span class="chip warn">本命変更 ${esc(top0)}番 → ${esc(top1)}番</span>` : ""} ${mv || "小さな変化だけ(順位は同じ、勝率の差は 0.5% 未満)"}`;
  });
  return `<dt>変わったタイミング</dt><dd>${items.join("<br>")}</dd>`;
}
// 当日の更新(当日の馬場傾向など)による変化: 馬体重の版の最初(当日前_順位・当日前_勝率)と今の比べ
function todayChangeCard(rows) {
  if (!rows.length || !("当日前_順位" in rows[0])) return "";
  const mv = r => { const a = num(r["当日前_順位"]), b = num(r["平均_順位"]); return a == null || b == null ? 0 : a - b; };
  const wd = r => { const a = num(r["当日前_勝率"]), b = num(r["平均_勝率"]); return a == null || b == null ? 0 : (b - a) * 100; };
  const moved = rows.filter(r => mv(r) !== 0 || Math.abs(wd(r)) >= 0.5);
  const a = honmei(rows, "当日前_順位"), b = honmei(rows, "平均_順位");
  const who = r => r ? `${esc(r.umaban)}番 ${esc(r.horse_name || "")}` : "-";
  const list = moved.sort((x, y) => Math.abs(wd(y)) - Math.abs(wd(x))).slice(0, 6).map(r =>
    `${moveMark(mv(r))} ${who(r)}(${num(r["当日前_順位"])}位 → <b>${num(r["平均_順位"])}位</b>・勝率 ${pct(num(r["当日前_勝率"]))} → <b>${pct(num(r["平均_勝率"]))}</b>)`).join("<br>");
  return `<div class="card day-fold" data-pop="当日の更新による変化"><h3>当日の更新による変化${updTag("予想", rows[0].race_id)}</h3><dl class="kv">` +
    `<dt>本命</dt><dd>${a && b && +a.umaban === +b.umaban ? `変わらず(${who(b)})` : `${who(a)} → <b>${who(b)}</b> <span class="chip warn">本命変更</span>`}</dd>` +
    `<dt>変わった馬</dt><dd>${list || "なし(順位は同じ、勝率の差は 0.5% 未満)"}</dd>${historyRows(rows[0].race_id, rows)}</dl>` +
    `<div class="note">馬体重を入れた最初の予想と今の予想の比べ。そのあとの変化は、主に当日の馬場傾向(前のレースの結果)の更新による。取消・騎手変更や当日の馬場の計測値でも変わる。` +
    `「変わったタイミング」は予想を作り直した時刻ときっかけ(馬体重・馬場の計測値・馬場傾向・取消・騎手変更)と、その回で前の回から動いた馬(勝率の差の大きい順に3頭)。予想が変わらなかった回は載せない。</div></div>`;
}
// ---------- netkeiba への印の転記(2026-11-22 ユーザーの指示。公開用にも 11/22 に入れた) ----------
// ボタン → 確認のダイアログ → netkeiba の出馬表を開く(印は URL の # の後ろに入れて渡す)→ 開いたページでブックマークレット「印転記」を押す。
// ブックマークレットは netkeiba の印の▼のリストの項目を押して付ける(保存は netkeiba 自身の仕組み)。渡した印の無い馬は「--」に戻す
const NK_MARK = { "◎": "◎", "〇": "◯", "▲": "▲", "△": "△", "★": "☆", "✓": "✓", "消": "消" };   // ビューアの印 → netkeiba の印
const NK_EXT_ZIP = "https://itry967.github.io/chimpo/assets/ext/netkeiba-marks.zip";   // 拡張機能(公開用のサイトに置いた zip。2026-11-22)
const NK_BOOKMARKLET = `javascript:(function(){var m=location.hash.match(/kbm=([^&]+)/);if(!m){alert('ビューアの「netkeiba に印を転記」から開いたページで押してください');return;}` +
  `var d;try{d=JSON.parse(decodeURIComponent(m[1]));}catch(e){alert('印を読めませんでした');return;}` +
  `var rid=(location.search.match(/race_id=(\d+)/)||[])[1];if(d.r&&rid&&d.r!==rid){alert('レースが違います(ビューア '+d.r+' / このページ '+rid+')');return;}` +
  `var T=['--','◎','◯','▲','△','☆','✓','消'],q=[];` +
  `document.querySelectorAll('.HorseList .CheckMark select').forEach(function(s){var o=s.options[1];if(!o)return;var u=String(+o.value.split('_')[0]);` +
  `var want=d.m[u]||'--',i=T.indexOf(want);if(i<0)return;var cur=s.options[s.selectedIndex]?s.options[s.selectedIndex].text:'--';if(cur.indexOf('10003')>=0)cur='✓';if(cur===want||(cur==='--'&&want==='--'))return;` +
  `var li=s.parentNode.querySelectorAll('ul.dropDown li')[i];if(li)q.push([li,u,want]);});` +
  `var k=0;(function next(){if(k>=q.length){alert('netkeiba に印を転記しました(変えた馬 '+q.length+'頭)。OK でこのタブを閉じます');history.replaceState(null,'',location.pathname+location.search);setTimeout(function(){try{if(window.opener&&!window.opener.closed)window.opener.focus();}catch(e){}window.close();},800);return;}` +
  `var x=q[k++];if(window.jQuery)jQuery(x[0]).trigger('click');else x[0].click();setTimeout(next,400);})();})();`;
// 外国招待馬の印(11/25 CodeX がローカルに入れたもの。11/29 ユーザーの指示で公開用にも)
// 馬名の右下に小さく父の名前(2026-12-14 ユーザーの指示)。予想 CSV の「父」は表示だけの列。無い(古い CSV の)ときは馬名だけ
// 馬名の前の印(12/20 ユーザーの指示): 馬記号(JV-Data コード表 2204。DB の所属・産地と突き合わせて意味を確かめたものだけ)。
// 予想 CSV に「馬記号コード」が無い古い CSV は、所属コード(3 地方・4 外国)から □地・□外 だけ出す
// 馬記号コード(JV-Data 仕様書 4.9.0.1 のコード表 2204 で 12/20 に確かめた)。c = ( ) の丸かっこ、s = [ ] の角かっこ
const HORSE_MARKS = { "01": [["c", "抽"]], "02": [["s", "抽"]], "03": [["c", "父"]], "04": [["c", "市"]], "05": [["c", "地"]], "06": [["c", "外"]], "07": [["c", "父"], ["c", "抽"]], "08": [["c", "父"], ["c", "市"]], "09": [["c", "父"], ["c", "地"]], "10": [["c", "市"], ["c", "地"]], "11": [["c", "外"], ["c", "地"]], "12": [["c", "父"], ["c", "市"], ["c", "地"]], "15": [["c", "招"]], "16": [["c", "招"], ["c", "外"]], "17": [["c", "招"], ["c", "父"]], "18": [["c", "招"], ["c", "市"]], "19": [["c", "招"], ["c", "父"], ["c", "市"]], "20": [["c", "父"], ["c", "外"]], "21": [["s", "地"]], "22": [["c", "外"], ["s", "地"]], "23": [["c", "父"], ["s", "地"]], "24": [["c", "市"], ["s", "地"]], "25": [["c", "父"], ["c", "市"], ["s", "地"]], "26": [["s", "外"]], "27": [["c", "父"], ["s", "外"]], "31": [["c", "持"]], "40": [["c", "父"], ["c", "外"], ["c", "地"]], "41": [["c", "父"], ["c", "外"], ["s", "地"]] };
const HORSE_MARK_TIPS = { c抽: "(抽) JRA が市場で買って抽せんで馬主に配ったサラブレッド系の内国産馬", s抽: "[抽] JRA が市場で買って抽せんで馬主に配ったアラブ系の内国産馬", c父: "(父) 父が内国産馬のサラブレッド系の馬", c市: "(市) 公認のせり市場で売買された馬((抽)以外)", c地: "(地) JRA の馬名登録の前に地方競馬で走ったことのある馬", c外: "(外) 外国産馬([外]以外)", c招: "(招) 国際招待・地方競馬招待の競走に招待された馬", s地: "[地] 地方競馬所属の馬", s外: "[外] 中央競馬に出る前に外国の競馬で走ったことのある外国産馬", c持: "(持) 持込馬(輸入された妊娠馬から生まれた馬)" };
function horseMarks(r) {
  const code = String(r["馬記号コード"] ?? "").trim().padStart(2, "0");
  const own = String(r["所属コード"] ?? "").trim();
  const marks = r["馬記号コード"] != null && String(r["馬記号コード"]).trim() !== "" ? HORSE_MARKS[code] || []
    : own === "3" ? [["s", "地"]] : own === "4" ? [["s", "外"]] : [];
  return marks.map(([shape, ch]) => `<span class="hmark ${shape}" title="${HORSE_MARK_TIPS[shape + ch]}">${ch}</span>`).join("");
}
// 性別・年齢(レース情報.csv の「性齢」= "馬番:牡3 …"。12/27 ユーザーの指示)。列の無い前の日は出さない
function sexAgeOf(rid, uma) {
  return String(state.info.get(rid)?.["性齢"] || "").split(" ").find(x => x.startsWith(+uma + ":"))?.split(":")[1] || "";
}
function horseNameSire(r) {
  const sire = String(r["父"] ?? "").trim();
  const link = `<a href="#" class="horse-rating-link" aria-haspopup="dialog" data-rid="${esc(r.race_id)}" data-uma="${esc(r.umaban)}" title="馬・調教師・馬主のレーティング">${esc(r.horse_name)}</a>`;
  const sa = sexAgeOf(r.race_id, r.umaban), name = link + (sa ? `<span class="sexage">${esc(sa)}</span>` : "");
  return horseMarks(r) + (sire ? `<span class="hn-sire"><span>${name}</span><span class="sire" title="父 ${esc(sire)}">${esc(sire)}</span></span>` : name);
}
function foreignHorseNote(r) {
  return String(r["所属コード"] ?? "").trim() === "4" ? ` <span class="chip warn" title="海外の走は予想用の過去走に十分反映されないため、評価の確度は低めです">外国招待・確度注意</span>` : "";
}
// 進路注意の印は、指数で3段階の濃さにする(2026-12-14 ユーザーの指示。80〜86 薄い・87〜93 ふつう・94 以上 濃い。12月の印 177 頭の指数の 1/3・2/3 点がほぼ 86・93)
function blockCautionLevel(x) { return x == null ? 2 : x >= 94 ? 3 : x >= 87 ? 2 : 1; }
// 個人POC用。一般公開用ではない。進路注意の表示切替を一般向け機能として公開しないこと。
// 12/19 ユーザーの指示: 出走馬の欄の✓で進路注意の印を出す・出さないを切り替える。最初は出さない(このブラウザに覚えておく)
function blockCautionOn() { try { return localStorage.getItem("keiba-viewer:blockCaution") === "1"; } catch (e) { return !!state.blockCautionOn; } }
function hasBlockCaution(rows) { return rows.some(r => String(r["進路注意"] ?? "").trim() === "注意"); }
function blockCaution(r) {
  if (!blockCautionOn() || String(r["進路注意"] ?? "").trim() !== "注意") return "";
  const lv = blockCautionLevel(num(r["進路注意_指数"]));
  return ` <span class="chip block-caution bc${lv}" title="進路注意 指数 ${esc(r["進路注意_指数"] ?? "-")}・${["", "弱", "中", "強"][lv]}(直線の入りで同じ進路のすぐ前に馬がいそうな度合い。80 以上で印。80〜86 は薄く・87〜93 はふつう・94 以上は濃く表示)。直線の入りで進路がふさがりやすい見込みです。勝率・予想順位・買い目には使っていない表示専用の注意印です" tabindex="0">進路注意</span>`;
}
function nkRaceId(rid) { return rid.slice(0, 4) + rid.slice(8, 16); }
// ---------- netkeiba(IPAT 連動馬券購入)への買い目の転記(2026-11-22 ユーザーの指示) ----------
// 「買い目候補」の買い目を、netkeiba の IPAT 連動馬券購入の画面に入れる(券種のタブ → 馬 → 金額 → 追加)。最後の「IPAT投票」(購入)は押さない。
// 拡張機能(1.2 以降)が入っていれば開いた画面で自動で入れる。無ければ開いた画面でブックマーク「買い目転記」を押す。中身は拡張機能の bets.js と同じ
const NK_BET_CODE = "(function () { var m = location.search.match(/[?&]kbb=([^&]+)/); if (!m) return; var d; try { d = JSON.parse(decodeURIComponent(m[1])); } catch (e) { alert(\"買い目転記: 買い目を読めませんでした\"); return; } var rid = (location.search.match(/race_id=(\\d+)/) || [])[1]; if (d.r && rid && d.r !== rid) { alert(\"買い目転記: レースが違います(ビューア \" + d.r + \" / このページ \" + rid + \")\"); return; } var q = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }; var tab = function (n) { return q(\"dl.shikibetu dd a\").filter(function (a) { return a.textContent.trim() === n; })[0]; }; var addBtn = function () { return q(\"button\").filter(function (x) { return x.textContent.trim() === \"追加\"; })[0]; }; var i = 0, ok = 0, yen = 0, ng = [], okNames = [], tries = 0, adds = 0, cancelled = false; var wbox = document.createElement(\"div\"); wbox.setAttribute(\"style\", \"position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:sans-serif\"); wbox.innerHTML = '<div style=\"background:#fff;color:#222;border-radius:12px;padding:22px 30px;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.4);min-width:280px\">' + '<div style=\"font-size:17px;font-weight:700;margin-bottom:8px\">予想ビューアから買い目を入れています</div>' + '<div id=\"kbbWaitMsg\" style=\"font-size:14px\">しばらくお待ちください(画面ができるのを待っています)</div>' + '<div style=\"font-size:12px;color:#666;margin-top:8px\">終わるまで画面に触らないでください。購入(IPAT投票)は押しません。</div>' + '<button id=\"kbbCancel\" style=\"margin-top:12px;padding:6px 18px;border-radius:6px;border:1px solid #999;background:#f4f4f4;cursor:pointer\">やめる</button></div>'; wbox.querySelector(\"#kbbCancel\").onclick = function () { cancelled = true; this.textContent = \"やめています…\"; this.disabled = true; }; var showWait = function (t) { if (!wbox.parentNode) document.body.appendChild(wbox); var m = wbox.querySelector(\"#kbbWaitMsg\"); if (m && t) m.textContent = t; }; var hideWait = function () { if (wbox.parentNode) wbox.parentNode.removeChild(wbox); }; var ordered = function (k) { return k === \"馬単\" || k === \"3連単\"; }; function clearSel() { q(\"td.Horse_Select input:checked\").forEach(function (x) { (x.parentNode.querySelector(\"label\") || x).click(); }); } function houshiki(name) { var a = q(\"dl.houshiki dd a, .houshiki a\").filter(function (x) { return x.textContent.trim() === name; })[0]; if (a) a.click(); return !!a; } function kensu() { var e = document.getElementById(\"kumiawase_kensu\"); return e ? +e.textContent.trim() : -1; } function step() { if (cancelled) return done(); if (i >= d.b.length) return done(); showWait(\"しばらくお待ちください(\" + (i + 1) + \" / \" + d.b.length + \" 件目)\"); var b = d.b[i++], form = !Array.isArray(b) && b.f; var kind = form ? b.kind : b[0], amt = form ? b.amt : b[2]; var name = form ? kind + \" フォーメーション \" + b.cols.map(function (c) { return c.join(\",\"); }).join(ordered(kind) ? \" → \" : \" - \") + \"(\" + b.n + \"点)\" : kind + \" \" + b[1].join(ordered(kind) ? \"→\" : \"-\"); var tb = tab(kind); if (!tb) { ng.push(name + \"(券種が無い)\"); return step(); } tb.click(); setTimeout(function () { if (!houshiki(form ? \"フォーメーション\" : \"通常\") && form) { d.b.splice.apply(d.b, [i, 0].concat(b.t.map(function (t) { return [kind, t, amt]; }))); return step(); } setTimeout(function () { var rows = q(\"tr.HorseList\").filter(function (tr) { return tr.getClientRects().length && tr.querySelector(\"td.Horse_Select\"); }); var byU = {}; rows.forEach(function (tr) { byU[String(+tr.cells[1].textContent.trim())] = tr; }); var miss = false; var pick = function (u, k) { var tr = byU[String(+u)]; if (!tr) { miss = true; return; } var cells = tr.querySelectorAll(\"td.Horse_Select\"), c = cells.length > 1 ? cells[k] : cells[0]; var inp = c && c.querySelector(\"input\"); if (!inp || inp.disabled) { miss = true; return; } if (!inp.checked) (c.querySelector(\"label\") || inp).click(); }; if (form) b.cols.forEach(function (col, k) { col.forEach(function (u) { pick(u, k); }); }); else b[1].forEach(pick); var money = document.querySelector(\"input[name=money]\"); if (money) { money.value = String(Math.max(1, Math.round(amt / 100))); [\"input\", \"keyup\", \"change\"].forEach(function (ev) { money.dispatchEvent(new Event(ev, { bubbles: true })); }); } setTimeout(function () { var add = addBtn(), pts = form ? b.n : 1; if (form && !miss && kensu() !== b.n) { clearSel(); d.b.splice.apply(d.b, [i, 0].concat(b.t.map(function (t) { return [kind, t, amt]; }))); return setTimeout(step, 500); } if (miss || !money || !add || /disabled/.test(add.className)) { ng.push(name + (miss ? \"(馬を選べない)\" : \"(追加できない)\")); clearSel(); return setTimeout(step, 500); } add.click(); adds++; ok += pts; yen += Math.max(1, Math.round(amt / 100)) * 100 * pts; if (form) okNames.push.apply(okNames, b.names); else okNames.push(name); setTimeout(step, 900); }, 600); }, 600); }, 900); } function done() { hideWait(); history.replaceState(null, \"\", location.pathname + location.search.replace(/&kbb=[^&]*/, \"\")); var got = stored() - base; if (got < adds) { ok = 0; okNames = []; ng.push(\"購入画面の記録に入っていない買い目がある(「IPAT投票」で「買い目が入力されていません」になる。ページを読み込み直して、もう一度送ってください)\"); } if (cancelled) ng.push(\"「やめる」で途中で止めた(残り \" + (d.b.length - i) + \" 件は入れていない。入れた分は投票内容に残っている)\"); try { if (typeof chrome !== \"undefined\" && chrome.runtime && chrome.runtime.id) chrome.runtime.sendMessage({ type: \"kbb-done\", ok: ok > 0, n: ok, yen: yen, ng: ng, okNames: okNames, id: d.id || \"\" }); } catch (e) {} alert(\"netkeiba の購入画面に買い目を \" + ok + \" 点入れました(合計 \" + yen.toLocaleString() + \" 円)。\" + (ng.length ? \"\\n入れられなかった・止めた: \" + ng.join(\"、\") : \"\") + \"\\n\\n右の「投票内容」で買い目と金額を確かめてから、ご自分で「IPAT投票」を押してください(このプログラムは購入を押しません)。\"); } var lsKey = \"ndi::bet_\" + rid; var stored = function () { try { var v = JSON.parse(localStorage.getItem(lsKey) || \"null\"); return v && v.list ? Object.keys(v.list).length : 0; } catch (e) { return 0; } }; var base = 0; (function wait() { if (document.body) showWait(); if (!tab(\"単勝\") || !document.querySelector(\"input[name=money]\")) { if (++tries > 40) { hideWait(); alert(\"買い目転記: 購入画面が出ませんでした(netkeiba にログインしているか・IPAT 連動の設定を確かめてください)\"); return; } return setTimeout(wait, 500); } setTimeout(function () { base = stored(); step(); }, 2500); })(); })();";
const NK_BET_BOOKMARKLET = "javascript:" + encodeURIComponent(NK_BET_CODE);
const NK_BET_KINDS = ["単勝", "複勝", "馬連", "ワイド", "馬単", "3連複", "3連単"];
// 買い目ごとの IPAT 送信の記録: { "馬連 4-14": { at, st: "sent" | "ok" | "ng" } }
function nkBetItemsOf(rid) { try { return JSON.parse(localStorage.getItem("keiba-viewer:nkBetItems:" + rid) || "{}"); } catch (e) { return {}; } }
function setNkBetItems(rid, names, st, at, amounts) {
  const m = nkBetItemsOf(rid);
  for (const n of names) m[n] = { at: at || m[n]?.at || "", st, amt: amounts?.[n] ?? m[n]?.amt };
  try { localStorage.setItem("keiba-viewer:nkBetItems:" + rid, JSON.stringify(m)); } catch (e) {}
}
function nkBetCell(v) {
  if (!v) return `<span class="dim">-</span>`;
  const am = v.amt ? `・${(+v.amt).toLocaleString()}円` : "";   // 送った金額も出す(2026-11-22 ユーザーの指示)
  if (v.st === "ok") return `<span class="hi" title="拡張機能で購入画面に入ったことを確かめた(${esc(v.at)} に送信。購入したかは分からない)">✔ ${esc(v.at)}${am}</span>`;
  if (v.st === "ng") return `<span class="down" title="購入画面に入れられなかった(${esc(v.at)} に送信)">✖ ${esc(v.at)}${am}</span>`;
  return `<span class="muted" title="購入画面に送った(入ったかはブックマークの方式では分からない)">送信 ${esc(v.at)}${am}</span>`;
}
function nkBetSentOf(rid) { try { return JSON.parse(localStorage.getItem("keiba-viewer:nkBetSent:" + rid) || "null"); } catch (e) { return null; } }
function nkBetSentTag(rid) {
  const v = nkBetSentOf(rid);
  return `<span class="nk-sent muted nk-bet-sent" title="netkeiba の購入画面に買い目を送った時刻(購入したかどうかは分からない)">${v ? `送信 ${esc(v.at)}(${v.n}点・${v.yen.toLocaleString()}円)` : "未送信"}</span>`;
}
async function sendBetsToNetkeiba(rid, onlySel = false) {
  // onlySel: ✓をつけた買い目だけ送る(2026-11-29 ユーザーの指示)。false は ✓に関係なく金額のある買い目を全部
  const all = basketOf(rid).filter(x => (!onlySel || x.sel !== false) && (+x.amount || 0) > 0 && ticketEligible(state.races.get(rid), x));
  const ok = all.filter(x => NK_BET_KINDS.includes(x.kind)), bad = all.filter(x => !NK_BET_KINDS.includes(x.kind));
  if (!ok.length) { alert("送れる買い目がありません(金額が 0 円の買い目"+(onlySel ? "と、チェックを外した買い目" : "")+"は送らない)"); return; }
  const sep = k => k === "馬単" || k === "3連単" ? "→" : "-";
  const yen = ok.reduce((a, x) => a + Math.max(100, Math.round(x.amount / 100) * 100), 0);
  const list = ok.map(x => `${x.kind} ${x.t.join(sep(x.kind))} ${Math.max(100, Math.round(x.amount / 100) * 100).toLocaleString()}円`).join("\n");
  const msg = `「買い目候補」の買い目を、netkeiba の IPAT 連動馬券購入の画面(${title(rid)})に入れます。

${list}

合計 ${ok.length}点・${yen.toLocaleString()}円` +
    (bad.length ? `
(送れない券種は送りません: ${bad.map(x => x.kind).join("・")})` : "") +
    `

※ 購入(「IPAT投票」)は押しません。入ったあと、netkeiba の画面で買い目と金額を確かめて、ご自分で「IPAT投票」を押してください。` +
    `
※ 拡張機能「予想ビューア 印・買い目転記」(1.4.0 以降)を入れていれば自動で入ります。入れていなければ、開いた画面でブックマーク「買い目転記」を押してください。` +
    `
※ ${NK_POPUP_NOTE}`;
  if (!(await nkConfirm(msg, false))) return;
  if (ok.some(x => !ticketEligible(state.races.get(rid), x))) { alert("確認中に出走馬・発売条件が変わりました。もう一度確認してください"); return; }
  // フォーメーションのまま送る(2026-11-23 ユーザーの指示)。フォーメーションの買い目が全部そろっていて、金額がすべて同じで、
  // ほかのフォーメーションと重なっていない(1つのフォーメーションからだけ入れた)ときだけ。ほかは1点ずつ
  const amtOf = x => Math.max(100, Math.round(x.amount / 100) * 100), keyOf = (k, t) => k + "|" + t.map(String).join("-");
  // 同じ買い目が別のフォーメーションにもあるので、フォーメーションの名前ごとに引く(11/23)
  const byKey = new Map(ok.filter(x => x.fsets?.length === 1).map(x => [x.fsets[0].label + "#" + keyOf(x.kind, x.t), x])), used = new Set(), payload = [];
  for (const x of ok) {
    const fs = x.fsets?.length === 1 ? x.fsets[0] : null;
    if (!fs || used.has(x)) continue;
    const exp = expandTickets(fs.kind, fs.cols), its = exp.map(t => byKey.get(fs.label + "#" + keyOf(fs.kind, t)));
    if (exp.length < 2 || its.some(y => !y || used.has(y)) || new Set(its.map(amtOf)).size !== 1) continue;
    its.forEach(y => used.add(y));
    payload.push({ f: 1, kind: fs.kind, cols: fs.cols.map(c => c.map(String)), amt: amtOf(its[0]), n: exp.length,
      names: its.map(y => y.kind + " " + y.t.join(sep(y.kind))), t: its.map(y => y.t.map(String)) });
  }
  for (const x of ok) if (!used.has(x)) payload.push([x.kind, x.t.map(String), +x.amount]);
  const data = encodeURIComponent(JSON.stringify({ r: nkRaceId(rid), id: rid, b: payload }));
  const w = window.open(`https://race.netkeiba.com/ipat/ipat.html?date=${rid.slice(0, 8)}&race_id=${nkRaceId(rid)}&kbb=${data}`, "_blank");
  if (!w) { nkPopupBlocked(); return; }
  const d = new Date();
  const items = ok.map(x => ({ kind: x.kind, t: x.t.map(String), amount: Math.max(100, Math.round(x.amount / 100) * 100), name: x.kind + " " + x.t.join(sep(x.kind)) }));
  setNkBetItems(rid, items.map(x => x.name), "sent", `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
    Object.fromEntries(items.map(x => [x.name, x.amount])));
  try { localStorage.setItem("keiba-viewer:nkBetSent:" + rid, JSON.stringify({ at: `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, n: ok.length, yen, items })); } catch (e) {}
  raceAll(".nk-bet-sent").forEach(x => x.outerHTML = nkBetSentTag(rid));
  if (!state.dayPage) keepScroll(() => renderRace(rid));   // 買い目候補の IPAT の列を新しくする(11/28: スクロールはそのまま)
}
// 買い目転記が成功したら、日別ページの「購入した馬券」に入れる(2026-11-22 ユーザーの指示。？から外せる。拡張機能 1.3 以降のときだけ。ブックマークでは結果が分からない)
function nkBetToBought() { try { return localStorage.getItem("keiba-viewer:nkBetToBought") !== "0"; } catch (e) { return true; } }
function setNkBetToBought(v) { try { localStorage.setItem("keiba-viewer:nkBetToBought", v ? "1" : "0"); } catch (e) {} }
function nkBetResult(r) {
  const sent = r.id ? nkBetSentOf(r.id) : null;
  if (r.id) {   // 買い目ごとの記録: 入ったもの ✔、入れられなかったもの ✖(名前の後ろの理由は除く)
    setNkBetItems(r.id, r.okNames || [], "ok");
    setNkBetItems(r.id, (r.ng || []).map(x => x.replace(/\(.*\)$/, "")), "ng");
  }
  let note = "";
  if (r.ok && r.id && sent?.items && nkBetToBought()) {
    const done = sent.items.filter(x => (r.okNames || []).includes(x.name) && ticketEligible(state.races.get(r.id), x));
    if (done.length) { sendToBought(r.id, done); note = ` 日別ページの「購入した馬券」に ${done.length}点入れました。`; }
  }
  nkToast(r.ok ? `✔ netkeiba の購入画面に買い目を ${r.n}点(${(r.yen || 0).toLocaleString()}円)入れました。netkeiba の画面で確かめて「IPAT投票」を押してください。${note}` +
    (r.ng?.length ? `(入れられなかった: ${r.ng.join("、")})` : "") : `✖ 買い目を入れられませんでした: ${(r.ng || []).join("、")}`, r.ok ? "ok" : "ng");
  keepScroll(() => { if (state.dayPage) render(); else if (state.current) renderRace(state.current); });   // 11/28: スクロールはそのまま。買い目候補の IPAT・購入した馬券の列も新しくする
}
function nkBetHelpHTML() {
  const pc = !window.matchMedia("(max-width: 760px)").matches;
  return `<p>「買い目候補」の買い目(金額が 0 円より大きいもの)を、netkeiba の IPAT 連動馬券購入の画面に入れる。<b>購入(「IPAT投票」)は押さない</b>ので、入ったあと netkeiba の画面で買い目と合計金額を確かめて、ご自分で押す。</p>` +
    `<p style="margin:8px 0"><label><input type="checkbox" ${nkBetToBought() ? "checked" : ""} onchange="setNkBetToBought(this.checked)"> 買い目を入れられたら、日別ページの「購入した馬券」にも入れる</label>` +
    `<br><span class="muted">拡張機能(1.3 以降)のときだけ。「入れられた」は netkeiba の購入画面に入ったことで、実際に「IPAT投票」で買ったかどうかは分からない。買わなかったときは「購入した馬券」から消す。</span></p>` +
    `<p>送れる券種: ${NK_BET_KINDS.join("・")}(枠連は送らない)。金額は 100円単位にそろえる。netkeiba にログインし、IPAT 連動の設定(IPAT の加入者番号などの登録)を済ませておく。</p>` +
    (pc ? `<h3>おすすめ(PC の Chrome): 拡張機能</h3><p>印転記と同じ拡張機能「予想ビューア 印・買い目転記」(1.2 以降)を入れておくと、開いた購入の画面で自動で買い目が入る。入れ方は、出走馬の欄の「netkeiba に印を転記」の ？ を見る(同じ zip)。</p>` +
      `<p style="margin:10px 0"><a class="nk-bm" href="${NK_EXT_ZIP}" download>拡張機能をダウンロード(zip)</a> <span class="muted">展開して chrome://extensions の「パッケージ化されていない拡張機能を読み込む」で入れる(前の版は上書きして ↻)</span></p><p>` +
      `今の状態: ${document.documentElement.dataset.kbmExt ? `拡張機能 ${esc(document.documentElement.dataset.kbmExt)}${parseFloat(document.documentElement.dataset.kbmExt) < 1.2 ? "(古い版。買い目転記には 1.2 への更新が要る)" : ""}` : "拡張機能は見つからない"}</p>` : "") +
    `<h3>${pc ? "補助: " : ""}ブックマーク「買い目転記」の登録</h3>` +
    `<p style="margin:10px 0"><a class="nk-bm" href="${esc(NK_BET_BOOKMARKLET)}" onclick="alert('ブックマークバーへドラッグして登録してください');return false;">買い目転記</a> <span class="muted">← これをブックマークバーへドラッグ</span></p>` +
    `<p class="muted">ドラッグできないときは、何かのページをブックマークに登録してから編集し、名前を「買い目転記」、URL に下の文をまるごと貼る。</p>` +
    `<textarea readonly style="width:100%;height:80px;font-size:11px" onclick="this.select()">${esc(NK_BET_BOOKMARKLET)}</textarea>` +
    `<h3>使い方</h3><ol><li>「買い目候補」に買い目を溜め、金額を決める。</li><li>「netkeiba(IPAT)に買い目を送る」を押し、確認で送る買い目と合計金額を確かめて OK。</li>` +
    `<li>netkeiba の IPAT 連動馬券購入の画面が新しいタブで開く。拡張機能があれば自動で、無ければブックマーク「買い目転記」を押すと、買い目が1点ずつ入る。</li>` +
    `<li>終わると「買い目を ○点入れました」と出る。右の「投票内容」で確かめて、ご自分で「IPAT投票」を押す。</li></ol>` +
    `<p>${NK_POPUP_NOTE}</p>`;
}
function nkConfirmOff() { try { return localStorage.getItem("keiba-viewer:nkNoConfirm") === "1"; } catch (e) { return false; } }
function setNkConfirmOff(v) { try { localStorage.setItem("keiba-viewer:nkNoConfirm", v ? "1" : "0"); } catch (e) {} }
// 印転記の確認(ブラウザの confirm の代わり。「次から表示しない」のチェック付き)
function nkConfirm(text, allowSkip = true) {
  return new Promise(resolve => {
    const d = document.createElement("dialog");
    d.className = "nk-confirm";
    d.innerHTML = `<div style="white-space:pre-wrap;line-height:1.6">${esc(text)}</div>` +
      (allowSkip ? `<label style="display:block;margin:12px 0 4px"><input type="checkbox" class="nkNoAsk"> 次から確認を表示しない(？の説明からいつでも戻せる)</label>` : "") +
      `<div class="row" style="justify-content:flex-end;gap:8px;margin-top:8px"><button class="nkNo">キャンセル</button><button class="nkYes on">OK(転記する)</button></div>`;
    document.body.appendChild(d);
    const end = v => { if (v && d.querySelector(".nkNoAsk")?.checked) setNkConfirmOff(true); d.close(); d.remove(); resolve(v); };
    d.querySelector(".nkYes").onclick = () => end(true);
    d.querySelector(".nkNo").onclick = () => end(false);
    d.addEventListener("cancel", e => { e.preventDefault(); end(false); });
    d.showModal();
  });
}
async function sendMarksToNetkeiba(rid) {
  const ms = marksOf(rid), rows = state.races.get(rid) || [];
  const list = rows.map(r => [String(+r.umaban), ms[String(r.umaban)] || ms[String(+r.umaban)]]).filter(([, m]) => m && m !== "-")
    .sort((a, b) => +a[0] - +b[0]);
  const bad = list.filter(([, m]) => !NK_MARK[m]);
  const txt = list.length ? list.map(([u, m]) => `${m} ${u}番`).join("・") : "(印なし。netkeiba の印を全部外します)";
  const msg = `このページで付けた印を、netkeiba のこのレース(${title(rid)})に転記します。

${txt}` +
    `${bad.length ? `
(netkeiba に無い印は送りません: ${bad.map(([u, m]) => m + u + "番").join("・")})` : ""}` +
    `

netkeiba で元々付けていた印は消えます(このページの印に置き換わります)。

OK を押すと netkeiba の出馬表を開きます。拡張機能「予想ビューア 印転記」を入れていれば、裏のタブで自動で転記して閉じ、この画面に結果を知らせます(入れていなければ、netkeiba の出馬表が開くので、そこでブックマーク「印転記」を押す)。

※ ${NK_POPUP_NOTE}`;
  // 確認を出さない設定(2026-11-22 ユーザーの指示「表示しないチェックボックス」「？のモーダルから後から選べる」)
  const ok = nkConfirmOff() ? true : await nkConfirm(msg);
  if (!ok) return;
  const m = Object.fromEntries(list.filter(([, x]) => NK_MARK[x]).map(([u, x]) => [u, NK_MARK[x]]));
  const data = encodeURIComponent(JSON.stringify({ r: nkRaceId(rid), m }));
  const url = `https://race.netkeiba.com/race/shutuba.html?race_id=${nkRaceId(rid)}#kbm=${data}`;
  // 拡張機能(1.1 以降)が入っていれば、裏のタブで転記して自動で閉じ、結果をこの画面に知らせる(2026-11-22 ユーザーの指示)
  if (document.documentElement.dataset.kbmExt && document.documentElement.dataset.kbmExt !== "1") {
    nkToast(`⏳ netkeiba に印を転記しています(裏のタブで。${title(rid)})…`, "wait");
    window.postMessage({ type: "kbm-send", url, id: rid }, "*");
    return;
  }
  const w = window.open(url, "_blank");
  if (!w) nkPopupBlocked(); else setNkSent(rid, "open");
}
// ポップアップがブロックされたとき(2026-11-22 ユーザーの指示: このサイトは解除するよう注意書き)
const NK_POPUP_NOTE = "ポップアップがブロックされた場合は、アドレスバーの右端に出るアイコンを押して、このサイトのポップアップとリダイレクトを「常に許可」にしてください(許可したあと、もう一度「netkeiba に印を転記」を押す)。";
function nkPopupBlocked() {
  nkToast("✖ netkeiba のタブが開けませんでした(ポップアップのブロック)。" + NK_POPUP_NOTE, "ng");
  alert("netkeiba のタブが開けませんでした。\n\n" + NK_POPUP_NOTE);
}
// 印を転記した時刻(レースごと。このブラウザに覚えておく。2026-11-22 ユーザーの指示「？の横に印を転記した時間を表示」)
function nkSentOf(rid) { try { return JSON.parse(localStorage.getItem("keiba-viewer:nkSent:" + rid) || "null"); } catch (e) { return null; } }
function setNkSent(rid, how) {
  const d = new Date(), v = { at: `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, how };
  try { localStorage.setItem("keiba-viewer:nkSent:" + rid, JSON.stringify(v)); } catch (e) {}
  raceAll(".nk-sent:not(.nk-bet-sent)").forEach(x => x.outerHTML = nkSentTag(rid));
}
function nkSentTag(rid) {
  const v = nkSentOf(rid);
  return `<span class="nk-sent muted" title="${v ? (v.how === "ext" ? "拡張機能で転記できた時刻" : "netkeiba の出馬表を開いた時刻(ブックマークでの転記)") : "まだ転記していない"}">${v ? (v.how === "ext" ? "転記 " : "開いた ") + esc(v.at) : "未転記"}</span>`;
}
function nkToast(text, kind) {
  // 転記中は画面の真ん中に「お待ちください」を出す(2026-11-22 ユーザーの指示)。結果が来たら消す
  let w = document.getElementById("nkWait");
  if (kind === "wait") {
    if (!w) { w = document.createElement("div"); w.id = "nkWait"; document.body.appendChild(w); }
    w.innerHTML = `<div class="nk-wait-box"><div class="nk-spin"></div><b>netkeiba に印を転記しています</b><div>しばらくお待ちください(ふつう 10〜20 秒)</div></div>`;
    clearTimeout(w._timer);
    w._timer = setTimeout(() => w.remove(), 70000);   // 拡張機能から返事が無いとき
    return;
  }
  if (w) w.remove();
  let t = document.getElementById("nkToast");
  if (!t) { t = document.createElement("div"); t.id = "nkToast"; document.body.appendChild(t); }
  t.className = "nk-toast " + (kind || "");
  t.innerHTML = `<div>${esc(text)}</div>` + (kind === "wait" ? "" : `<div class="nk-toast-x">押すと閉じる</div>`);
  t.onclick = () => { if (kind !== "wait") t.remove(); };
  clearTimeout(t._timer);
  if (kind === "ok") t._timer = setTimeout(() => t.remove(), 15000);   // 失敗の知らせは押すまで消さない
}
window.addEventListener("message", e => {   // 拡張機能からの転記の結果
  if (e.source !== window || !e.data || e.data.type !== "kbm-result") return;
  if (e.data.kind === "bets") return nkBetResult(e.data);   // 買い目転記の結果(拡張機能 1.3 以降)
  if (e.data.ok && e.data.id) setNkSent(e.data.id, "ext");
  nkToast(e.data.ok ? `✔ 転記できました: ${e.data.message || ""}` : `✖ 転記できませんでした: ${e.data.message || ""}`, e.data.ok ? "ok" : "ng");
});
function nkHelpHTML() {
  // 2026-11-22 ユーザーの指示: PC は拡張機能(自動で転記)を主に、ブックマークは補助。拡張機能の説明は PC の幅のときだけ出す
  const pc = !window.matchMedia("(max-width: 760px)").matches;
  const ext = `<h3>おすすめ(PC の Chrome): 拡張機能を入れる</h3>` +
    `<p>入れておくと、「netkeiba に印を転記」→ OK で、netkeiba の出馬表を<b>裏のタブで</b>開いて自動で印を付け、終わるとタブを閉じて、この画面の右下に結果を知らせる(画面は切り替わらない)。` +
    `ビューアから開いたページのときだけ動き、ふだんの netkeiba の閲覧では何もしない。</p>` +
    `<p style="margin:10px 0"><a class="nk-bm" href="${NK_EXT_ZIP}" download>拡張機能をダウンロード(zip)</a></p>` +
    `<ol><li>ダウンロードした zip を右クリック →「すべて展開」で展開する(中に netkeiba-marks というフォルダができる)。</li>` +
    `<li>Chrome のアドレスバーに <code>chrome://extensions</code> と入力して開く(リンクからは開けないので、下の枠を押してコピーして貼る)。` +
    `<input readonly value="chrome://extensions" onclick="this.select()" style="width:12em;margin-left:6px"></li>` +
    `<li>右上の「デベロッパー モード」をオンにする。</li><li>「パッケージ化されていない拡張機能を読み込む」を押し、展開した netkeiba-marks のフォルダを選ぶ。</li>` +
    `<li>一覧に「予想ビューア 印転記」が出れば完了。展開したフォルダは消さずに置いておく(消すと拡張機能が動かなくなる)。</li>` +
    `<li>ブックマークの方式(拡張機能なし)で netkeiba のタブが開かないときは、ポップアップのブロック。${NK_POPUP_NOTE}</li>` +
    `<li>前の版(1.0)を入れていた場合は、新しい zip を同じ場所に展開し直して上書きし、一覧の「予想ビューア 印転記」の更新ボタン(↻)を押す。この画面も読み込み直す。</li></ol>` +
    `<p class="muted">今の状態: ${document.documentElement.dataset.kbmExt ? `拡張機能 ${esc(document.documentElement.dataset.kbmExt)} を確認${document.documentElement.dataset.kbmExt === "1" ? "(古い版。裏で転記するには更新が要る)" : ""}` : "拡張機能は見つからない"}</p>`;
  const ask = `<p style="margin:8px 0"><label><input type="checkbox" ${nkConfirmOff() ? "" : "checked"} onchange="setNkConfirmOff(!this.checked)"> 転記の前に確認(送る印・元の印が消えること)を表示する</label></p>`;
  return `<p>このビューアで付けた印を、netkeiba の同じレースの印に転記する。</p>${ask}${pc ? ext : ""}<h3>${pc ? "補助: " : ""}ブックマーク(ブックマークレット)の登録${pc ? "(拡張機能を入れられないとき・携帯)" : ""}</h3>` +
    `<p><b>PC:</b> 下の「印転記」をブックマークバーへドラッグする(ブックマークバーが出ていなければ Ctrl+Shift+B)。</p>` +
    `<p style="margin:10px 0"><a class="nk-bm" href="${esc(NK_BOOKMARKLET)}" onclick="alert('ブックマークバーへドラッグして登録してください');return false;">印転記</a> <span class="muted">← これをブックマークバーへドラッグ</span></p>` +
    `<p class="muted">ドラッグできないときは、何かのページをブックマークに登録してから編集し、名前を「印転記」、URL に下の文をまるごと貼る。</p>` +
    `<textarea readonly style="width:100%;height:80px;font-size:11px" onclick="this.select()">${esc(NK_BOOKMARKLET)}</textarea>` +
    `<h3>使い方</h3><ol><li>レースのページの「netkeiba に印を転記」を押す。</li><li>確認のダイアログで、送る印と、netkeiba で元々付けていた印が消えることを確かめて OK を押す(キャンセルなら何もしない)。</li>` +
    `<li>netkeiba の出馬表が新しいタブで開く(netkeiba にログインしておく)。</li><li>拡張機能を入れていれば、裏のタブで自動で転記され、この画面の右下に結果が出る。入れていなければ、netkeiba の出馬表が開くので、ブックマークの「印転記」を押す。印が付いて「転記しました」と出て、OK を押すとそのタブが閉じて、元の予想ビューアのタブに戻る(保存が終わるまで少し待ってから閉じる)。</li></ol><p class="muted">2026-11-22 にタブを閉じる動きを足した。それより前に登録したブックマークは古いままなので、ブックマークの URL を上の文に入れ替える(または登録し直す)。</p>` +
    `<p>印の対応: ◎ → ◎、〇 → ◯、▲ → ▲、△ → △、★ → ☆、✓ → ✓、消 → 消。このページで印の無い馬は、netkeiba でも「--」(印なし)にする。</p>`;
}
function simpleView() {
  // 出走馬の簡易表示(このブラウザに覚えておく)
  // 2026-11-22 ユーザーの指示: PC も携帯も簡易表示を最初の表示にし、チェックは「詳細表示」(✓で前の PC の最初の表示)にした
  try { return localStorage.getItem("keiba-viewer:detail") !== "1"; } catch (e) { return !state.detail; }
}
function ticketSettlement(rid, kind, ticket, amount) {
  const rows = (state.pays.get(rid) || []).filter(r => r["券種"] === kind && num(r["払戻金"]) != null);
  const result = (status, per100) => ({ status, per100, back: per100 == null ? null : per100 * amount / 100 });
  if (!rows.length || rows.some(r => r["精算区分"] === "未確認")) return result("精算待ち", null);
  const pool = rows[0];
  const refunded = String(pool["返還馬番"] || "").split(",").filter(Boolean).map(Number);
  if (pool["精算区分"] === "返還" || ticket.some(u => refunded.includes(+u))) return result("返還", 100);
  if (pool["精算区分"] === "特払") return result("特払", num(pool["払戻金"]));
  const norm = us => (kind === "馬単" || kind === "3連単" ? us.map(Number) : us.map(Number).sort((a, b) => a - b)).join("-");
  const key = norm(ticket);
  const win = rows.find(r => norm(String(r["組み合わせ"]).split("-")) === key);
  return win ? result("的中", num(win["払戻金"])) : result("はずれ", 0);
}
function hitPayout(rid, kind, t) {   // 当たっていれば 100円あたりの払戻(返還・特払・はずれ・精算待ちは null)
  const s = ticketSettlement(rid, kind, t, 100);
  return s.status === "的中" ? s.per100 : null;
}
function settlementText(s) {
  return s.back > 0 ? s.status + " " + s.back.toLocaleString() + "円" : s.status;
}
function calcTicketResults(rid, kind, tickets) {
  const rows = tickets.map(r => ticketSettlement(rid, kind, r.t, r.a));
  if (!rows.length || rows.some((s, i) => tickets[i].a > 0 && s.back == null)) return null;
  return { rows, cost: tickets.reduce((s, r) => s + r.a, 0), back: rows.reduce((s, r) => s + (r.back || 0), 0) };
}
function reviewHits(rid, tickets) {
  // 取消の馬の入った買い目は、返還が決まるまで精算待ち、決まったら返還として入れる(日別ページの集計と同じ)
  tickets = tickets.filter(x => ["", "取消扱い"].includes(ticketExclusion(state.races.get(rid), x)) || ticketSettlement(rid, x.kind, x.t, 100).status === "返還");
  let cost = 0, back = 0, hit = 0, n = 0, pending = 0;
  for (const x of tickets) {
    const amt = num(x.amount) || 0;
    if (!amt) continue;
    const s = ticketSettlement(rid, x.kind, x.t, amt);
    if (s.back == null) { pending++; continue; }
    cost += amt; back += s.back; n++;
    if (s.status === "的中") hit++;
  }
  return { cost, back, hit, n, pending };
}
// 予想の質(0〜100点): 勝ち馬の対数損失と、予想順位と着順の順位相関と、1〜3着の馬に付けていた勝率の合計(馬券内。12/13 から)を、
// 検証期間(2019〜2023年)の全レースの中の位置にして平均する。
// 基準は回顧の CSV の「質の基準_勝ち馬」「質の基準_順番」「質の基準_馬券内」(0,1,…,100% 点)。馬券内の基準が無い古い回顧は2つの平均。計算は raceday.quality_values と同じ
function rankAvg(vals, desc) {
  const idx = vals.map((v, i) => [v, i]).sort((a, b) => desc ? b[0] - a[0] : a[0] - b[0]);
  const out = new Array(vals.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) out[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}
function corr(a, b) {
  const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : null;
}
function posIn(q, v) {
  // 0〜100% 点の並び q の中で、v が下から何%か(間は線形に補う)
  if (v <= q[0]) return 0;
  if (v >= q[q.length - 1]) return 100;
  const i = q.findIndex(x => x >= v);
  const lo = q[i - 1], hi = q[i];
  return (i - 1 + (hi > lo ? (v - lo) / (hi - lo) : 0.5)) * 100 / (q.length - 1);
}
function predictionQuality(rows, res, rv) {
  const qll = String(rv["質の基準_勝ち馬"] || "").split(",").filter(Boolean).map(Number);
  const qrho = String(rv["質の基準_順番"] || "").split(",").filter(Boolean).map(Number);
  const qt3 = String(rv["質の基準_馬券内"] || "").split(",").filter(Boolean).map(Number);
  if (qll.length < 2 || qrho.length < 2) return null;
  const juni = new Map(res.map(r => [String(+r["馬番"]), num(r["着順"])]));
  const xs = rows.map(r => ({ p: num(r["平均_勝率"]), j: juni.get(String(+r.umaban)) })).filter(x => x.p != null && x.j != null && x.j > 0);
  if (xs.length < 3) return null;
  const tot = xs.reduce((a, x) => a + x.p, 0);
  const winners = xs.filter(x => x.j === 1);
  if (!winners.length) return null;
  const ll = -Math.log(Math.max(1e-6, Math.max(...winners.map(x => x.p)) / tot));
  const rho = corr(rankAvg(xs.map(x => x.p), true), rankAvg(xs.map(x => x.j), false));
  if (rho == null) return null;
  const sWin = 100 - posIn(qll, ll), sOrder = posIn(qrho, rho);
  const top3 = xs.filter(x => x.j <= 3).reduce((a, x) => a + x.p, 0) / tot;   // 1〜3着の馬に付けていた勝率の合計
  const sTop3 = qt3.length >= 2 ? posIn(qt3, top3) : null;
  const score = sTop3 == null ? (sWin + sOrder) / 2 : (sWin + sOrder + sTop3) / 3;
  return { score: Math.round(score), sWin: Math.round(sWin), sOrder: Math.round(sOrder), sTop3: sTop3 == null ? null : Math.round(sTop3), top3, ll, rho };
}
const qualityWord = s => s >= 80 ? ["とても良く当たった", "up"] : s >= 60 ? ["良く当たった", "up"] : s >= 40 ? ["ふつう", "gray"] : s >= 20 ? ["外れた", "warn"] : ["大きく外れた", "down"];

function navQuality(rid, rows) {
  // レース一覧の「質」の印(レース回顧の予想の質。結果と回顧の CSV があるレースだけ)
  const res = state.results.get(rid), rv = state.review.get(rid);
  const q = res && rv ? predictionQuality(rows, res, rv) : null;
  if (!q) return "";
  const [word, tone] = qualityWord(q.score);
  return ` <span class="chip ${tone}" title="予想の質 ${q.score}/100(${word})">質${q.score}</span>`;
}

// ペースのずれ: 前半1000m が出せる距離は「基準より何秒速いか」の予想と実際の差(秒)。出せない距離は、予想のペース
// (前に行く3頭の前半の速さ)と実際のペース(後半3F − 前半3F)の、過去のレースの中の位置(速い方が大きい 0〜100)の差(目安)
function winGap(i, win) {
  // 勝ちタイムのずれ(実際 − 予想。秒)。予想の半分のレースが入る幅の中なら「ほぼ予想どおり」、1.5秒を超えると「大きく」
  const p = num(i?.["勝ちタイムの予想"]);
  if (p == null || win == null) return "";
  const gap = win - p, [lo, hi] = String(i["勝ちタイムの幅"] || "").split("〜").map(Number);
  const inside = lo && hi ? win >= lo && win <= hi : Math.abs(gap) <= 0.6;
  const word = inside ? "ほぼ予想どおり" : `${Math.abs(gap) > 1.5 ? "予想より大きく" : "予想より"}${gap < 0 ? "速い" : "遅い"}`;
  const tone = inside ? "up" : Math.abs(gap) > 1.5 ? "down" : "warn";
  return `<dt>勝ちタイムのずれ</dt><dd><span class="chip ${tone}">${word}</span> <b>${gap <= 0 ? "" : "+"}${gap.toFixed(1)}秒</b>` +
    `<span class="muted">(予想 ${clock(p)} → 実際 ${clock(win)})</span></dd>`;
}
function settleGap(rows, top3, n) {
  // 決着の予想(一番確率の高い形)と実際。実際は回顧の「決着」と同じ(1〜3着のうち4角で前だった頭数)
  const s = settleProbs(rows), pos = top3.map(lastPos).filter(v => v != null);
  if (!s || pos.length < 3) return "";
  const k = pos.filter(v => v <= Math.max(3, Math.round(n * 0.25))).length;
  const real = k >= 2 ? 0 : k === 1 ? 1 : 2, pred = s.p.indexOf(Math.max(...s.p));
  return `<dt>決着の形</dt><dd>予想 ${SETTLE[pred]}(${pct(s.p[pred], 0)}) → 実際 <b>${SETTLE[real]}</b> ` +
    `<span class="chip ${real === pred ? "up" : "warn"}">${real === pred ? "当たり" : "外れ"}</span>` +
    `<span class="muted">(実際の形に付けていた確率 ${pct(s.p[real], 0)})</span></dd>`;
}
// 回顧のペース(12/29〜): 前半3F を、同じコースの過去3年をクラスと馬場状態でそろえた基準と比べる。列の無い前の回顧は、前後半の差で決めた前の判定
function paceRow(rv, f3, l3) {
  const base = num(rv["ペースの基準"]), at = num(rv["ペースの位置"]), front = num(rv["前傾の位置"]);
  const chip = rv["ペース"] ? `<span class="chip ${/ハイ|速い/.test(rv["ペース"]) ? "warn" : /スロー/.test(rv["ペース"]) ? "" : "gray"}">${esc(rv["ペース"])}</span>` : "";
  if (base == null || at == null || f3 == null)
    return chip ? `<dt>ペース</dt><dd>${chip} <span class="muted">前半の速さ(後半3F − 前半3F)が、同じコースの過去3年 ${esc(rv["基準のレース数"])} レースの中で下から ${Math.round(front * 100)}%</span></dd>` : "";
  const gap = f3 - base, a = Math.abs(gap).toFixed(1), side = at >= 0.5 ? `速い方から ${Math.max(1, Math.round((1 - at) * 100))}%` : `遅い方から ${Math.max(1, Math.round(at * 100))}%`;
  let h = `<dt>ペース</dt><dd>${chip} <b>${a === "0.0" ? "基準どおり" : `基準より ${a}秒${gap < 0 ? "速い" : "遅い"}`}</b>` +
    ` <span class="muted">前半3F の基準 ${base.toFixed(1)}(同じコースの過去3年 ${esc(rv["基準のレース数"])} レースを、クラスと馬場状態をそろえて比べた値)。その中で${side}</span></dd>`;
  if (l3 != null) {
    const d = Math.round((l3 - f3) * 10) / 10, b = Math.abs(d).toFixed(1);
    h += `<dt>前後半</dt><dd><span class="chip gray">${d >= 1 ? "前傾" : d <= -1 ? "後傾" : "平均"}</span> ${b === "0.0" ? "前半3F と後半3F が同じ" : `前半3F が後半3F より ${b}秒${d > 0 ? "速い" : "遅い"}`}` +
      (front != null ? ` <span class="muted">同じコースの過去3年で、前半寄りの方から ${Math.max(1, Math.round((1 - front) * 100))}%</span>` : "") + `</dd>`;
  }
  return h;
}
function paceGap(r0, rv, t1000, t1000p) {
  const base = num(r0["前半1000mの基準"]);
  if (t1000 != null && t1000p != null && base != null) {
    const gap = t1000 - t1000p, a = Math.abs(gap);
    const word = a <= 0.3 ? "ほぼ予想どおり" : `${a > 1.0 ? "予想より大きく" : "予想より"}${gap < 0 ? "速い" : "遅い"}`;
    const tone = a <= 0.3 ? "up" : a > 1.0 ? "down" : "warn";
    const rel = d => Math.abs(d) < 0.05 ? "基準どおり" : `基準${d < 0 ? "−" : "+"}${Math.abs(d).toFixed(1)}秒`;
    return `<dt>ペースのずれ</dt><dd><span class="chip ${tone}">${word}</span> <b>${gap <= 0 ? "" : "+"}${gap.toFixed(1)}秒</b>` +
      `<span class="muted">(前半1000m 予想 ${t1000p.toFixed(1)}・${rel(t1000p - base)} → 実際 ${t1000.toFixed(1)}・${rel(t1000 - base)}。` +
      `1000m あたり ${(a / t1000p * 100).toFixed(1)}%)</span></dd>`;
  }
  const m = String(r0["ペース予想の目安"] || "").match(/(速い|遅い)方から上位(\d+)%/);
  const real = num(rv["ペースの位置"]) ?? num(rv["前傾の位置"]);
  if (!m || real == null) return "";
  const pred = m[1] === "速い" ? 100 - +m[2] : +m[2], act = Math.round(real * 100), gap = act - pred;
  const word = Math.abs(gap) <= 15 ? "ほぼ予想どおり" : `${Math.abs(gap) > 35 ? "予想より大きく" : "予想より"}${gap > 0 ? "速い" : "遅い"}`;
  const tone = Math.abs(gap) <= 15 ? "up" : Math.abs(gap) > 35 ? "down" : "warn";
  return `<dt>ペースのずれ</dt><dd><span class="chip ${tone}">${word}</span> <b>${gap >= 0 ? "+" : ""}${gap}</b>` +
    `<span class="muted">(ペースの位置 予想 ${pred} → 実際 ${act}。0〜100 で速いほど大きい。前半1000m が出せない距離なので目安)</span></dd>`;
}

function paceComparison(rid, rows) {
  const res = state.results.get(rid), rv = state.review.get(rid);
  if (!res || !rv || !rows.length) return "";
  const r0 = rows[0], info = state.info.get(rid), laps = String(rv["ラップ"] || "").split(",").filter(Boolean).map(Number);
  const pl = predictedLaps(r0, info), predLaps = pl && pl.laps.length === laps.length ? pl.laps : null;
  const top3 = res.filter(r => { const n = num(r["着順"]); return n != null && n >= 1 && n <= 3; });
  const predEsc = rows.filter(r => styleOf(r) === "逃").map(r => r.horse_name || r["馬名"]).filter(Boolean);
  const realEsc = res.filter(r => r["脚質"] === "逃").map(r => r["馬名"]).filter(Boolean);
  const predFront = rows.filter(r => ["逃", "先"].includes(styleOf(r))).length;
  const realFront = res.filter(r => ["逃", "先"].includes(r["脚質"])).length;
  const lines = paceGap(r0, rv, num(rv["前半1000m"]), num(r0["前半1000mの予想"])) +
    winGap(info, num(rv["勝ちタイム"])) + lapGap(laps, predLaps, pl?.marks || []) +
    (predLaps && laps.length ? `<dt>ラップ</dt><dd>予想 ${predLaps.map(v => v.toFixed(1)).join("-")}<br>実際 <b>${laps.map(v => v.toFixed(1)).join("-")}</b></dd>` : "") +
    settleGap(rows, top3, res.length) +
    (r0["ペース予想の目安"] && rv["ペース"] ? `<dt>ペース</dt><dd>予想 ${esc(String(r0["ペース予想の目安"]).split("(")[0])} → 実際 <b>${esc(rv["ペース"])}</b></dd>` : "") +
    (predEsc.length || realEsc.length ? `<dt>逃げ</dt><dd>予想 ${esc(predEsc.join("・") || "なし")} → 実際 <b>${esc(realEsc.join("・") || "-")}</b></dd>` : "") +
    (res.some(r => r["脚質"]) ? `<dt>逃げ・先行の頭数</dt><dd>予想 ${predFront}頭 → 実際 <b>${realFront}頭</b></dd>` : "");
  return lines ? `<div class="note"><b>結果との比較</b><dl class="rv">${lines}</dl>判定はレース回顧と同じ基準です。</div>` : "";
}

// k着以内の確率(予想 CSV の1〜5着の確率の合計。1〜5着の帯と同じ値)
const upTo = (r, k) => { const v = [...Array(k)].map((_, i) => num(r[`${i + 1}着の確率`])); return v.some(x => x == null) ? null : v.reduce((a, b) => a + b, 0); };

// 各馬のペースの推測(2026-11-30 ユーザーの指示)。先頭のラップは逃げた馬の通過タイムなので、後ろの馬のペースを馬ごとに出す。
// 前半(残り600mまで) = 走破タイム − 上がり3F。1000m通過・ラップの推定の作り方は ml/pace_est.py(12/28 に作り直し)
// レースレベル(推定。その4、12/20 ユーザーの指示「メンバーとタイムの2つ」)。2019〜2023年の同じ芝ダのレースの中の位置(0〜100、50 がふつう)
function levelWord(v) { return v == null ? "" : v >= 85 ? "かなり高い" : v >= 65 ? "高め" : v > 35 ? "ふつう" : v > 15 ? "低め" : "かなり低い"; }
// マウスオーバーの説明(12/21 ユーザーの指示「この項目が何を示すのかと確度の理由を表示」)。確度は 高・中・低 の目安
function levelTips(rid, lv) {
  const runners = num(lv["出走頭数"]), mn = num(lv["前走の指数がある頭数"]), tn = num(lv["指数のある1〜3着の頭数"]);
  const gt = num(lv["区分のレース数"]), gm = num(lv["区分のレース数(メンバー)"]) ?? gt;
  const baba = state.info.get(rid)?.["馬場状態"] || "";
  const pos = "2019〜2023年の同じ芝ダのレースの中の位置(0〜100、50 がふつう、高いほどレベルが高い)";
  const LV = ["低", "中", "高"];
  let mc = null, mWhy = "", tc = null, tWhy = "";
  if (runners != null && mn != null) {
    const r = runners ? mn / runners : 0;
    // 12/21 Codex Rv: 下げる理由は指数の網羅率(指数のある馬が5頭未満なら、平均に使う頭数そのものが少ない)
    [mc, mWhy] = mn < 5 ? [0, `過去に指数のある馬が ${mn}/${runners} 頭だけで、平均に使う馬が5頭に満たない`]
      : r < 0.5 ? [0, `過去に指数のある馬は ${mn}/${runners} 頭で、指数の無い馬(新馬など)の力が入っていない`]
      : r < 0.8 ? [1, `過去に指数のある馬は ${mn}/${runners} 頭(指数の無い馬の力は入っていない)`] : [2, `過去に指数のある馬が ${mn}/${runners} 頭`];
  }
  if (tn != null) {
    [tc, tWhy] = tn < 3 ? [0, `指数のある1〜3着が ${tn} 頭だけ(基準タイムの無い条件など)`]
      : /^(重|不良)$/.test(baba) ? [1, `指数のある1〜3着 ${tn} 頭の平均。馬場が${baba}で、指数の基準(同じ馬場状態の過去3年)のレースが少ないことがある`]
      : [2, `指数のある1〜3着 ${tn} 頭の平均(ただしペースが遅いと馬の力より低く、速いと高く出る)`];
  }
  const conf = (c, why) => c == null ? "\n確度: このレースの CSV に確度の材料が無い(古い版)" : `\n確度 ${LV[c]}: ${why}`;
  // 補正版: 区分のレースが少なくて芝ダ・クラスに広げたときは確度を一段下げる
  const adjConf = (c, why, g) => c == null || g == null ? conf(c, why)
    : g < 0 ? conf(Math.max(0, c - 1), `${why}。区分(${lv["区分"] || ""})の過去のレースが少ないので、同じ芝ダ・クラスの ${-g} レースと比べた(一段下げた)`)
    : conf(c, `${why}。比べた区分(${lv["区分"] || ""})の過去のレースは ${g} レース`);
  const mDef = `メンバー: 出走馬それぞれの前日までの指数のある近5走(芝ダを問わない)の走破タイム指数の最高値の、上位5頭の平均。発走前に分かる。${pos}。`;
  const tDef = `タイム: 1〜3着の走破タイム指数(同じ競馬場・芝ダ・距離・馬場状態の前の3年の平均タイムとの差)の平均。${pos}。時計がかかる馬場では低く出やすい(ラップの右の「時計」を参照)。`;
  const adj = "年齢・クラス補正: 同じ芝ダ・年齢(2歳・3歳・古馬)・クラスのレースの中の位置。\n";
  return { m: mDef + conf(mc, mWhy), t: tDef + conf(tc, tWhy),
    ma: adj + mDef + adjConf(mc, mWhy, gm), ta: adj + tDef + adjConf(tc, tWhy, gt) };
}
function levelHTML(rid) {
  const lv = state.level?.get(rid);
  if (!lv) return "";
  const m = num(lv["メンバー"]), t = num(lv["タイム"]);
  const ma = num(lv["メンバー(年齢・クラス補正)"]), ta = num(lv["タイム(年齢・クラス補正)"]);
  if (m == null && t == null) return "";
  const tips = levelTips(rid, lv);
  const one = (label, v, ix, tip = "") => `<span class="ql" title="${esc(tip)}">${label}</span><b class="qs" title="${esc(tip)}">${v == null ? "-" : v}</b>` +
    (v == null ? "" : `<span class="chip ${v >= 65 ? "up" : v <= 35 ? "gray" : ""}" title="${esc(tip)}" style="cursor:help">${levelWord(v)}</span>`) +
    (ix != null ? ` <span class="dim">(指数 ${ix >= 0 ? "+" : ""}${ix.toFixed(2)})</span>` : "");
  return `<div class="quality" data-pop="レースレベル"><span class="ql">レースレベル(推定)</span>${one("メンバー", m, num(lv["メンバーの指数"]), tips.m)} ${one("タイム", t, num(lv["タイムの指数"]), tips.t)}` +
    (ma != null || ta != null ? `<div style="margin-top:4px;flex-basis:100%;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px"><span class="ql">年齢・クラス補正${lv["区分"] ? `(${esc(lv["区分"])})` : ""}</span>${one("メンバー", ma, null, tips.ma)} ${one("タイム", ta, null, tips.ta)}</div>` : "") +
    `<div class="note" style="margin-top:4px">2019〜2023年の同じ${esc(lv["芝ダ"] || "芝ダ")}のレースの中の位置(0〜100、50 がふつう、高いほどレベルが高い)。` +
    `メンバーは発走前に分かる値で、出走馬の前日までの近5走の走破タイム指数の最高値の上位5頭の平均。` +
    `タイムは1〜3着の走破タイム指数(競馬場・芝ダ・距離・馬場状態ごとの前の3年の平均タイムとの差)の平均。どちらも目安。上の段は年齢・クラスを補正しないので、2歳戦は低く、重賞は高く出やすい。` +
    `下の段(年齢・クラス補正)は、同じ芝ダ・年齢(2歳・3歳・古馬)・クラスのレースの中の位置(その区分が50レース未満なら、同じ芝ダ・クラスの中)。</div></div>`;
}
function travelTd(v, min) {
  if (v == null) return "-";
  const d = min != null ? v - min : null;
  return `${Math.round(v).toLocaleString()}m${d != null && d >= 0.5 ? ` <span class="dim" title="このレースでいちばん短い馬(${Math.round(min).toLocaleString()}m)より何m長く走るか">+${Math.round(d)}</span>` : ""}`;
}
// コーナー通過順位(12/26 ユーザーの指示「レース回顧には推定、展開予想には予想のコーナー通過順位を」)。書き方は JRA の表記に合わせる:
// 「,」1馬身以上2馬身未満・「-」2〜5馬身・「=」5馬身以上・( ) は1馬身未満で並んだ馬群(内側の馬番から)・* は馬群の先頭。
// 差の数字は各馬のペースの CSV の目安(並び 0.2・「,」0.7・「-」2・「=」5。ml/pace_est.py)の尺度で、間の値で区切る
const CORNER_CUT = [0.45, 1.35, 3.5];
// list: [{u: 馬番, gap: 先頭からの差}]。star: 先頭の馬群に付ける * の馬番(無ければ付けない)。inner: 馬群の中を馬番の順に並べる(予想)。cls: 馬番 → p1〜p3
function cornerLine(list, { star = null, inner = false, cls = () => "" } = {}) {
  const s = [...list].sort((a, b) => a.gap - b.gap || a.u - b.u), groups = [];
  s.forEach((x, i) => {
    const d = i ? x.gap - s[i - 1].gap : 0;
    const g = groups[groups.length - 1];
    if (i && d < CORNER_CUT[0] && (!inner || x.gap - g.top < 0.9)) g.h.push(x.u);   // 予想は細かい差が続くので、1つの馬群の幅に上限を付ける
    else groups.push({ sep: !i ? "" : d < CORNER_CUT[1] ? "," : d < CORNER_CUT[2] ? "-" : "=", h: [x.u], top: x.gap });
  });
  const one = u => { const c = cls(u); return c ? `<span class="${c}">${u}</span>` : String(u); };
  return groups.map((g, i) => {
    if (inner) g.h.sort((a, b) => a - b);
    const pack = g.h.length > 1, prevPack = i > 0 && groups[i - 1].h.length > 1;
    const sep = g.sep === "," && (pack || prevPack) ? "" : g.sep;      // JRA の表記と同じく、( ) の隣の「,」は書かない
    return sep + (i ? "<wbr>" : "") + (pack ? `(${g.h.map(u => (i === 0 && u === star ? "*" : "") + one(u)).join(",")})` : one(g.h[0]));
  }).join("");
}
function cornerTable(head, lines, names, note) {
  if (!lines.length) return "";
  return `<div class="cnr"><h4>${head}</h4><table>${lines.map(([k, t]) => `<tr><th>${k}コーナー</th><td>${t}</td></tr>`).join("")}</table>` +
    `<details><summary>${names.map((n, i) => `<span class="p${i + 1}">${n}</span>`).join(" ")}　記号の見方</summary><dl>` +
    `<dt>,</dt><dd>前の馬との間が1馬身以上2馬身未満(馬群の( )の隣では省く)</dd><dt>-</dt><dd>2馬身以上5馬身未満</dd><dt>=</dt><dd>5馬身以上</dd>` +
    `<dt>( )</dt><dd>1馬身未満の間隔で並んだ馬群。内側の馬番から</dd><dt>*</dt><dd>先頭の馬群の中で、先頭の馬</dd></dl>${note}</details></div>`;
}
// レース回顧: 各馬のペースの CSV にある「コーナーごとの先頭からの差」から並びを組み直す
function reviewCornersHTML(rid, res) {
  const pe = state.paceEst.get(rid);
  if (!pe?.length) return "";
  const by = new Map(res.map(r => [+r["馬番"], r]));
  const ks = [1, 2, 3, 4].filter(k => pe.some(r => num(r[`${k}角の差_馬身`]) != null));
  const lines = ks.map((k, i) => {
    const list = pe.map(r => ({ u: +r["馬番"], gap: num(r[`${k}角の差_馬身`]) })).filter(x => x.gap != null);
    // 先頭の馬: 結果の「通過」(終わりが4コーナー)でこのコーナーが1番手の馬が1頭だけなら、その馬
    // 競走中止の馬は通過が途中までなので、頭から数える
    const top = list.filter(x => { const v = String(by.get(x.u)?.["通過"] || "").split("-").filter(Boolean); return +v[Math.max(0, v.length - ks.length) + i] === 1; });
    return [k, cornerLine(list, { star: top.length === 1 ? top[0].u : null, cls: u => { const j = num(by.get(u)?.["着順"]); return j >= 1 && j <= 3 ? `p${j}` : ""; } })];
  });
  return cornerTable("コーナー通過順位(推定)", lines, ["1着", "2着", "3着"], `<div class="note">レースの通過順位の区切りから出した目安の差を並べ直したもの。</div>`);
}
// 最初に通過順位が付くコーナー(2019〜2023年の成績で確かめた。新潟の芝1000mは直線だけなので無い)
function firstCorner(jyo, turf, dist, outer) {
  if (!dist || (turf && jyo === "04" && dist === 1000)) return null;
  if (!turf) return dist <= 1600 ? 3 : 1;
  if (dist === 1500 || (dist === 1600 && (jyo === "06" || jyo === "07")) || (jyo === "05" && (dist === 1800 || dist === 2000))) return 2;
  if (dist <= 1600 || (dist === 1800 && ["04", "08", "09"].includes(jyo)) || (jyo === "04" && dist === 2000 && outer)) return 3;
  return 1;
}
// 先頭から最後方までの長さ ÷ (頭数 − 1)。上の尺度での中央値(2023年1〜6月)。[9頭以下, 13頭以下, 14頭以上]
const CORNER_SPREAD = { "芝": [[.84, .68, .60], [.61, .54, .53]], "ダート": [[.90, .77, .68], [.88, .71, .67]] };
// 展開予想図(12/26 ユーザーの指示。置き場所は展開予想のカードの中)。図は sim/formation_view.js、値が無い日も枠番だけで出す
function setupFormation(rid, rows) {
  const el = document.getElementById("formationView"), view = window.FormationView;
  if (!el) return;
  if (!view) { el.remove(); return; }
  try {
    const list = activeRows(rows), extra = state.formation?.get(rid);
    const race = view.fromRows(rid, list, state.info.get(rid), list.map(r => ({ ...extra?.get(String(+r.umaban)), umaban: r.umaban, "枠番": frameOf(rid, r.umaban, rows) })));
    if (!race) { el.remove(); return; }
    view.mount(el, race, title(rid));
    // 自動の読み直しで作り直しても、見ていた場面のままにする
    if (state.formationScene?.rid === rid) {
      el.querySelector(`button[data-s="${state.formationScene.s}"]`)?.click();
      el.querySelectorAll(".fv-h").forEach(g => { g.style.transition = "none"; });   // 読み直しのたびに馬を動かさない
    }
    el.addEventListener("click", e => { const b = e.target.closest?.("button[data-s]"); if (b) state.formationScene = { rid, s: b.dataset.s }; });
  } catch (e) { console.error("展開予想図", e); el.remove(); }
}
// 展開予想: 最初のコーナーと4コーナーの位置の予想(0 = 先頭、1 = 最後方)を、その頭数でふつうの隊列の長さに広げて並べる。間のコーナーは2つの間をとる
function predictedCornersHTML(rid, rows) {
  const info = state.info.get(rid) || {}, surf = info["芝ダ"] || rows[0]?.["芝ダ"], sp = CORNER_SPREAD[surf];
  const k0 = sp && firstCorner(rid.slice(8, 10), surf === "芝", num(info["距離"]), info["内外"] === "外");
  const h = activeRows(rows).map(r => ({ u: +r.umaban, a: num(r["前半の位置の予想"]), b: num(r["4角の位置の予想"]), rank: num(r["平均_順位"]) })).filter(x => x.a != null && x.b != null);
  if (!k0 || h.length < 2) return "";
  const size = h.length <= 9 ? 0 : h.length <= 13 ? 1 : 2;
  const stretch = (key, per) => { const v = h.map(x => x[key]), lo = Math.min(...v), w = Math.max(...v) - lo; return v.map(x => w > 0 ? (x - lo) / w * per * (h.length - 1) : 0); };
  const A = stretch("a", sp[0][size]), B = stretch("b", sp[1][size]);
  const lines = [];
  for (let k = k0; k <= 4; k++) {
    const t = (k - k0) / (4 - k0), list = h.map((x, i) => ({ u: x.u, gap: A[i] * (1 - t) + B[i] * t }));
    const lo = Math.min(...list.map(x => x.gap));
    list.forEach(x => { x.gap -= lo; });
    lines.push([k, cornerLine(list, { inner: true, star: list.find(x => x.gap === 0).u, cls: u => { const j = h.find(x => x.u === u).rank; return j >= 1 && j <= 3 ? `p${j}` : ""; } })]);
  }
  return cornerTable("コーナー通過順位(予想)", lines, ["予想1位", "予想2位", "予想3位"],
    `<div class="note">各馬の最初のコーナーと4コーナーの位置の予想を並べたもの。間のコーナーは2つの間をとった目安。馬の間隔は、同じくらいの頭数のレースのふつうの隊列の長さに合わせた目安で、馬群の中は馬番の順。</div>`);
}
function paceEstHTML(rid, res) {
  const pe = state.paceEst.get(rid);
  if (!pe?.length) return "";
  const name = new Map(res.map(r => [String(+r["馬番"]), r["馬名"]]));
  const rows = [...pe].sort((a, b) => (num(a["前半_残り600まで"]) ?? 999) - (num(b["前半_残り600まで"]) ?? 999));
  const t1 = rows.map(r => num(r["推定_1000m通過"])).filter(v => v != null);
  const has1000 = t1.length > 0, key = has1000 ? "推定_1000m通過" : "前半_残り600まで";
  const vals = rows.map(r => num(r[key])).filter(v => v != null).sort((a, b) => a - b);
  const med = vals.length ? vals[Math.floor((vals.length - 1) / 2)] : null;
  const lead = vals[0], second = vals[1];
  const corners = [1, 2, 3, 4].filter(k => rows.some(r => num(r[`${k}角の差_馬身`]) != null));
  const label = has1000 ? "1000m通過(推定)" : "前半(残り600mまで)";
  const tv = state.travel?.get(rid), tvMin = tv ? Math.min(...[...tv.values()].filter(v => v != null)) : null;   // 推定走行距離(その3、12/20)
  // その時の通過順位(12/21 ユーザーの指示「前半～4角の差までの列(先頭との差は除く)にその時の通過順位をつけて」)。
  // 前半・1000m・600m通過は速い順、上がり3F は速い順(上がりの順位)、コーナーは先頭からの差の小さい順。同じ値は同じ順位
  const rankOf = col => { const v = rows.map(r => num(r[col])).filter(x => x != null);
    return x => x == null ? null : 1 + v.filter(y => y < x - 1e-9).length; };
  const rk = Object.fromEntries(["前半_残り600まで", "推定_1000m通過", "推定_600m通過", "上がり3F", ...[1, 2, 3, 4].map(k => `${k}角の差_馬身`)].map(c => [c, rankOf(c)]));
  const withRank = (col, text, r) => { const n = rk[col](num(r[col])); return n == null ? text : `${text} <span class="dim" title="その時の順位(推定)">(${n})</span>`; };
  let h = `<div class="card" data-shut="1" style="margin-top:8px"><h3>各馬のペース(推測)</h3>` +
    `<div class="kpis">` + kpi(lead != null ? lead.toFixed(1) : "-", `先頭の${label}`) + kpi(second != null ? second.toFixed(1) : "-", `2番目に速い馬の${label}`) +
    kpi(med != null ? med.toFixed(1) : "-", `真ん中の馬の${label}`) +
    kpi(lead != null && med != null ? `+${(med - lead).toFixed(1)}秒` : "-", "先頭と真ん中の差") + `</div>` +
    `<div class="scroll" style="max-height:360px;overflow-y:auto"><table class="domsort"><tr><th class="n">着</th><th class="n mark-col" title="出走馬の表などで自分で付けた印(◎ 〇 ▲ △ ★ ✓ 消)。印の順で並べられる">印</th><th class="n">馬番</th><th>馬名</th><th class="n" title="レース再現(3D)の結果モードと同じ計算で出した、その馬が走った道のり(内ラチから外へ回った分を含む)。右の +○ は一番短い馬との差(m)。競走中止・模型の無い競馬場は「-」">推定<br>走行距離</th><th class="n" title="走破タイム − 上がり3F">前半(残り600まで)</th>` +
    `<th class="n" title="先頭の前半との差(秒)">先頭との差</th>${has1000 ? `<th class="n">1000m通過(推定)</th>` : ""}<th class="n">600m通過(推定)</th><th class="n">上がり3F</th>` +
    corners.map(k => `<th class="n" title="コーナー通過順位の区切りから出した、先頭からのおおよその馬身">${k}角の差</th>`).join("") + `<th class="nosort">推定ラップ</th></tr>`;
  for (const r of rows) {
    h += `<tr><td class="n">${esc(r["着順"] ?? "")}</td>${rvMarkTd(rid, r["馬番"])}<td class="n">${umaBadge(r["馬番"], rid, res)}</td><td style="white-space:nowrap">${esc(name.get(String(+r["馬番"])) || "")}</td>` +
      `<td class="n" data-sort="${tv?.get(String(+r["馬番"])) ?? ""}">${travelTd(tv?.get(String(+r["馬番"])), tvMin)}</td>` +
      `<td class="n">${withRank("前半_残り600まで", fix(num(r["前半_残り600まで"])), r)}</td><td class="n">${num(r["先頭との前半の差"]) != null ? "+" + num(r["先頭との前半の差"]).toFixed(1) : "-"}</td>` +
      (has1000 ? `<td class="n">${withRank("推定_1000m通過", `<b>${fix(num(r["推定_1000m通過"]))}</b>`, r)}</td>` : "") +
      `<td class="n">${withRank("推定_600m通過", fix(num(r["推定_600m通過"])), r)}</td><td class="n">${withRank("上がり3F", fix(num(r["上がり3F"])), r)}</td>` +
      corners.map(k => `<td class="n">${num(r[`${k}角の差_馬身`]) != null ? withRank(`${k}角の差_馬身`, num(r[`${k}角の差_馬身`]).toFixed(1), r) : "-"}</td>`).join("") +
      `<td class="dim" style="font-size:11px;white-space:nowrap">${esc(String(r["推定ラップ"] || "").replace(/,/g, "-"))}</td></tr>`;
  }
  return h + `</table></div><div class="note">先頭のラップ(レースのラップ)は、その地点を先頭で通った馬のタイム。前半は 走破タイム − 上がり3F でほぼ正確。` +
    `1000m・600m通過とラップは、先頭のラップに、各コーナーの差と残り600mの差から出した先頭との差を足した推定(0.1秒に丸める前の合計は走破タイムと上がり3Fに一致)。` +
    `コーナーの記録が無いレースや短い距離では、先頭のラップの形をその馬の前半・上がりに合わせて伸ばしている。` +
    `コーナーの差は通過順位の区切り(並び 0.2・「,」0.7・「-」2・「=」5 馬身)から出した目安。前半の速い順。` +
    `( )の数はその時の順位(前半・通過は速い順、上がり3F は上がりの速い順、コーナーは先頭からの差の小さい順で、並んで通った馬も通過順位の並びどおり。競走中止の馬は数えない)。` +
    `推定走行距離はレース再現(3D)の結果モードと同じ計算(通過順位・上がりから作った位置取りで、外を回った分を足す)の目安。` + "</div></div>";
}
function renderReview(rid, rows) {
  const res = state.results.get(rid);
  if (!res) return "";
  const rv = state.review.get(rid) || {}, r0 = rows[0];
  const pred = new Map(rows.map(r => [String(+r.umaban), r]));
  const fin = res.filter(r => num(r["着順"]) != null);
  const n = res.length;
  // --- レース内容 ---
  const laps = String(rv["ラップ"] || "").split(",").filter(Boolean).map(Number);
  const f3 = num(rv["前半3F"]), l3 = num(rv["後半3F"]), bf3 = num(rv["基準_前半3F"]), bl3 = num(rv["基準_後半3F"]);
  const win = num(rv["勝ちタイム"]), bwin = num(rv["基準_勝ちタイム"]);
  const top3 = fin.filter(r => num(r["着順"]) <= 3);
  const corners = top3.map(lastPos).filter(v => v != null);
  const front = corners.filter(v => v <= Math.max(3, Math.round(n * 0.25))).length;
  const shape = !corners.length ? "" : front >= 2 ? "前に行った馬が残った(前残り)" : front === 0 ? "後ろからの馬が上位を占めた(差し・追込)" : "前と後ろが混ざった決着";
  const umaPos = top3.map(r => num(r["馬番"]) / n).filter(v => v != null);
  const inner = umaPos.length ? umaPos.reduce((a, b) => a + b) / umaPos.length : null;
  const lane = inner == null ? "" : inner < 0.4 ? "内の馬番が上位" : inner > 0.65 ? "外の馬番が上位" : "馬番の偏りは小さい";
  const fastest = Math.min(...fin.map(r => num(r["上がり3F"])).filter(v => v != null));
  const fastHorses = fin.filter(r => num(r["上がり3F"]) === fastest);
  const q = predictionQuality(rows, res, rv);
  let h = `<div class="card review" data-pop="レース回顧"><h3>レース回顧${updTag(["回顧", "結果", "払戻"], rid)}${raceSimLinks(rid, true)}${jraResultLink(rid)}</h3>`;
  if (q) {
    const [word, tone] = qualityWord(q.score);
    h += `<div class="quality"><span class="ql">予想の質</span><b class="qs">${q.score}</b><span class="muted">/100</span>` +
      `<span class="chip ${tone}">${word}</span><span class="muted">勝ち馬の確率 ${q.sWin} 点(勝率 ${pct(Math.exp(-q.ll))})・` +
      `順番の当たり方 ${q.sOrder} 点(予想順位と着順の相関 ${q.rho.toFixed(2)})` +
      (q.sTop3 != null ? `・馬券内の当たり方 ${q.sTop3} 点(1〜3着の馬の勝率の合計 ${pct(q.top3)})` : "") + `</span>` +
      `<div class="bar"><i style="width:${q.score}%"></i></div></div>`;
  }
  h += levelHTML(rid);
  const pl = predictedLaps(r0, state.info.get(rid));
  const predLaps = pl && pl.laps.length === laps.length ? pl.laps : null;
  const lapMk = pl && pl.marks.length === laps.length ? pl.marks : (num(state.info.get(rid)?.["距離"]) ? lapMarks(num(state.info.get(rid)["距離"]), laps.length) : laps.map((_, i) => 200 * (i + 1)));
  const lb = lapBase(state.info.get(rid));
  // ラップはレース内容から分けて、回顧の中の独立した欄にする(レース内容と予想との乖離は、その下で上をそろえて並べる)
  const rclock = reviewClockHTML(rid);   // 時計(勝ちタイム)と馬場指数(12/21)。ラップの右(狭い画面では下)
  if (laps.length || rclock) h += `<div class="grid2 rvgrid lapgrid">` +   // 下の「レース内容 / 予想との乖離」と同じ2列にして、左端をそろえる(12/26)
    (laps.length ? `<div class="lapsec" style="min-width:0"><h4>ラップ</h4>` + lapText(laps, f3, l3) + lapBaseTabs(state.info.get(rid)) +
    `<div class="scroll">${lapChart(laps, predLaps, lapMk, lb?.laps, lb)}</div></div>` : "") +
    (rclock ? `<div style="min-width:0"><div style="max-width:520px">${rclock}</div></div>` : "") + `</div>`;
  h += `<div class="grid2 rvgrid"><div><h4>レース内容</h4><dl class="rv">` +
    (f3 != null ? `<dt>前半3F</dt><dd><b>${f3.toFixed(1)}</b> ${diffTxt(f3, bf3)}${judgeChip(rv, "前半3F", f3)}${baseList(rv, "前半3F", f3, v => v.toFixed(1))}</dd>` : "") +
    (l3 != null ? `<dt>後半3F</dt><dd><b>${l3.toFixed(1)}</b> ${diffTxt(l3, bl3)}${judgeChip(rv, "後半3F", l3)}${baseList(rv, "後半3F", l3, v => v.toFixed(1))}</dd>` : "") +
    paceRow(rv, f3, l3) +
    (win != null ? `<dt>勝ちタイム</dt><dd><b>${sec(win)}</b> ${diffTxt(win, num(rv["基準_勝ちタイム_全体"]) ?? bwin)}${judgeChip(rv, "勝ちタイム", win)}${baseList(rv, "勝ちタイム", win, sec)}</dd>` : "") +
    (shape ? `<dt>決着</dt><dd>${shape}<span class="muted">(1〜3着の4角: ${top3.map(r => `${lastPos(r) ?? "-"}番手`).join("・")})</span></dd>` : "") +
    (lane ? `<dt>馬番</dt><dd>${lane}<span class="muted">(1〜3着: ${top3.map(r => num(r["馬番"]) ?? "-").join("・")}番 / ${n}頭)</span></dd>` : "") +
    (fastHorses.length && isFinite(fastest) ? `<dt>上がり最速</dt><dd>${fastHorses.map(r => `${esc(r["馬名"])}(${r["着順"]}着)`).join("・")} <b>${fastest.toFixed(1)}</b>` +
      ` ${diffTxt(fastest, num(rv["基準_上がり最速_全体"]))}${judgeChip(rv, "上がり最速", fastest)}${baseList(rv, "上がり最速", fastest, v => v.toFixed(1))}</dd>` : "") +
    `</dl></div>`;
  // --- 予想との乖離 ---
  const rk = r => num(pred.get(String(+r["馬番"]))?.["平均_順位"]);
  const p1 = rows.find(r => num(r["平均_順位"]) === 1), p1res = p1 && res.find(r => +r["馬番"] === +p1.umaban);
  const winner = fin.find(r => num(r["着順"]) === 1), wp = winner && pred.get(String(+winner["馬番"]));
  const inTop3 = rows.filter(r => num(r["平均_順位"]) <= 3).filter(r => { const x = res.find(y => +y["馬番"] === +r.umaban); return x && num(x["着順"]) <= 3; }).length;
  const predEsc = rows.filter(r => styleOf(r) === "逃").map(r => r["horse_name"] || r["馬名"]).filter(Boolean);
  const realEsc = fin.filter(r => r["脚質"] === "逃").map(r => r["馬名"]);
  const t1000p = num(r0["前半1000mの予想"]), t1000 = num(rv["前半1000m"]);
  h += `<div><h4>予想との乖離</h4><dl class="rv">` +
    (p1 ? `<dt>予想1位</dt><dd>${esc(p1.horse_name || "")} → <b>${p1res ? (num(p1res["着順"]) ?? "着外") + "着" : "-"}</b></dd>` : "") +
    (winner ? `<dt>勝ち馬</dt><dd>${esc(winner["馬名"])}: 予想 <b>${rk(winner) ?? "-"}位</b>(勝率 ${pct(num(wp?.["平均_勝率"]))}・${esc(winner["人気"] || "-")}番人気)</dd>` : "") +
    `<dt>予想上位3頭</dt><dd>3着内に <b>${inTop3}頭</b><span class="muted">(1〜3着の予想順位: ${top3.map(r => `${rk(r) ?? "-"}位`).join("・")})</span></dd>` +
    paceGap(r0, rv, t1000, t1000p) + winGap(state.info.get(rid), win) + lapGap(laps, predLaps, pl?.marks || []) + settleGap(rows, top3, n) +
    (r0["ペース予想の目安"] && rv["ペース"] ? `<dt>ペース</dt><dd>予想 ${esc(String(r0["ペース予想の目安"]).split("(")[0])} → 実際 <b>${esc(rv["ペース"])}</b></dd>` : "") +
    `<dt>逃げ</dt><dd>予想 ${esc(predEsc.join("・") || "なし")} → 実際 <b>${esc(realEsc.join("・") || "-")}</b></dd>`;
  const tickets = [["買い目候補", basketOf(rid)], ["推奨買い目(今の予算)", state.planTickets?.[rid] || []]];
  for (const [label, t] of tickets) {
    const x = reviewHits(rid, t);
    if (x.n) h += `<dt>${label}</dt><dd>${x.n}点・${x.cost.toLocaleString()}円 → <b class="${x.back >= x.cost ? "hi" : ""}">${Math.round(x.back).toLocaleString()}円</b>` +
      `(的中 ${x.hit}点・回収率 ${x.cost ? Math.round(x.back / x.cost * 100) : 0}%)</dd>`;
    if (x.pending) h += `<dt>${label}の精算待ち</dt><dd>${x.pending}点</dd>`;
  }
  h += `</dl></div></div>`;
  h += reviewCornersHTML(rid, res);
  h += paceEstHTML(rid, res);
  // 馬ごとの予想と結果
  h += `<div class="scroll"><table class="rvt domsort"><tr><th class="n">着</th><th class="n mark-col" title="出走馬の表などで自分で付けた印(◎ 〇 ▲ △ ★ ✓ 消)。印の順で並べられる">印</th><th class="n">馬番</th><th>馬名</th><th class="n">予想</th><th class="n" title="予想順位 − 着順。プラスは予想より上">差</th>` +
    `<th class="n">人気・オッズ</th><th class="n">勝率</th><th class="n" title="1〜2着の確率の合計">2着以内</th><th class="n" title="1〜3着の確率の合計">3着以内</th><th class="n" title="1〜5着の確率の合計">5着以内</th>` +
    `<th class="n">4角 予想→実際</th><th class="n">上がり 予想→実際</th><th>脚質 予想→実際</th></tr>`;
  for (const r of res) {
    const pr = pred.get(String(+r["馬番"])) || {}, k = num(r["着順"]), rank = num(pr["平均_順位"]);
    const d = k != null && rank != null ? rank - k : null;
    const cls = d == null ? "" : d >= 5 ? "up" : d <= -5 ? "down" : "";
    const l3p = num(pr["上がり3Fの予想"]), l3r = num(r["上がり3F"]);
    h += `<tr><td class="n"><b>${k ?? "-"}</b></td>${rvMarkTd(rid, r["馬番"])}<td class="n">${r["馬番"] != null && r["馬番"] !== "" ? umaBadge(r["馬番"], rid, res) : ""}</td><td>${esc(r["馬名"])}</td><td class="n">${rank ?? "-"}</td>` +
      `<td class="n"><span class="${cls}">${d == null ? "" : (d > 0 ? "+" : "") + d}</span></td>` +
      `<td class="n" data-sort="${num(r["単勝オッズ"]) ?? ""}">${esc(r["人気"] || "-")}人気${num(r["単勝オッズ"]) != null ? ` / ${fix(num(r["単勝オッズ"]))}倍` : ""}</td><td class="n">${pct(num(pr["平均_勝率"]))}</td>` +
      `<td class="n">${pct(upTo(pr, 2))}</td><td class="n">${pct(upTo(pr, 3))}</td><td class="n">${pct(upTo(pr, 5))}</td>` +
      `<td class="n" data-sort="${lastPos(r) ?? ""}">${num(pr["4角の番手"]) != null ? Math.round(num(pr["4角の番手"])) : "-"}<span class="dim">→</span>${lastPos(r) ?? "-"}</td>` +
      `<td class="n" data-sort="${l3r ?? ""}">${l3p != null ? l3p.toFixed(1) : "-"}<span class="dim">→</span>${l3r != null ? l3r.toFixed(1) : "-"}</td>` +
      `<td>${esc(styleOf(pr))}<span class="dim">→</span>${esc(r["脚質"] || "-")}</td></tr>`;
  }
  h += `</table></div><div class="note">予想の質は、勝ち馬に付けていた勝率(対数損失)と、予想順位と着順の順位相関と、1〜3着の馬に付けていた勝率の合計(馬券内。12/13 から。前の回顧は前の2つだけ)を、` +
    `検証期間(2019〜2023年)の全レースの中で上から何%かの点(0〜100)にして平均したもの。50 がふつうのレース。` +
    `ペースのずれは前半1000m の実際 − 予想(マイナスは予想より速い。±0.3秒以内は「ほぼ予想どおり」、1.0秒を超えると「大きく」)。` +
    `基準は同じ競馬場・芝ダ・距離の過去3年(前日まで)のレース。差は予想順位 − 着順で、緑は予想より5つ以上上、赤は5つ以上下。` +
    `回顧は表示だけで、モデルの学習・評価・選択には使わない。</div>` + hitWhy(rows, res, rv, n) + `</div>`;
  return h;
}
// 当たった・外れた理由(仮)(2026-11-21 ユーザーの指示)。予想と結果の CSV・回顧から、当てはまるものを短い文で並べる(表示だけ。モデルには使わない)
function hitWhy(rows, res, rv, n) {
  const fin = res.filter(r => num(r["着順"]) != null);
  const rowOf = u => res.find(r => +r["馬番"] === +u);
  const p1 = rows.find(r => num(r["平均_順位"]) === 1);
  const p1r = p1 && rowOf(p1.umaban), p1k = p1r ? num(p1r["着順"]) : null;
  const winner = fin.find(r => num(r["着順"]) === 1);
  const wp = winner && rows.find(r => +r.umaban === +winner["馬番"]);
  const top3 = fin.filter(r => num(r["着順"]) <= 3);
  const in3 = rows.filter(r => num(r["平均_順位"]) <= 3).filter(r => { const x = rowOf(r.umaban); return x && num(x["着順"]) <= 3; }).length;
  const why = [];
  // 結論
  const verdict = p1k === 1 ? ["当たり", "hi", "予想1位が1着"] : p1k != null && p1k <= 3 ? ["一部当たり", "", `予想1位は${p1k}着`] :
    ["外れ", "down", `予想1位は${p1k != null ? p1k + "着" : "着外"}`];
  // 展開(前半1000m の予想と実際)
  const t1000p = num(rows[0]?.["前半1000mの予想"]), t1000 = num(rv["前半1000m"]);
  const front = top3.map(lastPos).filter(v => v != null).filter(v => v <= Math.max(3, Math.round(n * 0.25))).length;
  const shape = !top3.length ? "" : front >= 2 ? "前残り" : front === 0 ? "差し・追込" : "";
  if (t1000p != null && t1000 != null) {
    const d = t1000 - t1000p;
    if (Math.abs(d) >= 1.0) why.push(`ペースが予想より${d < 0 ? "速かった" : "遅かった"}(前半1000m 予想 ${t1000p.toFixed(1)}秒 → 実際 ${t1000.toFixed(1)}秒)` +
      (shape === "差し・追込" && d < 0 ? "。速い流れで後ろの馬が届いた" : shape === "前残り" && d > 0 ? "。遅い流れで前の馬が残った" : ""));
    else if (p1k === 1) why.push(`ペースはほぼ予想どおり(前半1000m 予想 ${t1000p.toFixed(1)}秒 → 実際 ${t1000.toFixed(1)}秒)`);
  }
  // 予想1位の走り(位置取り・上がり・展開との相性・馬番)
  if (p1 && p1r) {
    const pos0 = num(p1["4角の番手"]), pos1 = lastPos(p1r), l30 = num(p1["上がり3Fの予想"]), l31 = num(p1r["上がり3F"]);
    if (p1k !== 1) {
      if (pos0 != null && pos1 != null && pos1 - pos0 >= Math.max(3, n * 0.3)) why.push(`予想1位は4角で予想より後ろ(予想 ${Math.round(pos0)}番手 → 実際 ${pos1}番手)。位置取りが響いた可能性`);
      else if (l30 != null && l31 != null && l31 - l30 >= 0.5) why.push(`予想1位は位置はおおむね予想どおりだが、上がりが予想より遅かった(予想 ${l30.toFixed(1)} → 実際 ${l31.toFixed(1)})`);
      if (pos1 != null && shape === "前残り" && pos1 > n / 2) why.push(`前残りの決着で、後ろから行った予想1位(4角 ${pos1}番手)には向かなかった`);
      if (pos1 != null && shape === "差し・追込" && pos1 <= Math.max(3, n * 0.25)) why.push(`差し・追込の決着で、前で運んだ予想1位(4角 ${pos1}番手)には厳しかった`);
    } else if (pos0 != null && pos1 != null && Math.abs(pos1 - pos0) <= 2) why.push(`予想1位は予想どおりの位置(4角 ${pos1}番手)で運べた`);
    const w = num(p1r["増減"]) ?? num(p1["増減"]);
    if (w != null && Math.abs(w) >= 10) why.push(`予想1位の馬体重が大きく変わっていた(${w > 0 ? "+" : ""}${w}kg)`);
  }
  // 馬番の偏り
  const umaPos = top3.map(r => num(r["馬番"]) / n).filter(v => v != null);
  const lane = umaPos.length ? umaPos.reduce((a, b) => a + b) / umaPos.length : null;
  if (lane != null && p1 && p1k !== 1) {
    const mine = +p1.umaban / n;
    if (lane < 0.4 && mine > 0.65) why.push(`内の馬番が上位を占めた中で、予想1位は外の馬番(${p1.umaban}番)だった`);
    if (lane > 0.65 && mine < 0.4) why.push(`外の馬番が上位を占めた中で、予想1位は内の馬番(${p1.umaban}番)だった`);
  }
  // 勝ち馬
  if (winner && wp && p1k !== 1) {
    const wr = num(wp["平均_順位"]), wpr = num(wp["平均_勝率"]);
    if (wpr != null && wpr < 0.05) why.push(`勝ち馬 ${winner["馬名"]} は予想 ${wr ?? "-"}位(勝率 ${pct(wpr)})の穴馬で、予想の上では荒れたレース`);
    else if (wr != null && wr <= 3) why.push(`勝ち馬 ${winner["馬名"]} は予想 ${wr}位で、予想の上位の範囲内`);
  }
  why.push(`予想の上位3頭のうち ${in3}頭が3着以内`);
  // 予想順位と着順が大きくずれた馬(5つ以上)の理由(2026-11-21 ユーザーの指示)
  const gaps = [];
  for (const r of fin) {
    const pr = rows.find(x => +x.umaban === +r["馬番"]);
    const k = num(r["着順"]), rank = pr ? num(pr["平均_順位"]) : null;
    if (k == null || rank == null || Math.abs(rank - k) < 5) continue;
    const up = rank > k, rs = [];
    const pos0 = num(pr["4角の番手"]), pos1 = lastPos(r), l30 = num(pr["上がり3Fの予想"]), l31 = num(r["上がり3F"]);
    if (pos0 != null && pos1 != null && Math.abs(pos1 - pos0) >= Math.max(3, n * 0.3))
      rs.push(`4角が予想より${pos1 < pos0 ? "前" : "後ろ"}(予想 ${Math.round(pos0)}番手 → 実際 ${pos1}番手)`);
    if (l30 != null && l31 != null && Math.abs(l31 - l30) >= 0.5)
      rs.push(`上がりが予想より${l31 < l30 ? "速い" : "遅い"}(予想 ${l30.toFixed(1)} → 実際 ${l31.toFixed(1)})`);
    if (pos1 != null && shape === "前残り") rs.push(pos1 <= Math.max(3, n * 0.25) ? (up ? "前残りの決着で前にいた" : "") : pos1 > n / 2 ? (up ? "" : "前残りの決着で後ろにいた") : "");
    if (pos1 != null && shape === "差し・追込") rs.push(pos1 > n / 2 ? (up ? "差し・追込の決着で後ろにいた" : "") : pos1 <= Math.max(3, n * 0.25) ? (up ? "" : "差し・追込の決着で前にいた") : "");
    const w = num(r["増減"]);
    if (w != null && Math.abs(w) >= 10) rs.push(`馬体重 ${w > 0 ? "+" : ""}${w}kg`);
    const list = rs.filter(Boolean);
    gaps.push({ name: r["馬名"], umaban: r["馬番"], rank, k, up, text: list.length ? list.join("・") : "はっきりした理由は見当たらない(出遅れ・不利など記録に無い要因の可能性)" });
  }
  gaps.sort((a, b) => Math.abs(b.rank - b.k) - Math.abs(a.rank - a.k));
  const gapHtml = !gaps.length ? "" : `<h4 style="margin-top:10px">予想と着順が大きくずれた馬（仮）</h4>` +
    `<ul style="margin:4px 0 0;padding-left:1.4em">${gaps.map(g => `<li><b>${esc(g.name)}</b>(${esc(g.umaban)}番)` +
      ` 予想 ${g.rank}位 → <span class="${g.up ? "up" : "down"}">${g.k}着</span>: ${esc(g.text)}</li>`).join("")}</ul>`;
  return `<div class="rvwhy" style="margin-top:10px"><h4>当たった・外れた理由（仮）</h4>` +
    `<div style="margin-bottom:4px"><span class="chip ${verdict[1]}">${verdict[0]}</span> <span class="muted">${esc(verdict[2])}</span></div>` +
    `<ul style="margin:4px 0 0;padding-left:1.4em">${why.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` + gapHtml +
    `<div class="note">予想と結果(着順・通過順・上がり・馬体重)と回顧のペースを比べて、当てはまりそうなものを並べた仮の理由。大きくずれた馬は、予想順位と着順が5つ以上違った馬。` +
    `<b>出遅れ・道中の不利は記録が無いので反映していない</b>(位置取りは通過順から推し量っただけ)。表示だけで、モデルの学習・評価・選択には使わない。</div></div>`;
}

// 払戻の組を枠色つきの馬番で出す(12/28 ユーザーの指示)。枠連の数字は枠番なので、その枠の色をそのまま使う
function payCombo(rid, kind, combo, res) {
  const sep = kind === "馬単" || kind === "3連単" ? "→" : "-";
  return String(combo ?? "").split("-").map(x => !(+x > 0) ? esc(x) : kind === "枠連" ? wakuBadge(x, +x) : umaBadge(x, rid, res)).join(sep);
}
// 右側の結果の欄(結果の CSV があるレースだけ)
function renderResult(rid) {
  const box = document.getElementById("result");
  const res = state.results.get(rid);
  document.body.classList.toggle("has-result", !!res);
  if (!res) { box.innerHTML = ""; return; }
  const pred = new Map((state.races.get(rid) || []).map(r => [String(+r.umaban), num(r["平均_順位"])]));
  let h = `<div class="res-top"><b>結果</b><span class="muted">${esc(title(rid))}</span>${updTag(["結果", "払戻"], rid)}` +
    `<button id="resClose" title="結果の欄をたたむ">→</button></div><div class="scroll"><table class="res">` +
    `<tr><th class="n">着</th><th class="n">馬番</th><th>馬名</th><th class="n" title="予想の順位">予</th><th class="n">タイム</th>` +
    `<th class="n">差</th><th class="n">通過</th><th class="n">上3F</th><th class="n">人気</th><th class="n">単勝</th></tr>`;
  for (const r of res) {
    const k = num(r["着順"]), pr = pred.get(String(+r["馬番"]));
    h += `<tr class="${k != null && k <= 3 ? "in" : ""}"><td class="n"><b>${k ?? "-"}</b></td><td class="n">${r["馬番"] != null && r["馬番"] !== "" ? umaBadge(r["馬番"], rid, res) : ""}</td>` +
      `<td title="${esc(r["騎手"] || "")}">${esc(r["馬名"])}</td><td class="n">${pr ?? ""}</td><td class="n">${esc(r["走破タイム"] || "")}</td>` +
      `<td class="n">${r["タイム差"] !== "" && r["タイム差"] != null ? fix(num(r["タイム差"])) : ""}</td><td class="n">${esc(r["通過"] || "")}</td>` +
      `<td class="n">${r["上がり3F"] ? fix(num(r["上がり3F"])) : ""}</td><td class="n">${esc(r["人気"] || "")}</td>` +
      `<td class="n">${r["単勝オッズ"] ? fix(num(r["単勝オッズ"])) : ""}</td></tr>`;
  }
  h += `</table></div>`;
  const pays = state.pays.get(rid) || [];
  if (pays.length) {
    h += `<table class="res pay"><tr><th>券種</th><th>組</th><th class="n">払戻</th><th class="n">人気</th></tr>`;
    let last = "";
    for (const p of pays) {
      const t = p["券種"];
      h += `<tr><td>${t !== last ? esc(t) : ""}</td><td>${payCombo(rid, t, p["組み合わせ"], res)}</td>` +
        `<td class="n">${(num(p["払戻金"]) ?? 0).toLocaleString()}円</td><td class="n">${esc(p["人気"] || "")}</td></tr>`;
      last = t;
    }
    h += `</table>`;
  }
  box.innerHTML = h + `<div class="note">着順・タイム・人気・単勝オッズ・払戻は DB の結果(表示用)。「予」は予想の順位。</div>`;
  const resClose = document.getElementById("resClose");
  resClose.textContent = window.matchMedia("(max-width: 760px)").matches ? (document.body.classList.contains("result-closed") ? "＋" : "−") : "→";
  resClose.onclick = () => {
    if (window.matchMedia("(max-width: 760px)").matches) document.body.classList.toggle("result-closed");
    else if (resDrawerMode()) { setResDrawer(false); return; }
    else document.body.classList.add("result-closed");
    try { localStorage.setItem("keiba-viewer:result-closed", document.body.classList.contains("result-closed") ? "1" : "0"); } catch (e) {}
    resClose.textContent = window.matchMedia("(max-width: 760px)").matches ? (document.body.classList.contains("result-closed") ? "＋" : "−") : "→";
  };
}

function title(rid) {
  return `${JYO[rid.slice(8, 10)] || rid.slice(8, 10)} ${+rid.slice(14, 16)}R`;
}
function ymdw(d) {
  // "20261101" → "2026/11/01(日)"
  const day = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).getDay();
  const w = "日月火水木金土"[day];
  const tone = day === 6 ? "weekday-sat" : day === 0 ? "weekday-sun" : "";
  return `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6, 8)}(<span class="${tone}">${w}</span>)`;
}
function hhmm(t) {
  const s = String(t ?? "").replace(/\D/g, "");
  if (!s) return "";
  const v = s.padStart(4, "0");
  return `${v.slice(0, 2)}:${v.slice(2, 4)}`;
}
function bandShort(b) { return (b || "").replace("上位", ""); }
function bandTone(b) {
  const top = parseFloat(bandShort(b)); // 「5〜10%」→ 5
  if (isNaN(top)) return "gray";
  return top < 10 ? "up" : top < 30 ? "" : top < 60 ? "gray" : "warn";
}
function avgBand(rows) {
  const ms = models(rows); const r = rows[0];
  const bands = ms.map(m => r[`${m}_自信の区分`]).filter(Boolean);
  const cnt = {}; bands.forEach(b => cnt[b] = (cnt[b] || 0) + 1);
  return Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// レースページの見出し(11/28 ユーザーの指示): 発走のランプ・PC ではレース名・前後のレースへのボタン・競馬場の切り替え
function sameDayJyo(rid) {
  return [...state.races.keys()].filter(x => x.slice(0, 10) === rid.slice(0, 10)).sort((a, b) => a.slice(14).localeCompare(b.slice(14)));
}
function raceHead(rid) {
  const list = sameDayJyo(rid), i = list.indexOf(rid), prev = list[i - 1] || "", next = list[i + 1] || "";
  const jyos = [...new Set([...state.races.keys()].filter(x => x.slice(0, 8) === rid.slice(0, 8)).map(x => x.slice(8, 10)))].sort();
  const sel = jyos.length > 1 ? `<select class="rhJyo" onclick="event.stopPropagation()" title="競馬場を変える(同じR。無ければ近いR)">` +
    jyos.map(j => `<option value="${j}"${j === rid.slice(8, 10) ? " selected" : ""}>${esc(JYO[j] || j)}</option>`).join("") + `</select>` : esc(JYO[rid.slice(8, 10)] || "");
  const btn = (to, s, t) => `<button class="rhMove" data-to="${to}" ${to ? "" : "disabled"} title="${t}">${s}</button>`;
  const rname = state.info.get(rid)?.["レース名"] || "";
  return `<span class="lamp" data-lamp="${rid}" data-prev="${prev}"></span>${btn(prev, "◀", "前のレース")}${sel} ${+rid.slice(14, 16)}R${btn(next, "▶", "次のレース")}` +
    (rname ? `<span class="rh-name">${esc(rname)}</span>` : "");
}
function bindRaceHead(rid) {
  const go = to => { if (!to) return; state.current = to; state.open.clear(); render(); window.scrollTo(0, 0); };
  document.querySelectorAll("button.rhMove").forEach(b => b.onclick = e => { e.stopPropagation(); go(b.dataset.to); });
  document.querySelectorAll("select.rhJyo").forEach(s => s.onchange = () => {
    const list = [...state.races.keys()].filter(x => x.slice(0, 8) === rid.slice(0, 8) && x.slice(8, 10) === s.value);
    const r = +rid.slice(14, 16);
    go(list.sort((a, b) => Math.abs(+a.slice(14, 16) - r) - Math.abs(+b.slice(14, 16) - r))[0]);
  });
  updateLamps();
}
function renderNav() {
  const nav = document.getElementById("nav");
  let html = `<div class="nav-top"><span class="muted">レース一覧</span><button id="navClose" title="レース一覧を開閉">${window.matchMedia("(max-width: 760px)").matches ? (document.body.classList.contains("mobile-nav-collapsed") ? "＋" : "−") : "←"}</button></div>`,
    lastDay = "", lastJyo = "";
  // 日付は新しい順、同じ日付内の競馬場・発走順は従来どおり
  const byDayJyo = {};
  for (const rid of sortedRaces()) {
    const k = rid.slice(0, 8) + rid.slice(8, 10);
    (byDayJyo[k] = byDayJyo[k] || []).push(rid);
  }
  const days = [...new Set(Object.keys(byDayJyo).map(k => k.slice(0, 8)))].sort((a, b) => b.localeCompare(a));
  // 携帯: 日付の並びはそのままで、競馬場は日付ごとに横並びのタブにする(選んだ場のレースだけ出す。2026-11-15 ユーザーの指示)
  const mobile = window.matchMedia("(max-width: 760px)").matches;
  if (!state.navJyo) {   // 選んだ場のタブは、読み込み直しても保つ(このタブのあいだ)(12/29 Codex Rv)
    let v = null; try { v = JSON.parse(sessionStorage.getItem("keiba-viewer:navJyo") || "null"); } catch (e) {}
    state.navJyo = v?.jyo || {}; if (v) state.navJyoSeen = v.seen;
  }
  // 日付の行: 押すとその日のレースをたたむ・開く。日別ページは右の「日別」ボタンで開く(2026-11-16 ユーザーの指示)
  const dayRow = day => {
    const shut = folded(`day:${day}`);
    return `<div class="day day-row fold-h${state.dayPage === day ? " on" : ""}" data-fold="day:${day}" title="押すとこの日のレースをたたむ・開く">` +
      `<span>${shut ? "▸" : "▾"} ${ymdw(day)}</span><button class="day-page-btn" data-day="${day}" title="${day}の日別ページを表示">日別</button></div>`;
  };
  for (const day of days) {
    let dayKeys = Object.keys(byDayJyo).filter(k => k.slice(0, 8) === day).sort();
    html += dayRow(day);
    lastDay = day;
    if (folded(`day:${day}`)) continue;
    if (mobile) {
      const cur = state.current && state.current.slice(0, 8) === day ? day + state.current.slice(8, 10) : "";
      if (cur && state.navJyoSeen !== state.current) state.navJyo[day] = cur;   // ほかの所からレースを開いたら、そのレースの場のタブにする
      if (!dayKeys.includes(state.navJyo[day])) state.navJyo[day] = cur || dayKeys[0];
      html += `<div class="tabs jyo-tabs">` + dayKeys.map(k => `<button data-navjyo="${k}" class="${state.navJyo[day] === k ? "on" : ""}">${JYO[k.slice(8)] || k.slice(8)}</button>`).join("") + `</div>`;
      dayKeys = [state.navJyo[day]];
    }
    for (const k of dayKeys) {
      const jyo = k.slice(8);
      const jyoShut = !mobile && folded(`jyo:${k}`);
      if (!mobile) html += `<div class="jyo fold-h" data-fold="jyo:${k}">${jyoShut ? "▸" : "▾"} ${JYO[jyo] || jyo}</div>`;
      if (jyoShut) continue;
      byDayJyo[k].sort((a, b) => a.slice(14).localeCompare(b.slice(14)));
      byDayJyo[k].forEach((rid, ri) => {
      const rows = state.races.get(rid), r = rows[0], c = confLevel(rows), x = num(r["混戦の段階"]);
      const prev = ri > 0 ? byDayJyo[k][ri - 1] : "";
      html += `<a data-rid="${rid}" class="${state.current === rid ? "on" : ""}"><span class="lamp" data-lamp="${rid}" data-prev="${prev}"></span><span class="r">${+rid.slice(14, 16)}R</span>` +
        `<span class="t">${hhmm(r.hasso_time)}</span>` +
        // 12/27 ユーザーの指示: 馬体重を入れた版の予想だけに印。発走したら消す(updateLamps でも15秒ごとに見る)
        (r["予想の段階"] === "馬体重あり" && !raceStarted(rid) ? `<span class="chip up wt-ok" data-wt="${rid}" title="馬体重を入れて作り直した予想"><i>体重</i>✓</span>` : "") + `<span class="tag">` +
        (c ? `<span class="chip ${c.lv >= 7 ? "up" : c.lv <= 3 ? "gray" : ""}" title="自信 ${c.score}/100(10段階で ${c.lv}・${CONF_WORDS[c.lv]})">自信${c.score}</span>` : "") +
        (x ? ` <span class="chip ${x >= 7 ? "warn" : "gray"}" title="混戦 ${mixScore(r, x)}/100(10段階で ${x}・${MIX_WORDS[x]})">混戦${mixScore(r, x)}</span>` : "") +
        (changeView() && honmeiChanged(rows) ? ` <span class="chip warn" title="枠順確定の時点と馬体重の版で本命が変わった">本命変更</span>` : "") +
        navQuality(rid, rows) + `</span></a>`;
      });
    }
  }
  state.navJyoSeen = state.current;
  try { sessionStorage.setItem("keiba-viewer:navJyo", JSON.stringify({ jyo: state.navJyo, seen: state.current })); } catch (e) {}
  nav.innerHTML = html;
  updateLamps();
  nav.querySelectorAll("button[data-day]").forEach(a => a.onclick = e => { e.stopPropagation(); if (window.matchMedia("(max-width: 760px)").matches) document.body.classList.add("mobile-nav-collapsed"); state.dayPage = a.dataset.day; state.open.clear(); render(); });
  nav.querySelectorAll("a[data-rid]").forEach(a => a.onclick = () => { if (window.matchMedia("(max-width: 760px)").matches) document.body.classList.add("mobile-nav-collapsed"); state.dayPage = null; state.current = a.dataset.rid; state.open.clear(); render(); });
  nav.querySelectorAll(".fold-h").forEach(d => d.onclick = () => { toggleFold(d.dataset.fold); renderNav(); });
  nav.querySelectorAll("button[data-navjyo]").forEach(b => b.onclick = () => { state.navJyo[b.dataset.navjyo.slice(0, 8)] = b.dataset.navjyo; renderNav(); });
  document.getElementById("navClose").onclick = () => document.getElementById("navToggle").click();
}

// ---------- レース一覧のランプ(2026-11-22 ユーザーの指示) ----------
// 締め切り = 発走の2分前(JRA の発売締め切り)。前のレースの締め切り(1R は朝 9:00)から: 締め切り15分前までは緑の点灯、
// 15分前〜10分前は緑の点滅、10分前〜5分前はオレンジの点滅、5分前〜締め切りは赤の点滅、締め切りから5分(レース中)は赤の点灯。ほかは消す
const LAMP_CLOSE = 2;
function raceDeadline(rid) {
  const r = state.races.get(rid)?.[0], hm = String(r?.hasso_time ?? "").padStart(4, "0");
  if (!/^\d{4}$/.test(hm)) return null;
  const d = new Date(+rid.slice(0, 4), +rid.slice(4, 6) - 1, +rid.slice(6, 8), +hm.slice(0, 2), +hm.slice(2, 4));
  return new Date(d.getTime() - LAMP_CLOSE * 60000);
}
function lampState(rid, prev, now = new Date()) {
  const dl = raceDeadline(rid);
  if (!dl) return "";
  const start = prev ? raceDeadline(prev) : new Date(dl.getFullYear(), dl.getMonth(), dl.getDate(), 9, 0);
  const m = (dl - now) / 60000;
  if (m < -5 || (start && now < start)) return "";
  if (m < 0) return "rs";        // レース中(締め切りから5分)
  if (m <= 5) return "rb";
  if (m <= 10) return "ob";
  if (m <= 15) return "gb";
  return "gs";
}
const LAMP_TIP = { gs: "発売中(締め切りまで15分より前)", gb: "締め切り15分前", ob: "締め切り10分前", rb: "締め切り5分前", rs: "レース中(締め切りから5分)" };
function updateLamps() {
  const now = new Date();
  document.querySelectorAll(".lamp[data-lamp]").forEach(l => {
    const st = lampState(l.dataset.lamp, l.dataset.prev, now);
    l.className = "lamp" + (st ? " lamp-" + st : "");
    l.title = st ? LAMP_TIP[st] : "";
  });
  document.querySelectorAll(".wt-ok[data-wt]").forEach(e => { if (raceStarted(e.dataset.wt)) e.remove(); });
}
setInterval(updateLamps, 15000);

// ---------- 折りたたみ(レース一覧の開催日・競馬場、レースのカード。このブラウザに覚えておく) ----------
function foldSet() {
  if (!state.folds) {
    try { state.folds = new Set(JSON.parse(localStorage.getItem("keiba-viewer:folds") || "[]")); } catch (e) { state.folds = new Set(); }
  }
  return state.folds;
}
function folded(key) { return foldSet().has(key); }
function toggleFold(key) {
  const f = foldSet();
  f.has(key) ? f.delete(key) : f.add(key);
  try { localStorage.setItem("keiba-viewer:folds", JSON.stringify([...f])); } catch (e) {}
}
function setupHelpButtons(root) {
  root.querySelectorAll("button.help[data-help='baba']").forEach(b => b.onclick = openBabaHelp);
  root.querySelectorAll("button.help[data-help='viz']").forEach(b => b.onclick = e => {   // 2026-11-22 ユーザーの指示: モーダルで出す(PC も同じ画面の中)
    e.stopPropagation();
    document.getElementById("guideTitle").textContent = "ビジュアライズ予想の見方";
    document.getElementById("guideBody").innerHTML = vizHelpHTML();
    const d = document.getElementById("guide");
    if (!d.open) d.showModal();
  });
}
const MOBILE_SHUT = /^card:(展開予想|馬場傾向予想|枠順確定)/;   // 枠順確定 → 馬体重の変化 も(2026-11-16)
// 「個別馬の予想は折りたたむ」(11/28 ユーザーの指示): ✓のとき、個別レースのビジュアライズ予想・出走馬も最初はたたむ(このブラウザに覚えておく)
function foldHorses() { try { return localStorage.getItem("keiba-viewer:foldHorses") === "1"; } catch (e) { return !!state.foldHorses; } }
document.addEventListener("change", e => {
  if (e.target?.id !== "foldHorses") return;
  state.foldHorses = e.target.checked;
  try { localStorage.setItem("keiba-viewer:foldHorses", e.target.checked ? "1" : "0"); } catch (err) {}
  if (state.current && !state.dayPage) keepScroll(() => renderRace(state.current));
});
{ const setFH = () => { const c = document.getElementById("foldHorses"); if (c) c.checked = foldHorses(); }; setFH(); document.addEventListener("DOMContentLoaded", setFH); }
// O2(12/24): 個別レースの概要のすぐ下に「欄へ飛ぶ」帯。ある欄だけ出し、押すとたたんだ欄は開いてその欄へ動く。PC では上に留まる
const JUMP_CARDS = [["レース回顧", "回顧"], ["出走馬", "出走馬"], ["推奨買い目と資金配分", "推奨買い目"], ["買い目候補", "買い目候補"],
  ["組み合わせ馬券", "組み合わせ"], ["mypred", "My予想"]];
function setupJumpBar(main) {
  const top = main?.querySelector(".card");
  if (!top) return;
  const find = k => k === "mypred" ? main.querySelector("details.mypred") : main.querySelector(`.card[data-pop="${k}"]`);
  const items = JUMP_CARDS.filter(([k]) => find(k));
  if (items.length < 2) return;
  const bar = document.createElement("div");
  bar.className = "jump-bar";
  bar.innerHTML = items.map(([k, l]) => `<button type="button" data-j="${esc(k)}">${esc(l)}</button>`).join("");
  top.after(bar);
  bar.onclick = e => {
    const b = e.target.closest("button[data-j]"), el = b && find(b.dataset.j);
    if (!el) return;
    if (el.tagName === "DETAILS") el.open = true;
    else if (el.classList.contains("folded")) el.querySelector(".fold-card")?.click();
    if (window.matchMedia("(max-width: 760px)").matches) document.body.classList.add("mobile-nav-collapsed");   // 携帯: レース一覧が上に重なっていればたたむ
    const off = (document.querySelector("header")?.offsetHeight || 0) + (getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0) + 6;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off), behavior: "smooth" });
  };
}
function setupCardFolds(root, sel = ".card", shutByDefault = false) {
  // shutByDefault: 個別レースのページでは、レース概要(h2 の見出し)・出走馬・ビジュアライズ予想のほかは、PC も最初はたたんでおく
  // (2026-11-22 ユーザーの指示)。開いたことは携帯と同じ「mopen:」で覚える
  if (!state.mobileOpen || state.mobileOpenRid !== state.current) { state.mobileOpen = new Set(); state.mobileOpenRid = state.current; }
  // カードの見出し(h2・h3)を押すとたたむ。たたんだ見出しはどのレースでも同じ(見出しの文字で覚える)。sel でたためるカードを絞れる
  root.querySelectorAll(sel).forEach(card => {
    const head = card.querySelector("h2, h3");
    if (!head) return;
    // 見出しの「更新 HH:MM」・ボタン・かっこの中(並び順・件数など)は入れない。更新やレースの切り替えで変わらないように(2026-11-21 ユーザーの指示)
    const hc = head.cloneNode(true);
    hc.querySelectorAll(".sec-upd, button, .fold-mark").forEach(x => x.remove());
    const titleKey = "card:" + hc.textContent.replace(/\s+/g, "").replace(/[(（][^)）]*[)）]/g, "").replace(/^[▾▸]/, "").replace(/？$/, "").slice(0, 20);
    // data-fold があるカードはその名前で覚え、同じ名前のカードはいっしょに開け閉めする(馬場傾向予想と展開予想。2026-11-22 ユーザーの指示)
    const key = card.dataset.fold ? "card:" + card.dataset.fold : titleKey;
    // 携帯: 展開予想・馬場傾向予想は、レースを開いたときはたたんでおく(開いたのはそのレースを見ているあいだだけ。2026-11-15 ユーザーの指示)
    const mob = MOBILE_SHUT.test(titleKey) && window.matchMedia("(max-width: 760px)").matches;
    // 携帯でも開いたことを覚えておき、どのレースでも同じにする(2026-11-21 ユーザーの指示。前はそのレースを見ているあいだだけ)
    const dflt = card.dataset.open === "1" ? false : card.dataset.shut === "1" || mob || (shutByDefault && head.tagName !== "H2" && !(foldHorses() ? /^card:レース回顧/ : /^card:(出走馬|ビジュアライズ予想|レース回顧)/).test(titleKey));
    const isShut = () => dflt ? !folded("mopen:" + key) : folded(key);
    head.classList.add("fold-card");
    head.insertAdjacentHTML("afterbegin", `<span class="fold-mark">${isShut() ? "▸" : "▾"}</span>`);
    card.classList.toggle("folded", isShut());
    card._foldRefresh = () => { card.classList.toggle("folded", isShut()); head.querySelector(".fold-mark").textContent = isShut() ? "▸" : "▾"; };
    head.onclick = e => {
      e.stopPropagation();
      toggleFold(dflt ? "mopen:" + key : key);
      const same = card.dataset.fold ? [...root.querySelectorAll(`[data-fold="${card.dataset.fold}"]`)] : [card];
      same.forEach(c => c._foldRefresh ? c._foldRefresh() : null);
    };
  });
}

// V3(11/23 ユーザーの指示): 時計(勝ちタイム)の、例年の同開催・前週・馬場状態ごとの傾向(時計の比べ.csv。基準との差 %)
function clockCompare(rid) {
  const rows = state.clockCmp?.get(String(rid).slice(0, 8));
  if (!rows) return "";
  const inf = state.info.get(rid) || {};
  const surf = String(inf["芝ダ"] || "").startsWith("芝") ? "芝" : "ダート";
  const c = rows.find(x => String(x.jyo_cd).padStart(2, "0") === String(rid).slice(8, 10) && x["芝ダ"] === surf);
  if (!c) return "";
  const p = v => v == null ? "-" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;
  const same = num(c["時計_例年同開催"]), wk = num(c["時計_前週"]);
  const wd = String(c["時計_前週_日付"] || "").split("・").filter(Boolean).map(d => `${+d.slice(4, 6)}/${+d.slice(6, 8)}`).join("・");
  const cur = String(inf["馬場"] || inf["馬場状態"] || "");
  const states = ["良", "稍重", "重", "不良"].map(s => {
    const v = num(c[`時計_${s}`]), n = num(c[`時計_${s}_レース数`]) || 0;
    const on = cur && cur.includes(s) && (s !== "重" || !cur.includes("稍"));
    return `<span class="${n < 20 ? "dim" : ""}"${on ? ' style="font-weight:700;text-decoration:underline"' : ""}>${s} ${p(v)}<small>(${n})</small></span>`;
  }).join("・");
  return `<div class="pace"><div class="pl">時計の比べ</div><div>` +
    `<div>例年の同開催 <b>${p(same)}</b> <span class="muted">(${num(c["時計_例年同開催_年数"]) || 0}年・${num(c["時計_例年同開催_レース数"]) || 0}レース)</span>` +
    `・前週 <b>${p(wk)}</b> <span class="muted">(${wd || "なし"}・${num(c["時計_前週_レース数"]) || 0}レース)</span></div>` +
    `<div>馬場状態ごと(過去3年): ${states}</div>` +
    `<div class="note" style="margin:0">+ は基準より遅い(時計がかかる)。例年の同開催・前週は勝ちタイムの予想と同じ基準(同じ競馬場・芝ダ・距離・馬場状態の前日までの3年の平均)との差。` +
    `馬場状態ごとは、同じ競馬場・芝ダの過去3年のレースを、馬場状態を問わない基準と比べた平均(かっこはレース数。20未満は薄く)</div></div></div>`;
}
// V2(11/23・11/28 ユーザーの指示): 含水率・クッション値の通年平均・例年の同開催との差と、前回の開催日からの降水量・平均気温(例年も)
function babaCompare(rid) {
  const rows = state.babaCmp?.get(String(rid).slice(0, 8));
  if (!rows) return "";
  const surf = String(state.info.get(rid)?.["芝ダ"] || "").startsWith("芝") ? "芝" : "ダート";
  const c = rows.find(x => String(x.jyo_cd).padStart(2, "0") === String(rid).slice(8, 10) && x["芝ダ"] === surf);
  if (!c) return "";
  const d = (v, base, unit = "") => v == null || base == null ? "" : `${v - base >= 0 ? "+" : "−"}${Math.abs(v - base).toFixed(1)}${unit}`;
  const line = (label, v, all, same, ny, unit, u2) => v == null ? "" :
    `<div>${label} ${v.toFixed(1)}${unit}<span class="muted">(通年平均 ${all == null ? "-" : all.toFixed(1) + unit} との差 ${d(v, all, u2) || "-"}・例年の同開催 ${same == null ? "-" : same.toFixed(1) + unit} との差 ${d(v, same, u2) || "-"}、${ny}年分)</span></div>`;
  const m = line(`含水率(${surf}・ゴール前)`, num(c["含水率"]), num(c["含水率_通年平均"]), num(c["含水率_例年同開催"]), num(c["含水率_例年の年数"]) || 0, "%", "ポイント");
  const k = surf === "芝" ? line("クッション値", num(c["クッション値"]), num(c["クッション値_通年平均"]), num(c["クッション値_例年同開催"]), num(c["クッション値_例年の年数"]) || 0, "", "") : "";
  const st = String(c["前回の開催日の翌日"] || ""), from = st.length === 8 ? `${+st.slice(4, 6)}/${+st.slice(6, 8)}` : "";
  const rain = num(c["降水量"]), rainY = num(c["降水量_例年"]), temp = num(c["平均気温"]), tempY = num(c["平均気温_例年"]), wy = num(c["天気_例年の年数"]) || 0;
  const w = rain == null && temp == null ? "" : `<div>前回の開催日の翌日(${from})〜前日: 降水量 ${rain == null ? "-" : rain.toFixed(1) + "mm"}<span class="muted">(例年 ${rainY == null ? "-" : rainY.toFixed(1) + "mm"})</span>・平均気温 ${temp == null ? "-" : temp.toFixed(1) + "℃"}<span class="muted">(例年 ${tempY == null ? "-" : tempY.toFixed(1) + "℃"}、${wy}年分)</span></div>`;
  if (!m && !k && !w) return "";
  return `<div class="pace"><div class="pl">馬場の比べ</div><div>${m}${k}${w}<div class="note" style="margin:0">通年平均は前日までの3年間の開催日の計測、例年の同開催は過去の年の同じ回次・日次(計測は2018年7月から)。` +
    `降水量・気温は気象庁の近くの観測所の値で、例年は過去の年の同じ回次・日次について同じ決め方の期間の値</div></div></div>`;
}
function babaMeasurement(r) {
  const goal = num(r?.["含水率_ゴール前"]), corner = num(r?.["含水率_4角"]), cushion = num(r?.["クッション値"]);
  const moistDiff = num(r?.["含水率_前日までの平均差"]), cushionDiff = num(r?.["クッション値_前日までの平均差"]);
  if (goal == null && corner == null && cushion == null) return "";
  const diff = (v, unit = "") => v == null ? "" : ` <span class="muted">(前日までの平均差 ${v >= 0 ? "+" : ""}${v.toFixed(1)}${unit})</span>`;
  const moist = goal == null && corner == null ? "" : `含水率 ゴール前 ${goal == null ? "-" : goal.toFixed(1) + "%"}・4角 ${corner == null ? "-" : corner.toFixed(1) + "%"}${diff(moistDiff, "ポイント")}`;
  const cush = cushion == null ? "" : `クッション値 ${cushion.toFixed(1)}${diff(cushionDiff)}`;
  return `<div class="pace"><div class="pl">馬場の計測値</div><div>${[moist, cush].filter(Boolean).join("<br>")}<div class="note" style="margin:0">含水率はこのレースの芝・ダート、平均差は同じ競馬場の前日までの計測平均との比較。</div></div></div>`;
}
function bar(v, max, cls = "") {
  const w = max > 0 && v != null ? Math.max(2, v / max * 100) : 0;
  return `<div class="bar ${cls}"><i style="width:${w}%"></i><span>${pct(v)}</span></div>`;
}
function finBar(r) {
  const cols = ["--f1", "--f2", "--f3", "--f4", "--f5"];
  let s = "", tip = [];
  for (let k = 1; k <= 5; k++) {
    const v = num(r[`${k}着の確率`]); if (v == null) continue;
    s += `<i class="${k >= 4 ? "out" + (k === 4 ? " first" : "") : ""}" style="width:${v * 100}%;background-color:var(${cols[k - 1]})"></i>`;
    tip.push(`${k}着 ${pct(v)}`);
  }
  const top3 = [1, 2, 3].reduce((a, k) => a + (num(r[`${k}着の確率`]) ?? 0), 0);
  return s ? `<div class="fin" title="${tip.join(" / ")}(馬券内 = 3着内 ${pct(top3)})">${s}</div>` : "";
}
function placeBar(top2, top3, max) {
  const w3 = max > 0 && top3 != null ? Math.max(2, top3 / max * 100) : 0;
  const w2 = max > 0 && top2 != null ? Math.max(0, top2 / max * 100) : 0;
  return `<div class="bar place-bar" title="2着内 ${pct(top2)} / 3着内 ${pct(top3)}"><i class="place-top3" style="width:${w3}%"></i><i class="place-top2" style="width:${w2}%"></i><span>2着内 ${pct(top2)} / 3着内 ${pct(top3)}</span></div>`;
}
// 前の名前で書かれた CSV も新しい名前で出す(11/28 ユーザーの指示「分かりやすい表現に」)
const REASON_ALIAS = { "父の産駒の2歳・新馬の成績": "父の早熟度(産駒の2歳・新馬の成績)" };
function parseReasons(text) {
  const out = []; const re = /(.*?)\(([+-]\d+(?:\.\d+)?)\)(?:・|$)/g; let m;
  while ((m = re.exec(text || "")) && m[0]) out.push([REASON_ALIAS[m[1]] || m[1], +m[2]]);
  return out;
}
const CATS = ["能力", "適性", "調子", "人", "展開"];
function catChips(r) {
  // 総合・能力・適性・調子・人・展開を2行で出す。1行目は相対値(このレースの中)、2行目は絶対値(検証期間の全出走馬の中)。
  // それぞれ星・点(0〜100)・確度。確度が低いものは薄く出す
  const stars = n => `<span class="stars">${"★".repeat(n)}<span class="dim">${"★".repeat(5 - n)}</span></span>`;
  const cats = ["総合", ...CATS].filter(c => num(r[`${c}_星`]) != null);
  if (!cats.length) return "";
  const cell = (c, st, pts, tip) => {
    const conf = r[`${c}_確度`] || "";
    return `<span class="cat conf-${conf}${c === "総合" ? " total" : ""}" title="${esc(tip)}"><b>${c}</b>${stars(st)}` +
      `<span class="cp">${pts ?? ""}</span><span class="cf">${esc(conf)}</span></span>`;
  };
  const rel = cats.map(c => cell(c, num(r[`${c}_星`]), num(r[`${c}_相対点`]),
    `${c}(相対): このレースで${r[`${c}_順位`]}位、点 ${r[`${c}_相対点`] ?? "-"}(1位が100・最下位が0)、レースの平均との差 ${r[`${c}_点`]}、確度 ${r[`${c}_確度`] || "-"}`));
  const hasAbs = cats.some(c => num(r[`${c}_絶対点`]) != null);
  const abs = hasAbs ? cats.map(c => cell(c, num(r[`${c}_絶対星`]) ?? 1, num(r[`${c}_絶対点`]),
    `${c}(絶対): 検証期間(2019〜2023年)の全出走馬の中で ${r[`${c}_絶対点`] ?? "-"}(上位 ${100 - (num(r[`${c}_絶対点`]) ?? 0)}%)、確度 ${r[`${c}_確度`] || "-"}`)) : [];
  return `<div class="cats2"><span class="cl">相対値</span><div class="cats">${rel.join("")}</div>` +
    (hasAbs ? `<span class="cl">絶対値</span><div class="cats">${abs.join("")}</div>` : "") + `</div>`;
}
function oddsTimes(v) { return Math.exp(v).toFixed(2); }
function reasonText(text) {
  // 「騎手の成績(+0.51)」→「騎手の成績(+0.51 ≒ ×1.67)」
  return parseReasons(text).map(([n, v]) => `${esc(n)}(${v >= 0 ? "+" : ""}${v.toFixed(2)} ≒ ×${oddsTimes(v)})`).join("・");
}
function reasonChips(r) {
  const tip = v => `点数の差 ${v >= 0 ? "+" : ""}${v}(勝つ見込みを約 ×${oddsTimes(v)})`;
  const val = v => `<span class="rv">${v >= 0 ? "+" : ""}${v.toFixed(2)}(×${oddsTimes(v)})</span>`;
  const up = parseReasons(r["根拠_上げた"]).map(([n, v]) => `<span class="chip up" title="${tip(v)}">▲ ${esc(n)} ${val(v)}</span>`);
  const dn = parseReasons(r["根拠_下げた"]).map(([n, v]) => `<span class="chip down" title="${tip(v)}">▼ ${esc(n)} ${val(v)}</span>`);
  return up.length || dn.length ? `<div class="reasons">${up.join("")}${dn.join("")}</div>` : "";
}

//   概要の見出しには両方、レース回顧の見出しには再現だけ(onlyResult)。「My予想」のリンクは別(My予想の欄)。
// JRA 公式の結果ページへのリンク(12/20 ユーザーの指示「レース回顧の3Dレース再現の横に JRA 公式のレース結果へのリンク」「新タブで開く」)。
// 末尾の検査値は拡張機能 netkeiba-odds-hider の jra-result-link.js と同じ式(数字20桁の桁ごとの重みの和 + 7 の 256 の余り。
// 2020年代の約400件の実例で全件一致。2030年以降は未検証)。race_id は 開催日8桁 + 場2桁 + 回2桁 + 日2桁 + R2桁。
const JRA_CHECK_WEIGHTS = [41, 74, 0, 0, 0, 7, 0, 49, 16, 115, 82, 181, 0, 0, 0, 0, 24, 123, 90, 189];
function jraResultUrl(rid) {
  const m = /^(\d{8})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(rid || ""));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 10) return "";
  const [, ymd, place, kai, day, race] = m, digits = place + ymd.slice(0, 4) + kai + day + race + ymd;
  let sum = 7;
  for (let i = 0; i < digits.length; i++) sum += JRA_CHECK_WEIGHTS[i] * Number(digits[i]);
  return "https://www.jra.go.jp/JRADB/accessS.html?CNAME=pw01sde10" + digits + "/" + (sum % 256).toString(16).toUpperCase().padStart(2, "0");
}
function jraResultLink(rid) {
  const url = jraResultUrl(rid);
  return url ? ` <a class="nk-link" href="${url}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="JRA公式サイトのこのレースの結果ページを新しいタブで開きます">JRA公式の結果 ↗</a>` : "";
}

// 3Dコース模型へのリンク(12/17 ユーザーの指示): レース前は「予想」だけ。結果が入ったら「再現」(結果に基づく)も足す。
function raceSimLinks(rid, onlyResult) {
  const venue = myPredVenue(rid);
  if (!window.RaceSim?.supportsRace(venue, state.info.get(rid))) return "";
  const href = mode => `./course.html?race=${encodeURIComponent(rid)}&day=${encodeURIComponent(String(rid).slice(0, 8))}&venue=${venue}${mode ? "&mode=" + mode : ""}`;
  const link = (mode, text, tip) => ` <a class="nk-link" href="${href(mode)}" target="_blank" rel="opener" onclick="return openRaceSimulation(event,this)" title="${tip}">${text} ↗</a>`;
  const done = (state.results.get(rid) || []).some(r => r["着順"] != null && String(r["着順"]).trim() !== "");
  const result = done ? link("result", "3Dレース再現", "確定した着順・走破タイム・通過順・上がりから、レースを3Dコース模型で再現します") : "";
  if (onlyResult) return result;
  return link("", "3Dレースシミュ", "予想どおりの隊列・着順を3Dコース模型で再生します") + result;
}

// ユーザー操作から開くことで、ポップアップ制限と既存のログイン引継ぎに対応する。
function openRaceSimulation(event, link) {
  event.stopPropagation();
  if (link.href.includes("mine=1") && !window.RaceSim.savedPrediction(new URL(link.href,location.href).searchParams.get("race"))) {
    const hint=link.parentElement.querySelector(".mp-launch-status");
    hint.textContent="My予想を入力するか、自動入力してから再生してください。保存できない場合はブラウザの設定をご確認ください。";
    return false;
  }
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return true;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) return true;
  // 12/23 ユーザーの指摘: iPhone の Safari では、コース模型を別のタブで開いておくと、Google ログインのタブが閉じたときに
  // そのタブへ切り替わってしまう。携帯の幅では新しいタブを作らず、同じタブで開く(戻るでビューアへ。ログインは同じタブなので引き継ぐ)
  if (window.matchMedia("(max-width: 760px)").matches) { location.href = url.href; return false; }
  let popup;
  try { popup = window.open(url.href, '_blank', 'popup=yes,width=1200,height=850,resizable=yes,scrollbars=yes'); }
  catch (_) { return true; }
  if (!popup) return true;
  try { popup.focus(); } catch (_) { /* 開いた画面があればフォーカス失敗は無視する。 */ }
  return false;
}
// 同じ理由で、ヘッダの「コース模型」も携帯の幅では同じタブで開く(12/23)
for (const a of document.querySelectorAll('header a[href="./course.html"], header a[href="./ratings.html"]')) a.addEventListener("click", e => {
  if (!window.matchMedia("(max-width: 760px)").matches || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  location.href = e.currentTarget.href;
});

// 調教の仕上がり(調教_<日>.csv。表示だけで予想には使わない)
function trainingCard(rid, rows) {
  const tip = (name, text) => `<th${name === "ふだんとの差" || /^(仕上がり点|14日の本数|補正の)/.test(name) ? ` data-dir="-1"` : ""} title="${esc(text)}" style="text-decoration:underline dotted">${name}</th>`;   // data-dir=-1: 最初に押したとき大きい順
  const t = state.training.get(rid) || new Map();
  // 12/20 ユーザーの指示: 調教の補正(U64)で勝率・順位がどう動いたか(補正前 → 予想 CSV の今の値)と、補正を外す✓をこの欄に出す
  const csv = state.races.get(rid) || [], act = activeRows(csv);
  const bef = act.map(r => num(r[TRAIN_BEFORE])), hasAdj = bef.every(v => v != null) && act.some((r, i) => Math.abs((num(r["平均_勝率"]) ?? 0) - bef[i]) > 1e-9);
  const brank = hasAdj ? rankOf(bef) : [], arank = rankOf(act.map(r => num(r["平均_勝率"])));   // 今の順位も取消を除いて並べ直す(指摘4)
  const adj = new Map(act.map((r, i) => [num(r.umaban), { d: hasAdj ? (num(r["平均_勝率"]) - bef[i]) * 100 : null, mv: hasAdj ? brank[i] - arank[i] : null, b: bef[i], a: num(r["平均_勝率"]), br: brank[i], ar: arank[i] }]));
  const list = [...rows].sort((a, b) => num(a.umaban) - num(b.umaban)).map(r => [r, t.get(num(r.umaban))]).filter(x => x[1] || (hasAdj && adj.has(num(x[0].umaban))));   // filter の中は x[0](map の r は届かない。調教の表に無い馬で ReferenceError になっていた。12/23)
  if (!list.length) return "";
  const adjCells = r => {
    const x = adj.get(num(r.umaban));
    if (!hasAdj || !x) return `<td>—</td><td>—</td>`;
    const d = Math.abs(x.d) < 0.05 ? "±0.0" : `<span class="chg ${x.d > 0 ? "up" : "down"}" style="margin:0">${x.d > 0 ? "+" : ""}${x.d.toFixed(1)}%</span>`;
    return `<td data-sort="${x.d}" title="補正前 ${pct(x.b)} → 補正後 ${pct(x.a)}">${d}</td><td data-sort="${x.mv}" title="補正前 ${x.br}位 → 補正後 ${x.ar}位">${x.mv ? moveMark(x.mv) : "—"}</td>`;
  };
  let summary = "";
  if (hasAdj) {
    const h0 = act[brank.indexOf(1)], h1 = act[arank.indexOf(1)], moved = [...adj.values()].filter(x => x.mv).length;
    const who = r => r ? `${esc(r.umaban)}番 ${esc(r.horse_name || "")}` : "-";
    summary = `<p style="font-size:13px;margin:4px 0"><b>調教の補正</b>: ` + (h0 && h1 && +h0.umaban !== +h1.umaban ? `本命が変わった(${who(h0)} → ${who(h1)})` :
      `本命は変わらず(${who(h1)} ${pct(num(h1?.[TRAIN_BEFORE]))} → ${pct(num(h1?.["平均_勝率"]))})`) + `。順位が動いたのは ${moved}頭。` +
      `<span class="muted">右の2列だけは予想の勝率に反映済みの補正(補正前 → 今の予想)。</span></p>`;
  }
  const box = hasAdj || state.noTrain ? `<label class="muted" style="font-size:13px" title="✓のとき、出走馬の表などの勝率・順位・2着内・3着内・妥当オッズ・1〜5着を、調教の補正をかける前の値で出す。推奨買い目・組み合わせ・自信・混戦は補正込みのまま。得意モデル・モデルを選んだ表示は、もともと補正を含まないので使えません。馬場傾向の分を外しているときも使えません(馬場抜きは調教の補正も入っていないため)。どちらか片方だけ選べます">` +
    `<input type="checkbox" class="noTrain" ${state.noTrain ? "checked" : ""} ${state.favActive || state.noBias || !canNoTrain(csv) ? "disabled" : ""}> 調教の仕上がり分を予想から外す</label>` : "";
  const cell = (v, d, sign) => num(v) == null ? "—" : (sign && num(v) > 0 ? "+" : "") + num(v).toFixed(d);
  const body = list.map(([r, x = {}]) => `<tr><td>${umaBadge(num(r.umaban), rid, rows)}</td><td>${markSelect(rid, num(r.umaban))}</td><td style="text-align:left">${esc(r.horse_name || r["馬名"] || "")}</td><td>${esc(x["調教区分"])}</td>` +
    `<td>${cell(x["仕上がり点"], 0)}</td><td>${cell(x["ふだんとの差"], 2, true)}</td>` +
    `<td>${cell(x["坂路4F"], 1)}</td><td>${cell(x["ウッド5F"], 1)}</td><td>${cell(x["14日の本数"], 0)}</td><td>${cell(x["最後の調教から"], 0)}</td>${adjCells(r)}</tr>`).join("");
  return `<div class="card training-card" data-pop="調教の仕上がり"><h3>調教の仕上がり</h3>` + summary + box +
    (t.size ? `<p class="muted" style="font-size:13px">調教の時計とコースだけから。仕上がり点は同じ開催日の同じ区分(新馬どうし・2戦目以降どうし)の中の百分位(高いほど速い追い切り)。` +
    `ふだんとの差は、1年以内の過去のレースの追い切りと比べた今回の速さ(プラスが速い)。ふだんとの差だけで上位を選んでも、無作為に選ぶのと当たりは変わりません(2020〜2023年の確認)。</p>` : "") +
    `<div class="scroll"><table class="domsort" data-keep="training"><thead><tr><th>馬番</th><th title="自分で付ける印。出走馬の表と同じもの">印</th><th>馬名</th><th>区分</th>${tip("仕上がり点", "レース前14日で一番速い追い切り(坂路・ウッドそれぞれ)を、その調教日の全馬の時計と比べて平均し、同じ開催日の同じ区分(新馬どうし・2戦目以降どうし)の中で順位にした点。100が一番速く、50が真ん中。ほかの馬との比較で、この馬のふだんとは比べていません")}${tip("ふだんとの差", "今回の追い切りの速さ − この馬の1年以内の過去のレース前の追い切りの速さの平均。プラスはいつもより速い、マイナスは遅い(単位は、その日の時計のばらつきを1とした値)。比べる過去のレースが無ければ —")}<th>坂路4F</th><th>ウッド5F</th>${tip("14日の本数", "開催日の前14日間(当日は含まない)に記録された坂路とウッドの調教の本数の合計。軽い調教も1本に数え、1日に2本なら2本")}<th>最後の調教から(日)</th>${tip("補正の勝率", "調教の補正で勝率が何ポイント動いたか(補正前 → 今の予想)。予想に反映済み")}${tip("補正の順位", "調教の補正で予想順位がいくつ動いたか(↑ は上がった)。予想に反映済み")}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}

// モデルの選択(12/20): state.modelPick は race_id → 選んだモデルの配列(全部なら総合)。無ければ選んでいない(得意モデルのみの✓に従う)
function modelPickOf(rid, allMs) {
  const v = state.modelPick?.get(rid);
  const xs = v ? allMs.filter(m => v.includes(m)) : null;
  return xs && xs.length ? xs : null;
}
// 選べるのは自信の上位% を持つ予想のモデルだけ(調教補正前・当日前は比べる用の列なので選ばせない)
const pickable = (r0, m) => num(r0[`${m}_自信の上位%`]) != null;
function pickBox(rid, m, on) {
  return `<input type="checkbox" class="model-pick" data-rid="${esc(rid)}" data-m="${esc(m)}" ${on ? "checked" : ""} ` +
    `title="${m ? "このモデルを予想の平均に入れる(複数選べる。総合とは一緒に選べない)" : "6モデルの平均(総合)で出す"}" style="margin:0 6px 0 0;vertical-align:middle">`;
}
// 個別レースのホップアウト。親でイベント設定まで済ませた実物を移す。
const racePopouts = new Map();
const raceListeners = [];
function onRaceDocument(type, listener) {
  raceListeners.push([type, listener]);
  document.addEventListener(type, listener);
}
function raceDocuments() {
  const docs = [document];
  for (const p of racePopouts.values()) if (!p.win.closed) docs.push(p.doc);
  return docs;
}
function raceAll(selector) {
  return raceDocuments().flatMap(d => [...d.querySelectorAll(selector)]);
}
function raceOne(selector) {
  for (const d of raceDocuments()) {
    const el = d.querySelector(selector);
    if (el) return el;
  }
  return null;
}
// 入力中とみなす要素(文字の入力・選択肢)。チェックボックス・ボタンは押したあともフォーカスが残るので含めない(12/21 Codex Rv)
const EDITING_SEL = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, select';
function raceInputActive() {
  return raceDocuments().some(d => d.activeElement?.matches(EDITING_SEL));
}
// ---------- マウスを合わせたときの説明(12/26 ユーザーの指示「右下でなく右上に」) ----------
// ブラウザ標準の title は出る位置を変えられないので、マウスのときだけ自前の吹き出しをポインタの右上に出す。title の書き方は今までどおりでよい。
// 文書全体で受けるので、表を作り直したあと・別ウインドウ・ダイアログでも効く。合わせている間は title を空にして標準の吹き出しを止め、離れたら戻す。
// タッチ・ペンでは何もしない(今までどおり)
const hoverTip = { el: null, text: "", x: 0, y: 0, timer: 0, box: null, quiet: false, obs: null };
const tipSvgTitle = el => el.namespaceURI === "http://www.w3.org/2000/svg" ? [...el.children].find(c => c.localName === "title") || null : null;
function tipHolder(target) {
  for (let el = target; el && el.nodeType === 1; el = el.parentElement)
    if (el === hoverTip.el || tipSvgTitle(el) || el.hasAttribute("title")) return el;
  return null;
}
function tipText(el, value) {   // value を渡すと書き換える
  const node = tipSvgTitle(el);
  if (value === undefined) return node ? node.textContent : el.getAttribute("title") || "";
  if (node) node.textContent = value; else el.setAttribute("title", value);
}
function hideHoverTip() {
  clearTimeout(hoverTip.timer);
  clearInterval(hoverTip.watch);
  hoverTip.box?.remove();
  hoverTip.box = null;
}
function leaveHoverTip() {
  hideHoverTip();
  hoverTip.obs?.disconnect();
  if (hoverTip.el && hoverTip.text && !tipText(hoverTip.el)) tipText(hoverTip.el, hoverTip.text);
  hoverTip.el = hoverTip.obs = null;
  hoverTip.text = "";
  hoverTip.quiet = false;
}
function enterHoverTip(el) {
  hoverTip.el = el;
  hoverTip.text = tipText(el);
  if (!hoverTip.text) return;
  tipText(el, "");
  // 合わせている間に、画面の側が title を書き換えたとき(自動入力の印など)は、新しい文にする
  hoverTip.obs = new MutationObserver(() => {
    hoverTip.text = tipText(el);
    if (hoverTip.text) { tipText(el, ""); hoverTip.obs.takeRecords(); }
    hideHoverTip();
  });
  hoverTip.obs.observe(el, { attributes: true, attributeFilter: ["title"] });
}
function hoverTipPlace(x, y, w, h, vw, vh) {   // ポインタの右上。右にはみ出すなら左へずらし、上に入らなければポインタの下
  const left = Math.max(8, Math.min(x + 12, vw - w - 8));
  const top = y - 12 - h >= 8 ? y - 12 - h : y + 22 + h <= vh - 8 ? y + 22 : Math.max(8, vh - h - 8);
  return { left, top };
}
function showHoverTip() {
  const { el, text, x, y } = hoverTip;
  if (!el?.isConnected || !text) return;
  const doc = el.ownerDocument, box = doc.createElement("div");
  box.className = "hover-tip";
  box.setAttribute("aria-hidden", "true");
  box.textContent = text;
  (el.closest("dialog[open]") || doc.body).append(box);   // ダイアログは一番上の層なので、その中に置く
  const at = hoverTipPlace(x, y, box.offsetWidth, box.offsetHeight, doc.documentElement.clientWidth, doc.defaultView.innerHeight);
  box.style.left = at.left + "px";
  box.style.top = at.top + "px";
  hoverTip.box = box;
  // 出している間に表が作り直されて元の要素が消えたら、マウスが動かなくても消す(12/26 Rv)
  hoverTip.watch = setInterval(() => { if (!el.isConnected) leaveHoverTip(); }, 200);
}
onRaceDocument("pointerover", e => {
  if (e.pointerType !== "mouse") return;
  const el = tipHolder(e.target);
  if (el === hoverTip.el) return;
  leaveHoverTip();
  if (el) enterHoverTip(el);
});
onRaceDocument("pointermove", e => {
  if (e.pointerType !== "mouse" || !hoverTip.text || hoverTip.box || hoverTip.quiet) return;
  hoverTip.x = e.clientX; hoverTip.y = e.clientY;
  clearTimeout(hoverTip.timer);
  hoverTip.timer = setTimeout(showHoverTip, 350);
});
onRaceDocument("pointerout", e => { if (!e.relatedTarget) leaveHoverTip(); });
for (const type of ["pointerdown", "keydown"]) onRaceDocument(type, () => { hoverTip.quiet = true; hideHoverTip(); });
for (const type of ["wheel", "scroll"]) onRaceDocument(type, hideHoverTip);
function restoreRacePopout(name) {
  const p = racePopouts.get(name);
  if (!p) return;
  racePopouts.delete(name);
  clearInterval(p.timer);
  if (p.card) {
    p.slot.replaceWith(p.card);
    p.card._foldRefresh?.();
  } else p.slot?.remove();
  if (!p.win.closed) p.win.close();
}
function closeRacePopouts() {
  for (const name of racePopouts.keys()) restoreRacePopout(name);
}
// 再読み込み・閉じる前に、出していたエリアを覚える(戻すのは下の「前回ホップアウトしていた」の欄から。12/21)
// 出し直していない候補(racePopoutPending)も残す。値が配列でなければ捨てる(12/21 Codex Rv)
function readSavedPopouts() {
  try { const v = JSON.parse(sessionStorage.getItem("keiba-viewer:popouts") || "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch (e) { return []; }
}
function writeSavedPopouts(names) {
  try { names.length ? sessionStorage.setItem("keiba-viewer:popouts", JSON.stringify(names)) : sessionStorage.removeItem("keiba-viewer:popouts"); } catch (e) {}
}
let racePopoutPending = readSavedPopouts().filter(n => n !== "各馬のペース");   // 各馬のペースは開閉だけにした(12/26)。   // 読み込んだときに一度だけ読む
window.addEventListener("pagehide", () => {
  writeSavedPopouts([...new Set([...racePopouts.keys(), ...racePopoutPending])]);
  closeRacePopouts();
});
function pauseRacePopouts() {
  for (const p of racePopouts.values()) {
    p.slot = p.card = null;
    p.doc.title = p.name;
    p.main.textContent = "元のページでレースを選んでください。";
  }
}
function openRacePopout(card, rid) {
  const name = card.dataset.pop;
  // 同じエリアがもう出ていれば、そのウインドウを前に出すだけ(二重に開かない。12/21 Codex Rv)
  const open = racePopouts.get(name);
  if (open && !open.win.closed) { try { open.win.focus(); } catch (e) {} return true; }
  const win = window.open("", "_blank", "popup,width=900,height=620,resizable=yes,scrollbars=yes");
  if (!win) { alert("ホップアウトできませんでした。このページのポップアップを許可してください。"); return false; }
  racePopoutPending = racePopoutPending.filter(x => x !== name);
  document.querySelectorAll("#main .popout-restore [data-name]").forEach(b => { if (b.dataset.name === name) b.remove(); });
  const doc = win.document;
  win.openRaceSimulation = openRaceSimulation;
  doc.documentElement.lang = "ja";
  if (document.documentElement.dataset.theme) doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
  document.querySelectorAll("style, link[rel=stylesheet]").forEach(s => doc.head.append(s.cloneNode(true)));
  const css = doc.createElement("style");
  css.textContent = `
    body { display:block; margin:0; height:auto; overflow:auto }
    main#main { padding:8px; margin:0; width:auto; overflow:visible }
    #main > [data-pop] > .fold-card, #main > [data-pop] > div:not(.card) > .fold-card { pointer-events:none }
    #main .fold-card > * { pointer-events:auto }
    #main > [data-pop] > .fold-card > .fold-mark, #main > [data-pop] > div:not(.card) > .fold-card > .fold-mark,
    #main > [data-pop] .pop-btn { display:none }
    #main > [data-pop] [data-pop] .pop-btn { display:inline-block }
  `;
  doc.head.append(css);
  for (const [type, listener] of raceListeners) doc.addEventListener(type, listener);
  const main = doc.createElement("main");
  main.id = "main";
  doc.body.append(main);
  const p = { name, win, doc, main };
  racePopouts.set(name, p);
  p.timer = setInterval(() => {
    if (win.closed) restoreRacePopout(name);
  }, 400);
  showRacePopout(p, card, rid);
}
function showRacePopout(p, card, rid, refreshing = false) {
  const { name, win, main, doc } = p;
  doc.title = name + " — " + title(rid);
  const slot = document.createElement("div");
  slot.className = "card pop-slot";
  const focus = document.createElement("button"), back = document.createElement("button");
  focus.textContent = "ホップアウト中 ↗";
  focus.title = name + "を前面に表示";
  focus.onclick = () => win.focus();
  back.textContent = "戻す";
  back.onclick = () => restoreRacePopout(name);
  slot.append(name + "　", focus, " ", back);
  p.slot = slot;
  if (card) card.replaceWith(slot);
  else document.getElementById("main").append(slot);
  if (refreshing && p.rid === rid && doc.activeElement?.matches(EDITING_SEL)) {
    state.renderPending = true;
    return;
  }
  p.card = card;
  if (card) {
    card.classList.remove("folded");
    if (card.matches("details")) card.open = true;
    main.replaceChildren(card);
  } else {
    main.textContent = "まだ出ていません。このレースの" + name + "はまだ作られていません。";
  }
  if (p.rid !== rid) win.scrollTo(0, 0);
  p.rid = rid;
}
function mountRacePopouts(rid, refreshing) {
  const cards = new Map();
  const mine = document.querySelector("#main details.mypred");
  if (mine) mine.dataset.pop = "My予想";
  for (const card of document.querySelectorAll("#main [data-pop]")) {
    const name = card.dataset.pop;
    const head = card.querySelector("h3,h4,summary,.ql");
    const btn = document.createElement("button");
    btn.className = "pop-btn";
    btn.type = "button";
    btn.textContent = "↗";
    btn.title = name + "をホップアウト（別ウインドウで表示）";
    btn.setAttribute("aria-label", btn.title);
    btn.onclick = e => {
      e.stopPropagation();
      e.preventDefault();
      openRacePopout(card, rid);
    };
    head.append(btn);
    cards.set(name, card);
  }
  // 前回(再読み込みの前)ホップアウトしていたエリアを、1つずつ押して出し直せる欄。
  // ブラウザは1回の操作で1つしか別ウインドウを開かせないので、まとめては開かない(12/21)
  racePopoutPending = racePopoutPending.filter(n => !racePopouts.has(n));
  if (racePopoutPending.length) {
    const bar = document.createElement("div");
    bar.className = "card muted popout-restore";
    bar.style.cssText = "display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 10px";
    bar.append("前回ホップアウトしていたエリア:");
    for (const n of racePopoutPending) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = "↗ " + n; b.title = n + "をもう一度ホップアウトする"; b.dataset.name = n;
      // 開けたときだけ候補から外す(ポップアップが止められたら残して、許可のあと押し直せる)
      b.onclick = () => { const c = cards.get(n); if (c && openRacePopout(c, rid)) { b.remove(); if (!bar.querySelector("[data-name]")) bar.remove(); } };
      if (!cards.has(n)) { b.disabled = true; b.title = "このレースでは" + n + "がまだ出ていません"; }
      bar.append(b);
    }
    const x = document.createElement("button");
    x.type = "button"; x.textContent = "消す"; x.title = "この欄を消す(覚えた一覧も消す)";
    x.onclick = () => { racePopoutPending = []; writeSavedPopouts([]); bar.remove(); };
    bar.append(x);
    document.getElementById("main").prepend(bar);
  }
  // 回顧の中のレースレベルも、親カードを移動した後で参照できる。
  for (const [name, p] of racePopouts) {
    if (p.win.closed) restoreRacePopout(name);
    else showRacePopout(p, cards.get(name), rid, refreshing);
  }
}

function renderRace(rid, refreshing = false) {
  const base = [...state.races.get(rid)];
  const fav = favModels(base);
  const favoriteReady = canFavorite(base, fav);
  // 12/20 ユーザーの指示: 「モデルごとの自信」の表でモデルを選ぶと、そのレースの予想を選んだモデルだけの平均で出す。
  // 選び方は「総合」か「個別のモデル(複数可)」のどちらか(両方は選べない)。選んだものはレースごとに、このタブのあいだ覚えておく
  const tableMs = models(base), allMs = tableMs.filter(m => pickable(base[0], m));
  const pick0 = modelPickOf(rid, allMs);
  const pick = pick0 && (pick0.length === allMs.length || canFavorite(base, pick0)) ? pick0 : null;
  const pickOn = !!pick && pick.length < allMs.length;
  state.favActive = pickOn || (!pick && favoriteReady && favView());
  const useMs = pickOn ? pick : fav;
  // 調教の仕上がり分を外す(✓は調教の仕上がり欄。得意モデル・モデルの選択はもともと補正を含まない平均なので、そのときは使わない)
  state.noBias = !state.favActive && noBiasSaved() && canNoBias(rid, base);
  state.noTrain = !state.favActive && !state.noBias && noTrainSaved() && canNoTrain(base);
  const rows = (state.favActive ? favRows(base, useMs) : state.noBias ? noBiasRows(rid, base) : state.noTrain ? noTrainRows(base) : base).sort((a, b) =>
    (num(a["オッズで取消"]) === 1 ? 1 : 0) - (num(b["オッズで取消"]) === 1 ? 1 : 0) || (num(a["平均_順位"]) ?? Infinity) - (num(b["平均_順位"]) ?? Infinity));
  const ms = state.favActive ? useMs : models(rows), r0 = rows[0];
  // 得意モデルのみの予想を表示するチェック(展開予想と出走馬の欄の両方に出す。どちらで切り替えても同じ)
  const favBox = !fav.length ? "" :
    `<label class="muted fav-box" style="font-size:13px" title="このレースの条件が得意なモデル: ${esc(r0["得意な条件"] || fav.join("・"))}">` +
    `<input type="checkbox" class="favView" ${state.favActive && !pickOn ? "checked" : ""} ${favoriteReady && !pick ? "" : "disabled"}> 得意モデルのみの予想を表示</label>`;
  const favNote = pickOn ? `<div class="note fav-note">「モデルごとの自信」の表で選んだモデル(${esc(pick.join("・"))})だけの平均で出しています。` +
    `推奨買い目・組み合わせ・自信の段階・混戦の段階・確度は6モデルの平均のまま。総合に戻すには表の「総合」を選んでください。</div>` :
    state.noBias ? `<div class="note fav-note">馬場傾向の分を外した勝率で出しています(馬場傾向を抜いた予想と比べる の欄の✓)。調教の補正も入っていません。2着内・3着内・1〜5着は、外したことで動いた分だけを今の値に足しています。` +
    `推奨買い目・組み合わせ・自信の段階・混戦の段階・確度は今の予想のまま。</div>` :
    state.noTrain ? `<div class="note fav-note">調教の仕上がり分(調教の補正)を外した勝率で出しています(調教の仕上がり欄の✓)。2着内・3着内・1〜5着は、外したことで動いた分だけを今の値に足しています。` +
    `推奨買い目・組み合わせ・自信の段階・混戦の段階・確度は補正込みのまま。</div>` :
    state.favActive ? `<div class="note fav-note">得意モデル(${esc(fav.join("・"))})だけの平均で出しています` +
    `(${esc(r0["得意な条件"] || "")})。推奨買い目・組み合わせ・自信の段階・混戦の段階・確度は6モデルの平均のまま。</div>` : "";
  const maxWin = Math.max(...rows.map(r => num(r["平均_勝率"]) || 0));
  // 2着内・3着内: 専門モデル(U20)を重ねた 平均_2着内・平均_3着内 があればそれ(得意モデルだけの平均を出しているときはモデルの平均)
  const stacked = (r, k) => num(r[`平均_${k}`]);
  const top3 = r => { if (num(r["オッズで取消"]) === 1) return null; const s = stacked(r, "3着内"); if (s != null) return s; return wMean(r, ms, "", "3着内"); };
  const top2 = r => { if (num(r["オッズで取消"]) === 1) return null; const s = stacked(r, "2着内"); if (s != null) return s; return wMean(r, ms, "", "2着内"); };
  const maxTop3 = Math.max(...rows.map(r => top3(r) || 0));
  const has = c => c in r0;

  const simVenue = myPredVenue(rid);
  const simLink = raceSimLinks(rid, false);
  // 見出し
  let html = `<div class="card"><h2>${title(rid)} <span class="muted" style="font-size:14px;font-weight:400">` +
    `${ymdw(rid.slice(0, 8))} 発走 ${hhmm(r0.hasso_time)}・${rows.length}頭</span>` +
    // netkeiba の同じレース(別のタブで開く。2026-11-22 ユーザーの指示)。見出しを押したときのたたむ動きはさせない
    ` <a class="nk-link" href="https://race.netkeiba.com/race/${state.results.has(rid) ? "result" : "shutuba"}.html?race_id=${nkRaceId(rid)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="netkeiba の${state.results.has(rid) ? "結果" : "出馬表"}を別のタブで開く">netkeiba ↗</a>${simLink}</h2>${overview(rid)}` +
    `<div class="meters">${confMeter(rows)}${mixMeter(rows)}</div></div>` + renderReview(rid, rows);

  // モデルごとの自信
  const roiOf = m => Object.fromEntries((r0[`${m}_区分の回収率`] || "").split(" / ").filter(Boolean)
    .map(s => { const i = s.lastIndexOf(" "); return [s.slice(0, i), parseFloat(s.slice(i + 1))]; }));
  const bets = [...new Set(ms.flatMap(m => Object.keys(roiOf(m))))];
  // モデルごとの自信と区分の回収率(カードの一番下に出す)
  let modelCard = `<div class="card" data-pop="モデルごとの自信"><h3>モデルごとの自信と、その区分の過去の回収率${updTag("予想", rid)}</h3><div class="scroll"><table>` +
    `<tr><th>モデル</th><th>区分</th>${bets.map(b => `<th class="n">${esc(b)}</th>`).join("")}</tr>`;
  // 総合の行(2026-11-28 ユーザーの指示「自信の区分ごとの回収率みたいに総合を」): 6モデルの平均の自信の上位%から区分を決め、
  // 自信の区分ごとの回収率.csv の「総合」の行の回収率を出す
  {
    const c = confLevel(rows), top = c?.top;
    const edges = [5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 101];
    const labels = ["上位5%", "上位5〜10%", "上位10〜15%", "上位15〜20%", "上位20〜30%", "上位30〜40%", "上位40〜50%", "上位50〜60%", "上位60〜70%", "上位70〜80%", "上位80〜90%", "上位90〜100%"];
    const lab = top == null ? null : labels[edges.findIndex(e => top < e)] ?? labels[labels.length - 1];
    const br = lab && (state.band || []).find(x => x["モデル"] === "総合" && x["自信の区分"] === lab);
    // 回収率の表が無くても総合の行は出す(モデルの✓を戻す「総合」が押せるように。Codex Rv)
    modelCard += `<tr style="font-weight:600"><td style="font-size:12px">${pickBox(rid, "", !state.favActive)}総合(6モデルの平均)</td><td>${lab ? `<span class="chip ${bandTone(lab)}" title="上位 ${fix(top)}%${c.exact ? "" : "(各モデルの平均で代用)"}">${esc(bandShort(lab))}</span>` : "—"}</td>` +
      bets.map(b => { const v = num(br?.[`${b}_回収率`]); return `<td class="n"><span class="${v >= 100 ? "hi" : ""}">${v == null ? "" : fix(v) + "%"}</span></td>`; }).join("") + `</tr>`;
  }
  for (const m of tableMs) {
    const roi = roiOf(m);
    modelCard += `<tr><td style="font-size:12px">${pickable(r0, m) ? pickBox(rid, m, state.favActive && ms.includes(m)) : ""}${esc(m)}</td><td><span class="chip ${bandTone(r0[`${m}_自信の区分`])}" ` +
      `title="上位 ${fix(num(r0[`${m}_自信の上位%`]))}%">${esc(bandShort(r0[`${m}_自信の区分`]))}</span></td>` +
      bets.map(b => `<td class="n"><span class="${roi[b] >= 100 ? "hi" : ""}">${roi[b] == null ? "" : roi[b] + "%"}</span></td>`).join("") + `</tr>`;
  }
  // 12/20 ユーザーの指示: モデルを選ぶチェックの説明を欄の中に書く
  modelCard += `</table></div><div class="note">✓で予想に使うモデルを選べます。「総合」は6モデルの平均(ふだんの予想)。個別のモデルに✓を入れると、` +
    `このレースの出走馬の表などの勝率・順位・2着内・3着内・妥当オッズ・1〜5着を、✓を入れたモデルだけの平均で出し直します(複数選べます)。` +
    `総合と個別のモデルは一緒には選べず、個別を全部外す・全部選ぶと総合に戻ります。推奨買い目・組み合わせ・自信・混戦は6モデルの平均のまま。` +
    `選んだものはレースごとに覚え、ページを読み直すと消えます(得意モデルのみの✓の状態に戻ります)。</div>`;
  modelCard += `<div class="note">回収率は検証期間(2019〜2023年)にその区分だったレースで、予想順位どおりに単勝1位・複勝1位・馬連1-2・馬単1→2・3連複1-2-3 を各1点買ったとき。緑は 100% 以上。区分にのせると自信の上位%。</div></div>`;

  // 展開・馬場
  let pace = PACE.filter(([, c]) => has(c) && num(r0[c]) != null).map(([label, c, g, f]) => {
    const guide = r0[g] || "", i = guide.indexOf("(");
    const word = i > 0 ? guide.slice(0, i) : guide, why = i > 0 ? guide.slice(i + 1, -1) : "";
    return `<div class="pace"><div class="pl">${esc(label)}</div><div><b>${esc(f(num(r0[c])))}</b>` +
      (word ? ` <span class="chip ${paceTone(word)}">${esc(word)}</span>` : "") + confChip(r0, label) +
      (why || r0[`${label}の確度の根拠`] ? `<div class="note" style="margin:0">${esc(why)}${why && r0[`${label}の確度の根拠`] ? "。" : ""}` +
        `${r0[`${label}の確度の根拠`] ? "確度の根拠: " + esc(r0[`${label}の確度の根拠`]) : ""}</div>` : "") + `</div></div>`;
  }).join("");
  const info = RACE_INFO.filter(has).map(c => `<dt>${esc(c)}</dt><dd>${esc(r0[c])}</dd>`).join("");
  pace = levelRow(r0) + t1000Row(r0) + winTimeRow(state.info.get(rid), rid) + predLapRow(r0, state.info.get(rid)) + settleRow(rows) + pace + paceComparison(rid, rows);
  // 馬場傾向: 3項目 × 内外・前後を、図(縦 内外・横 前後)と表の1枚に(11/23)
  const cell = label => {
    const g = BIAS.find(x => x[0] === label);
    if (!g || !has(g[1]) || num(r0[g[1]]) == null) return null;
    const guide = r0[g[2]] || "", i = guide.indexOf("(");
    const word = i > 0 ? guide.slice(0, i) : guide, why = i > 0 ? guide.slice(i + 1, -1) : "";
    const v = num(r0[g[1]]), src = r0[`${label}の確度`] ? r0 : (state.info.get(rid) || {}), cw = src[`${label}の確度の根拠`];
    return { v, lo: v, hi: v, guide, html: `<span title="${esc(why)}${why && cw ? "。" : ""}${cw ? "確度の根拠: " + esc(cw) : ""}"><b>${v >= 0 ? "+" : ""}${v.toFixed(3)}</b>` +
      (word ? `<br><span class="chip ${biasTone(word)}">${esc(word)}</span>` : "") + confChip(src, label) + `</span>` };
  };
  const bItems = BP_ITEMS.map(([n, color]) => ({ name: n, color, inner: cell(n + "の内外"), front: cell(n + "の前後") })).filter(x => x.inner || x.front);
  const ra = raceBiasActual(rid);
  const nTo = num(r0["今日のレース数"]);
  const todayPt = nTo && num(r0["今日の内外"]) != null && num(r0["今日の前後"]) != null ? [{ name: `今日のここまで(${nTo}レース)`, short: "今日", color: "#ff8a3d",
    inner: { v: num(r0["今日の内外"]), lo: num(r0["今日の内外"]), hi: num(r0["今日の内外"]), html: `<b>${num(r0["今日の内外"]) >= 0 ? "+" : ""}${num(r0["今日の内外"]).toFixed(3)}</b>` },
    front: { v: num(r0["今日の前後"]), lo: num(r0["今日の前後"]), hi: num(r0["今日の前後"]), html: `<b>${num(r0["今日の前後"]) >= 0 ? "+" : ""}${num(r0["今日の前後"]).toFixed(3)}</b>` } }] : [];
  const bNorm = { inner: biasNorm(bItems.find(x => x.inner)?.inner.guide || ""), front: biasNorm(bItems.find(x => x.front)?.front.guide || "") };
  const rSurf = state.info.get(rid)?.["芝ダ"] || r0["芝ダ"] || "";
  const bias = bItems.length ? biasPanel(bItems, bNorm, ra && (ra.inner != null || ra.front != null) ? { ...ra, name: "このRの結果" } : null, [...todayPt, ...stateBiasPts(rid)],
    "馬場傾向マップ", blockTrail(rid.slice(0, 8), rid.slice(8, 10), rSurf)) : "";
  const tenkaiCard = `<div class="card" data-pop="展開予想" data-fold="baba-tenkai"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h3 style="margin:0">展開予想${updTag("予想", rid)}</h3>${favBox}</div>${favNote}` +
    `${pace || `<span class="muted">列がありません</span>`}<div id="formationView"></div>` + predictedCornersHTML(rid, rows) +
    (pace ? `<div class="note">目安(札)は検証期間(2019〜2023年)の同じ芝ダのレースと比べたもの。ペース予想の数字はコースの基準タイムとの差で、ふつうのレースでも前に行く馬は基準より少し速い(平均は下の行のとおり)ので、札はそれと比べた速さ。逃げ・先行馬が多くペースが速いと差しが届きやすく、少なく遅いと前が残りやすい。</div>` : "") +
    `</div>`;
  const today = todayBiasRows(r0, rid);
  // 勝ちタイムの予想・結果と、馬場の速さ(この日の前のレースの時計)は別の行に分ける(12/29 ユーザーの指示)
  const ck = clockPct(rid);
  const clockRow = dayClockRow(rid) + (ck.pred == null ? "" : `<div class="pace"><div class="pl">勝ちタイムの予想</div><div><b>${clock(ck.sec)}</b> ${clockChip(ck.pred, "予想")} ${clockVs(rid, ck.sec)} <span class="muted">(${pctFmt(ck.pred)})</span>` +
    (ck.act != null ? `<div class="muted">結果 ${clock(ck.actSec)}・${esc(clockWord(ck.act))}(${pctFmt(ck.act)})</div>` : "") + clockGraph(ck.pred, ck.act) +
    `<div class="note" style="margin:0">馬場だけでなく、クラスやメンバーの強さも入った予想。馬場の速さは上の「時計」を、比べた平均の馬場と速い・遅いの理由は展開予想の「勝ちタイムの予想」を参照。</div></div></div>`);
  const predTravel = state.predTravel?.get(rid);   // 予想走行距離(出走馬の表の一番右。12/20 ユーザーの指示)
  const babaCard = `<div class="card" data-pop="馬場傾向予想" data-fold="baba-tenkai"><h3>馬場傾向予想（仮）<button class="help" data-help="baba" title="馬場傾向予想の各項目の説明(別ウインドウ)">？</button>${updTag("予想", rid)}</h3>` +
    `${info ? `<dl class="kv">${info}</dl>` : ""}` + goingRow(rid, state.info.get(rid)?.["芝ダ"] || r0["芝ダ"] || "", [r0["予想時の馬場状態"]]) + babaMeasurement(r0) + babaCompare(rid) + clockCompare(rid) + (clockRow ? `<div style="margin-top:6px">${clockRow}</div>` : "") +
    `<div class="note" style="margin:4px 0">グラフ: <span style="color:var(--accent)">●</span> 予想(帯は幅)、<span style="color:var(--muted)">│</span> そのコースのふだん、<span style="color:#f5c400">◆</span> このレースの結果(結果が出たら)。</div>` +
    (bias ? `<div style="margin-top:6px">${bias}</div>${biasEvidence(r0, state.info.get(rid), blockTrail(rid.slice(0, 8), rid.slice(8, 10), state.info.get(rid)?.["芝ダ"] || r0["芝ダ"] || ""))}<div class="note">馬場傾向の数字は、3着以内の馬の位置の平均 − 全馬の平均。` +
      `内外は馬番÷頭数(0 = 内、1 = 外)、前後は最初のコーナーの順位÷頭数(0 = 前、1 = 後ろ)で、マイナスなら内・前が有利。` +
      `目安の「いつも」は、検証期間(2019〜2023年)の同じ競馬場・同じ芝ダのレースの値(札の「東京芝のふだん」がその平均)。` +
      `そのコースのふだんより内・前が来ているか、外・後ろが来ているかを表す(2026-11-13 までに作った予想は、競馬場を問わない同じ芝ダの全レースと比べている)。</div>` : "") +
    today + (info || bias || today || clockRow ? "" : `<span class="muted">列がありません</span>`) + `</div>`;
  html += `<div class="grid2">${babaCard}${tenkaiCard}</div>`;   // 左に馬場、右に展開

  html += changeCard(base) + todayChangeCard(base);   // 得意モデルだけの表示のときも、枠順確定との比較は6モデルの平均どうしで
  // 出走馬
  html += `<div class="card" data-pop="出走馬"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">` +
    `<h3 style="margin:0">出走馬${updTag(["予想", "オッズ"], rid)}</h3>` + favBox + calibrationInfo(rows) +
    `<label class="muted" style="font-size:13px" title="相対値・絶対値・理由を全部の馬に出す。✓が無いとき(簡易表示)は、馬の行を1回押すとそれが出て、2回目で詳細が出る">` +
    `<input type="checkbox" id="simpleView" ${simpleView() ? "" : "checked"}> 詳細表示</label>` +
    `<button id="nkMarks" class="nkMarksBtn" title="このページの印を netkeiba のこのレースに転記する(確認のダイアログが出る)">netkeiba に印を転記</button><button class="help" id="nkHelp" title="netkeiba への印の転記の使い方(ブックマークの登録)">？</button>` +
    (hasPre(rows) ? `<label class="muted" style="font-size:13px" title="予想順位と勝率の横に枠順確定の時点からの変化を出す。レース一覧に、本命が変わったレースの印を出す">` +
      `<input type="checkbox" id="changeView" ${changeSaved() ? "checked" : ""}> 馬体重確定前からの変化</label>` : "") +
    (hasBlockCaution(rows) ? `<label class="muted" style="font-size:13px" title="馬名の横に進路注意の印(直線の入りで進路がふさがりやすい見込み)を出す">` +
      `<input type="checkbox" id="blockCautionView" ${blockCautionOn() ? "checked" : ""}> 進路注意</label>` : "") +
    (r0["オッズの時刻"] ? `<span class="chip gray" title="単複オッズの発表日時と、取った日時(過去のレースは確定オッズ)。オッズは発走まで変わる">${r0["オッズの時刻"] === "確定" ? "確定オッズ" : `オッズ ${esc(r0["オッズの時刻"])} 発表` + (r0["オッズの取得時刻"] ? `・${esc(r0["オッズの取得時刻"])} 取得` : "")}</span>` : "") +
    nkSentTag(rid) +   // 印を転記した日時は行の右端に(2026-12-13 ユーザーの指示)
    `</div>` +
    `<div class="legend" style="margin-bottom:6px">` +
    `<span>出走馬バー:</span><span><i style="background:var(--bar)"></i>2着内</span><span><i style="background:var(--bar2)"></i>3着内(2着内を含む)</span><span class="sep"></span>` + `<span>1〜5着の確率:</span><span class="grp">馬券内</span>${[1, 2, 3].map(k => `<span><i style="background:var(--f${k})"></i>${k}着</span>`).join("")}` +
    `<span class="sep"></span><span class="grp">馬券外</span>${[4, 5].map(k => `<span><i class="out" style="background-color:var(--f${k})"></i>${k}着</span>`).join("")}` +
    `<span>・行を押すとモデルごとの数字</span></div><div class="scroll"><table class="horse-table"><tr>` + horseHead(rid) + `</tr>`;
  const ninki = ninkiOf(rid, rows);
  const ptMin = predTravel ? Math.min(...[...predTravel.values()].filter(v => v != null)) : null;
  for (const r of sortHorses(rid, rows)) {
    const key = esc(rid + "_" + r.umaban);   // 属性に入れるので esc(Codex Rv)
    const odds = getOdds(rid, r.umaban, r);
    const spread = num(r["順位の幅"]);
    const split = spread != null && spread >= 4;
    const w = num(r["馬体重"]), z = num(r["増減"]);
    const why = catChips(r) + reasonChips(r);
    html += `<tr class="horse${why ? " has-why" : ""}" data-key="${key}"><td class="rank">${esc(r["平均_順位"])}${changeView() ? moveMark(rankMove(r)) : ""}</td><td class="mark-col">${markSelect(rid, r.umaban)}</td>` +
      `<td class="uma-col">${umaBadge(r.umaban, rid, rows)}</td><td class="name name-col">${horseNameSire(r)}${foreignHorseNote(r)}${blockCaution(r)}${num(r["オッズで取消"]) === 1 ? ' <span class="dim">取消</span>' : ""}${cdot(r, "予想")}</td><td class="n">${ratingCell(r, "馬レーティング")}${ratingConf(r, "馬レーティング")}</td><td>${bar(num(r["平均_勝率"]), maxWin)}${changeView() ? winMove(r) : ""}</td><td>${placeBar(top2(r), top3(r), maxTop3)}${preTops(r, ms)}</td>` +
      `<td class="n">${w == null ? "" : w + (z == null ? "" : `<span class="dim">(${z > 0 ? "+" : ""}${z})</span>`)}</td>` +
      `<td class="jk"${jockeyRatingTitle(r) ? ` title="${esc(jockeyRatingTitle(r))}" tabindex="0"` : ""}>${jkLink(rid, r)}${futanMark(rid, r)}</td>` +
      `<td class="n">${ratingCell(r, "騎手レーティング")}${ratingConf(r, "騎手レーティング")}</td>` +
      (isJumpRace(rid) ? "" : `<td class="n">${venueJockeyCell(r)}</td>`) +
      `<td class="n">${odds != null ? `${fix(odds)}<span class="dim ninki">${ninki.get(String(r.umaban))}人気</span>` : `<span class="dim">—</span>`}</td>` +
      `<td class="n">${fix(num(r["妥当オッズ_単勝"]))}${gapMark(getOdds(rid, r.umaban, r), num(r["妥当オッズ_単勝"]), "単勝")}${colMove(r, "妥当オッズ_単勝", 1, true)} / ` +
      `${fix(num(r["妥当オッズ_複勝"]))}${gapMark(num(r["複勝オッズ_下限"]), num(r["妥当オッズ_複勝"]), "複勝(下限)")}${colMove(r, "妥当オッズ_複勝", 1, true)}</td>` +
      `<td class="n ev" data-uma="${esc(r.umaban)}">${evCell(getOdds(rid, r.umaban, r), num(r["妥当オッズ_単勝"]))}${evMove(getOdds(rid, r.umaban, r), r, "妥当オッズ_単勝")}</td>` +
      `<td class="n">${placeOdds(r)}</td><td class="n">${evCell(num(r["複勝オッズ_下限"]), num(r["妥当オッズ_複勝"]))}${evMove(num(r["複勝オッズ_下限"]), r, "妥当オッズ_複勝")}</td><td>${finBar(r)}</td>` +
      (hasHorseResults(rid) ? `<td class="n">${horseResultRank(rid, r) ?? "-"}</td>` : "") +
      `<td class="n">${fix(num(r["予想着順"]))}${colMove(r, "予想着順", 1, true)}${cdot(r, "予想")}</td>` +
      `<td class="n">${bandStr(rankBand(rid, "平均", r.umaban, state.favActive || state.noTrain || state.noBias ? rows : null))}</td><td class="horse-style">${esc(styleOf(r))}${cdot(r, "脚質")}</td>` +
      `<td class="n">${passing(r)}${colMove(r, "前半の番手", 0, true)}${colMove(r, "4角の番手", 0, true)}${cdot(r, "通過予想")}</td><td class="n">${lastThree(r)}${colMove(r, "上がり3Fの予想", 1, true)}${cdot(r, "上がり予想")}</td>` +
      `<td class="hide-sm">${split ? `<span class="chip warn" title="モデルの順位の幅 ${spread}">割れ</span>` : ""}</td>` +
      (predTravel ? `<td class="n">${travelTd(predTravel.get(String(+r.umaban)), Number.isFinite(ptMin) ? ptMin : null)}</td>` : "") + `</tr>`;
    if (why && (!simpleView() || state.whyOpen?.has(key))) html += `<tr class="why" data-key="${key}" title="押すとモデルごとの数字を開く・たたむ" style="cursor:pointer"><td></td><td colspan="${horseCols(rid).length}">${why}</td></tr>`;
    if (state.open.has(key)) html += `<tr class="detail"><td colspan="${horseCols(rid).length + 1}">${detail(r, ms)}</td></tr>`;
  }
  html += `</table></div>${favNote}<div class="note">勝率・3着内は6モデルの平均。妥当オッズの横の印は実際のオッズとの差(▲▲ 1.5倍以上・▲ 1.2倍以上高い、▼ 0.8倍未満・▼▼ 0.5倍未満に低い。上にのせると比)。期待値 = オッズ ÷ 妥当オッズ(1 を超えると予想の上では得。緑は 1.0 以上、太字は 1.2 以上。複勝は下限のオッズで計算)。単勝オッズの横は人気(オッズの低い順)。「割れ」はモデルの順位の幅が4以上。馬名・予想着順・脚質・通過予想・上がり予想の横の印は確度(○ ◔ ◑ ◕ ● の5段階で、●ほど当たりやすい。色は緑 = 高・灰 = 中・橙 = 低。上にのせると0〜100の点と、検証期間の同じ条件での平均のずれ)。馬名の横は勝率・3着内・期待値を含む予想全体の確度。馬名の横の「進路注意」は、発走前の位置取り・枠・頭数・コースから見て直線の入りで進路がふさがりやすい馬(全体の約2割。過去の映像で学んだ指数80以上、上にのせると指数)で、勝率には入れていない。通過予想は前半(最初のコーナー)→ 4コーナーの番手、上がり予想は秒(かっこ内はレースで速い順、緑は3位まで)。根拠は説明用の LightGBM で、▲が評価を上げた項目、▼が下げた項目。数字は点数の差(レースの平均と比べた分)と、勝つ見込みのおおよその倍率(×)。総合・能力・適性・調子・人・展開は、根拠の項目を分類ごとに足したもの(総合は全部の合計)。1行目の「相対値」はこのレースの中の順位から星(点は1位が100・最下位が0)、2行目の「絶対値」は検証期間 2019〜2023年の全出走馬の中の位置(点は上位何%かで、80以上が★5)。横の高・中・低は確度(元になった出走数・調教などのデータの量。総合は能力・適性・調子のうち一番低いもの)で、低いものは薄く出す。</div></div>`;

  html += trainingCard(rid, rows);
  html += nobiasCard(rid, rows);
  html += renderViz(rid, rows, favBox);
  html += renderPlan(rid);
  html += renderSpikes(rid);
  html += renderCalc(rid);
  html += renderCombos(rid);
  html += modelCard;
  html += renderMyPred(rid, state.races.get(rid));   // 一番下に「My予想」
  document.getElementById("main").innerHTML = html;
  state.noTrain = false;
  state.noBias = false;
  state.favActive = false;   // 変化の印を止めるのは出走馬の表を作るあいだだけ(レース一覧の印は止めない)
  // 並び(2026-11-22 ユーザーの指示): レース概要 → (レース回顧)→ ビジュアライズ予想 → 出走馬 → ほか
  {
    const main = document.getElementById("main"), top = main.querySelector(".card");
    const viz = main.querySelector(".viz-card"), horse = main.querySelector("tr.horse")?.closest(".card");
    const review = main.querySelector(".card.review");   // レース回顧が出ていれば概要のすぐ下(2026-11-22 ユーザーの指示)
    const anchor = review ? (top.after(review), review) : top;
    if (anchor && viz) anchor.after(viz);
    if (viz && horse) viz.after(horse); else if (anchor && horse) anchor.after(horse);
    const training = main.querySelector(".training-card");   // 調教の仕上がりは出走馬のすぐ下
    if (horse && training) horse.after(training);
    const kept = state.domSorts?.training, table = training?.querySelector("table.domsort");
    if (kept && table) applyDomSort(table, kept.idx, kept.dir);   // 選んだ並びを描き直しのあとにも当てる
  }
  setupCardFolds(document.getElementById("main"), ".card", true);   // 個別レース: 概要・出走馬・ビジュアライズ予想のほかは最初たたむ
  setupJumpBar(document.getElementById("main"));   // O2: 欄へ飛ぶ帯
  setupFormation(rid, rows);
  setupHelpButtons(document.getElementById("main"));
  setupLapBase(document.getElementById("main"));
  setupHorseSort(document.getElementById("main"), rid);
  setupMyPred(rid, state.races.get(rid));
  document.querySelectorAll("select.mark").forEach(s => {
    s.onclick = e => e.stopPropagation();
    s.onchange = () => {
      setMark(rid, s.dataset.uma, s.value); s.dataset.m = s.value;
      if (localStorage.getItem(myPredKey(rid))) myPredSend(rid);   // My予想の控えにも印を入れる
      // 出走馬の表とビジュアライズ予想の印は共通(2026-11-22 ユーザーの指示)。同じ馬のもう片方の印も合わせる
      raceAll(`select.mark[data-uma="${s.dataset.uma}"]`).forEach(o => {
        if (o !== s) { o.value = s.value; o.dataset.m = s.value; }
        myPredPaint(o);
      });
      // フォーメーションの馬番の下の印も合わせる
      raceAll(`td.gmark[data-u="${s.dataset.uma}"]`).forEach(td => { td.dataset.m = s.value; td.textContent = s.value || "-"; });
    };
  });
  // 相対値・絶対値などの行を押すと、モデルごとの数字(詳細)を開く・たたむ(11/28 ユーザーの指示)
  document.querySelectorAll("tr.why[data-key]").forEach(tr => tr.onclick = e => {
    if (e.target.closest("input, select, a, button")) return;
    const k = tr.dataset.key;
    state.open.has(k) ? state.open.delete(k) : state.open.add(k);
    keepScroll(() => renderRace(rid));
  });
  document.querySelectorAll("tr.horse").forEach(tr => tr.onclick = e => {
    if (e.target.closest("input, select, td.jk, .horse-rating-link")) return;
    const k = tr.dataset.key;
    state.whyOpen = state.whyOpen || new Set();
    if (simpleView() && tr.classList.contains("has-why")) {
      // 簡易表示: 1回目で相対値・絶対値・理由、2回目で詳細、3回目でどちらもたたむ
      if (!state.whyOpen.has(k)) state.whyOpen.add(k);
      else if (!state.open.has(k)) state.open.add(k);
      else { state.whyOpen.delete(k); state.open.delete(k); }
    } else state.open.has(k) ? state.open.delete(k) : state.open.add(k);   // 通常: 1回で詳細を開く・たたむ
    renderRace(rid);
  });
  document.getElementById("blockCautionView")?.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:blockCaution", e.target.checked ? "1" : "0"); } catch (err) { state.blockCautionOn = e.target.checked; }
    keepScroll(() => renderRace(rid));
  });
  document.getElementById("changeView")?.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:change", e.target.checked ? "1" : "0"); } catch (err) { state.change = e.target.checked; }
    renderNav();
    renderRace(rid);
  });
  document.querySelectorAll(".noBias").forEach(box => box.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:noBias", e.target.checked ? "1" : "0"); if (e.target.checked) localStorage.setItem("keiba-viewer:noTrain", "0"); } catch (err) { state.noBiasSaved = e.target.checked; if (e.target.checked) state.noTrainSaved = false; }
    const y = window.scrollY;
    renderRace(rid);
    window.scrollTo(0, y);
  }));
  document.querySelectorAll(".noTrain").forEach(box => box.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:noTrain", e.target.checked ? "1" : "0"); if (e.target.checked) localStorage.setItem("keiba-viewer:noBias", "0"); } catch (err) { state.noTrainSaved = e.target.checked; if (e.target.checked) state.noBiasSaved = false; }
    const y = window.scrollY;   // 欄の中で切り替えるので、描き直しても今の位置のままにする
    renderRace(rid);
    window.scrollTo(0, y);
  }));
  document.querySelectorAll(".model-pick").forEach(box => box.addEventListener("change", e => {
    const allMs = models(state.races.get(rid)).filter(x => pickable(state.races.get(rid)[0], x)), m = e.target.dataset.m;
    const now = raceAll(".model-pick").filter(b => b.dataset.m && b.checked).map(b => b.dataset.m);
    state.modelPick ??= new Map();
    // 総合を選ぶ・個別を全部外す → 総合(全モデル)。個別を選ぶ → 総合の✓は外れ、✓の付いた個別のモデルだけ
    const next = !m || !now.length ? allMs : now;
    // 12/20 Rv 指摘5: 総合(全部外す・全部選ぶも)は選択を消し、得意モデルのみの✓も外す(総合を選んだ意思を残す)
    if (next.length >= allMs.length) {
      state.modelPick.delete(rid);
      try { localStorage.setItem("keiba-viewer:fav", "0"); } catch (err) { state.fav = false; }
      const y0 = window.scrollY; renderRace(rid); window.scrollTo(0, y0);
      return;
    }
    if (next.length < allMs.length && !canFavorite(state.races.get(rid), next)) { e.target.checked = !e.target.checked; return; }
    state.modelPick.set(rid, next);
    const y = window.scrollY;   // 表の中で選ぶので、描き直しても今の位置のままにする
    renderRace(rid);
    window.scrollTo(0, y);
  }));
  document.querySelectorAll(".favView").forEach(box => box.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:fav", e.target.checked ? "1" : "0"); } catch (err) { state.fav = e.target.checked; }
    state.modelPick?.delete(rid);   // 得意モデルの✓を押したら、表で選んだモデルは消す(12/20 Rv 指摘5)
    renderRace(rid);
  }));
  document.querySelectorAll("th.bsort").forEach(th => th.onclick = () => {
    state.basketSort = state.basketSort || {}; const cur = state.basketSort[rid], k = th.dataset.k;
    state.basketSort[rid] = cur?.k === k ? { k, dir: -(cur.dir || (k === "t" ? 1 : -1)) } : { k }; renderRace(rid);
  });
  document.querySelectorAll("th.psort").forEach(th => th.onclick = () => {
    state.calcSort = state.calcSort || {}; const cur = state.calcSort[rid], k = th.dataset.k;
    state.calcSort[rid] = cur?.k === k ? { k, dir: -(cur.dir || (k === "t" ? 1 : -1)) } : { k }; renderRace(rid);
  });
  document.getElementById("bAllocGo")?.addEventListener("click", () => {
    const budget = roundYen(raceOne("#bAllocBudget").value), mode = raceOne('input[name="bAllocMode"]:checked')?.value || "均等";
    if (!probabilityReady(state.races.get(rid) || [])) { alert("予想値を確認できないため自動配分できません。"); return; }
    state.bAlloc = state.bAlloc || {}; state.bAlloc[rid] = { budget, mode };
    const b = basketOf(rid), info = new Map((state.basketRows?.[rid] || []).map(r => [r.i, r]));
    const eligible = b.map((x, i) => ({x, i})).filter(({x}) => x.sel !== false && ticketEligible(state.races.get(rid), x));
    if (!eligible.length) return;
    if (!(budget >= 100 * eligible.length)) { alert(`予算(${budget.toLocaleString()}円)が 有効な買い目 ${eligible.length}点 × 100円 より少ないので、自動では配れません。`); return; }
    const ps = eligible.map(({i}) => info.get(i)?.p || 0), os = eligible.map(({i}) => info.get(i)?.o || 0);
    if (mode === "期待値追求型" && !os.some(o => o)) { alert("オッズのある買い目が無いので、期待値追求では配れません。"); return; }
    const amt = allocate(budget, ps, mode, os);
    eligible.forEach(({x}, i) => x.amount = amt[i] || 0);
    saveBasket(rid); renderRace(rid);
  });
  document.querySelectorAll(".nkBetsBtn").forEach(b => b.onclick = e => { e.stopPropagation(); sendBetsToNetkeiba(rid); });
  document.querySelectorAll(".nkBetsSelBtn").forEach(b => b.onclick = e => { e.stopPropagation(); sendBetsToNetkeiba(rid, true); });
  document.querySelectorAll(".nkBetHelp").forEach(h => h.onclick = e => {
    e.stopPropagation();
    document.getElementById("guideTitle").textContent = "netkeiba(IPAT)への買い目の転記";
    document.getElementById("guideBody").innerHTML = nkBetHelpHTML();
    const d = document.getElementById("guide"); if (!d.open) d.showModal();
  });
  document.querySelectorAll(".nkMarksBtn").forEach(b => b.onclick = e => { e.stopPropagation(); sendMarksToNetkeiba(rid); });   // 出走馬の欄とビジュアライズ予想の両方(11/22)
  document.querySelectorAll("#nkHelp, .nkHelpBtn").forEach(h => h.addEventListener("click", e => {
    e.stopPropagation();
    document.getElementById("guideTitle").textContent = "netkeiba への印の転記";
    document.getElementById("guideBody").innerHTML = nkHelpHTML();
    const d = document.getElementById("guide"); if (!d.open) d.showModal();
  }));
  document.getElementById("vizPre")?.addEventListener("change", e => { state.vizPre = e.target.checked; renderRace(rid); });
  document.querySelectorAll("button.vizAxis").forEach(b => b.onclick = () => { state.vizAxis = b.dataset.v; renderRace(rid); });
  document.querySelectorAll(".vizSort").forEach(b => b.onclick = () => {
    const cur = ["res", "uma", "ninki", "odds", "prank"].includes(state.vizSort) ? state.vizSort : "pred";
    state.vizDir = cur === b.dataset.k && state.vizDir !== -1 ? -1 : 1; state.vizSort = b.dataset.k; renderRace(rid);
  });
  document.getElementById("simpleView")?.addEventListener("change", e => {
    try { localStorage.setItem("keiba-viewer:detail", e.target.checked ? "1" : "0"); } catch (err) { state.detail = e.target.checked; }
    // 11/28 ユーザーの指示: 切り替えたときは、行ごとに開いた・たたんだ状態を捨てて全頭そろえる
    state.open.clear(); state.whyOpen?.clear();
    renderRace(rid);
  });
  document.querySelectorAll(".tabs.combo button").forEach(b => b.onclick = () => { state.comboTab = b.dataset.t; renderRace(rid); });
  document.querySelectorAll(".tabs.csort button").forEach(b => b.onclick = () => { state.comboSort = b.dataset.t; renderRace(rid); });
  document.querySelectorAll(".tabs.plan button[data-t]").forEach(b => b.onclick = () => { state.planTab = b.dataset.t; saveBudget(null); saveRaceBudget(rid, null); renderRace(rid); });
  document.getElementById("budgetReset")?.addEventListener("click", () => { saveRaceBudget(rid, null); renderRace(rid); });
  document.querySelectorAll(".tabs.pmode button").forEach(b => b.onclick = () => { state.planMode = b.dataset.t; renderRace(rid); });
  document.querySelectorAll(".tabs.psel button").forEach(b => b.onclick = () => {
    try { localStorage.setItem("keiba-viewer:planSel", b.dataset.t); } catch (e) { state.planSel = b.dataset.t; }
    renderRace(rid);
  });
  document.querySelectorAll(".tabs.pgroup button").forEach(b => b.onclick = () => { state.planGroup = b.dataset.t; renderRace(rid); });
  const bud = document.getElementById("budget");
  if (bud) {
    bud.onclick = e => e.stopPropagation();
    bud.onchange = () => {
      const v = num(bud.value.replace(/[,円\s]/g, ""));
      if (raceBudgetOf(rid)) saveRaceBudget(rid, v); else saveBudget(v);    // このレースだけの金額があれば、そちらを書き換える
      renderRace(rid);
    };
    bud.onkeydown = e => { if (e.key === "Enter") bud.blur(); };
  }
  document.querySelectorAll('input[name="alloc"]').forEach(x => x.onchange = () => { saveMode(x.value); renderRace(rid); });
  document.querySelector("details.plan-set")?.addEventListener("toggle", e => {   // O3: 設定を開いたかを覚える
    try { localStorage.setItem("keiba-viewer:planSetOpen", e.target.open ? "1" : "0"); } catch (err) { state.planSetOpen = e.target.open; }
  });
  const calc = state.calc[rid];
  // 描き直すとフォーメーションの表の横の位置が左に戻るので、前の位置に戻す(携帯で毎回左に戻っていた。2026-11-15 ユーザーの指示)
  const calcUpdate = (f) => {
    const x = document.querySelector("table.grid")?.parentElement?.scrollLeft || 0, y = window.scrollY;
    f(); renderRace(rid);
    const g = document.querySelector("table.grid")?.parentElement;
    if (g) g.scrollLeft = x;
    window.scrollTo(window.scrollX, y);
  };
  document.getElementById("calcKind")?.addEventListener("change", e => calcUpdate(() => calc.kind = e.target.value));
  document.querySelectorAll(".calcBox").forEach(x => x.onchange = () => calcUpdate(() => {
    const row = calc.rows[x.dataset.i - 1];
    if (x.checked) row.push(x.dataset.u); else row.splice(row.indexOf(x.dataset.u), 1);
  }));
  document.querySelectorAll(".calcAll").forEach(x => x.onchange = () => calcUpdate(() => {
    const all = (state.races.get(rid) || []).map(r => String(r.umaban));
    calc.rows[x.dataset.i - 1] = x.checked ? all : [];
  }));
  document.querySelectorAll(".calcMarked").forEach(x => x.onclick = () => {
    const marked = (state.races.get(rid) || []).map(r => String(r.umaban)).filter(u => { const m = markOf(rid, u); return m && m !== "消"; });
    if (!marked.length) { alert("印の付いた馬がいません(出走馬の表かビジュアライズ予想で印を付ける)"); return; }
    calcUpdate(() => { const row = calc.rows[x.dataset.i - 1]; for (const u of marked) if (!row.includes(u)) row.push(u); });
  });
  document.getElementById("calcClear")?.addEventListener("click", () => calcUpdate(() => { calc.rows = [[], [], []]; calc.amt = {}; }));
  document.querySelectorAll("input.calcAmt").forEach(x => {
    x.onclick = e => e.stopPropagation();
    x.onchange = () => calcUpdate(() => { calc.amt = calc.amt || {}; calc.amt[calc.kind + "|" + x.dataset.k] = roundYen(x.value); });
  });
  document.getElementById("calcAddPick")?.addEventListener("click", () => {
    const picked = raceAll(".prevPick:checked").map(x => x.dataset.k.split("-"));
    if (picked.length) {
      const horses = (state.races.get(rid) || []).map(r => String(r.umaban));
      const cols = calc.rows.slice(0, CALC_KINDS[calc.kind][0]).map(r => horses.filter(u => r.includes(u)));
      addToBasket(rid, calc.kind, picked, t => calcAmtOf(calc, t), formationLabel(calc.kind, cols) + "(選んだもの)");
    }
    renderRace(rid);
  });
  document.querySelector(".prevAll")?.addEventListener("change", e => raceAll(".prevPick").forEach(x => x.checked = e.target.checked));
  document.querySelector(".planAll")?.addEventListener("change", e => raceAll(".planPick").forEach(x => x.checked = e.target.checked));
  const sendPlan = (only) => {
    // 選んだものは券種・組み番で引く(並び順で引くと、描き直しを見送った別窓と食い違う。12/21 Codex Rv)
    const picked = new Set(raceAll(".planPick:checked").map(x => x.dataset.k));
    const list = (state.planTickets?.[rid] || []).filter(x => !only || picked.has(x.kind + ":" + x.t.join("-")));
    const b = basketOf(rid);
    for (const x of list) {
      const amount = x.amount || 100;
      const hit = b.find(y => y.kind === x.kind && y.t.join("-") === x.t.join("-"));
      if (hit) { hit.amount += amount; if (!(hit.forms || []).includes("推奨買い目")) hit.forms = [...(hit.forms || []), "推奨買い目"]; }
      else b.push({ kind: x.kind, t: [...x.t], amount, forms: ["推奨買い目"] });
    }
    saveBasket(rid);
    renderRace(rid);
  };
  document.getElementById("planSendAll")?.addEventListener("click", () => sendPlan(false));
  document.getElementById("planSendPick")?.addEventListener("click", () => sendPlan(true));
  document.getElementById("calcAdd")?.addEventListener("click", () => {
    const raceRows = state.races.get(rid) || [];
    const horses = raceRows.map(r => String(r.umaban)).sort((a, b) => a - b);
    const [n] = CALC_KINDS[calc.kind];
    const cols = calc.rows.slice(0, n).map(r => horses.filter(u => r.includes(u)));
    if (cols.every(x => x.length)) addToBasket(rid, calc.kind, expandTickets(calc.kind, cols), t => calcAmtOf(calc, t), formationLabel(calc.kind, cols), cols);
    renderRace(rid);
  });
  document.querySelectorAll("input.amt").forEach(x => {
    x.onclick = e => e.stopPropagation();
    x.onchange = () => { basketOf(rid)[x.dataset.i].amount = roundYen(x.value); saveBasket(rid); keepScroll(() => renderRace(rid)); };
  });
  document.querySelectorAll("button.del").forEach(x => x.onclick = () => { basketOf(rid).splice(+x.dataset.i, 1); saveBasket(rid); keepScroll(() => renderRace(rid)); });
  document.getElementById("basketBuy")?.addEventListener("click", () => {
    const selected = basketOf(rid).filter(x => x.sel !== false && ticketEligible(state.races.get(rid), x));
    sendToBought(rid, selected); renderRace(rid);
  });
  document.querySelectorAll("input.bsel").forEach(x => x.onchange = () => { const it = basketOf(rid)[x.dataset.i]; if (it) it.sel = x.checked; saveBasket(rid); keepScroll(() => renderRace(rid)); });
  document.querySelectorAll("input.bselGrp").forEach(x => x.onchange = () => { const b = basketOf(rid); x.dataset.is.split(",").forEach(i => { if (b[+i]) b[+i].sel = x.checked; }); saveBasket(rid); keepScroll(() => renderRace(rid)); });
  document.getElementById("basketDelSel")?.addEventListener("click", () => {
    const b = basketOf(rid), n = b.filter(x => x.sel !== false).length;
    if (!n) { alert("チェックした買い目がありません"); return; }
    if (!confirm(`チェックした ${n} 点を買い目候補から消します。よろしいですか?`)) return;
    state.basket[rid] = b.filter(x => x.sel === false); saveBasket(rid); keepScroll(() => renderRace(rid));
  });
  document.querySelector("input.bselAll")?.addEventListener("change", e => { basketOf(rid).forEach(x => x.sel = e.target.checked); saveBasket(rid); keepScroll(() => renderRace(rid)); });
  document.querySelectorAll("a.toDay").forEach(a => a.onclick = e => { e.preventDefault(); state.dayPage = a.dataset.day; state.open.clear(); render(); });
  document.getElementById("basketZero")?.addEventListener("click", () => { basketOf(rid).forEach(x => x.amount = 0); saveBasket(rid); renderRace(rid); });
  document.getElementById("basketClear")?.addEventListener("click", () => { state.basket[rid] = []; saveBasket(rid); renderRace(rid); });
  const cu = document.getElementById("calcUnit");
  if (cu) cu.onchange = () => calcUpdate(() => calc.unit = String(roundYen(cu.value)));
  document.getElementById("calcBoxMode")?.addEventListener("change", e => calcUpdate(() => { calc.box = e.target.checked; if (calc.box) calc.rows = [0, 1, 2].map(() => [...calc.rows[0]]); }));
  document.querySelectorAll(".calcRowClear").forEach(x => x.onclick = () => calcUpdate(() => { calc.rows[x.dataset.i - 1] = []; }));
  mountRacePopouts(rid, refreshing);
}
// ---------- 出走馬の表: 列の見出しで並べ替え・枠の色 ----------
// [見出し, 並べ替えの値, 最初に押したときの向き(1 = 小さい順、-1 = 大きい順), th の class, title]
const STYLE_ORDER = { "逃": 1, "先行": 2, "差": 3, "追込": 4, "自在": 5, "不明": 6 };
function horseResultRank(rid, r) {
  const result = (state.results.get(rid) || []).find(x => String(+x["馬番"]) === String(+r.umaban));
  const rank = num(result?.["着順"]);
  return rank != null && rank > 0 ? rank : null;
}
function hasHorseResults(rid) {
  return (state.results.get(rid) || []).some(r => { const rank = num(r["着順"]); return rank != null && rank > 0; });
}
function horseSortState(rid) {
  const visible = hasHorseResults(rid);
  if (state.horseSort && state.horseSort.resultsVisible !== undefined && state.horseSort.resultsVisible !== visible) state.horseSort = null;
  // 列の並びが違うレース(障害は騎手の列が1つ少ない・予想走行距離の列が無い日)へ移ったら、最初の並びに戻す
  if (state.horseSort && ((state.horseSort.jump !== undefined && state.horseSort.jump !== isJumpRace(rid)) || !horseCols(rid)[state.horseSort.i])) state.horseSort = null;
  return state.horseSort || { i: 0, dir: 1 };
}
// V6(11/23・11/28 ユーザーの指示「1(ふだんに置き換える)にして」): 馬場傾向を抜いた予想。出走馬の下に、✓のときだけ今の予想と並べて出す
function nobiasOn() { try { return localStorage.getItem("keiba-viewer:nobias") === "1"; } catch (e) { return !!state.nobiasOn; } }
function nobiasCard(rid, rows) {
  const nb = state.nobias?.get(rid);
  if (!nb) return "";
  // 12/17 ユーザーの指示: 開け閉めはチェックボックスでなく、ほかの欄と同じく見出しを押す形(setupCardFolds)。最初はたたむ。
  //   前にチェックを入れていた(keiba-viewer:nobias = 1)ブラウザでは最初から開いておく
  let h = `<div class="card" data-pop="馬場傾向を抜いた予想と比べる" data-shut="${nobiasOn() ? "0" : "1"}"><h3>馬場傾向を抜いた予想と比べる</h3>`;
  h += `<label class="muted" style="font-size:13px" title="✓のとき、出走馬の表などの勝率・順位・2着内・3着内・妥当オッズ・1〜5着を、馬場抜きの値で出す(調教の補正も入らない)。推奨買い目・組み合わせ・自信・混戦は今の予想のまま。得意モデル・モデルを選んだ表示のときは使えません。調教の仕上がり分を外す✓とはどちらか片方だけ選べます">` +
    `<input type="checkbox" class="noBias" ${state.noBias ? "checked" : ""} ${state.favActive || !canNoBias(rid, state.races.get(rid) || []) ? "disabled" : ""}> 馬場傾向の分を予想から外す</label>`;
  // 今の値は予想 CSV のまま(外して出しているときも)。12/20 Rv 指摘2: 馬場抜きは調教の補正の前の平均から作るので、
  // 調教補正前_勝率 があればそれ(とその並べ直しの順位)と比べ、差に調教の補正の分が混ざらないようにする
  const csvRows = state.races.get(rid) || rows, cAct = activeRows(csvRows);
  const cb = cAct.map(r => num(r[TRAIN_BEFORE])), useBef = cb.length > 0 && cb.every(v => v != null);
  const cbTot = useBef ? cb.reduce((a, b) => a + b, 0) : 0, cbRank = useBef ? rankOf(cb) : [];
  const curOf = new Map(cAct.map((r, i) => [String(+r.umaban), useBef ? { p: cbTot > 0 ? cb[i] / cbTot : null, k: cbRank[i] } : { p: num(r["平均_勝率"]), k: num(r["平均_順位"]) }]));
  const list = rows.map(r => { const x = nb.get(String(+r.umaban)); return { r, p: num(x?.["馬場抜き_勝率"]), k: num(x?.["馬場抜き_順位"]), t3: num(x?.["馬場抜き_3着内"]) }; })
    .filter(x => x.p != null).sort((a, b) => a.k - b.k);
  h += `<div class="scroll"><table><tr><th class="n">順位<br><small>馬場抜き</small></th><th class="n" title="${useBef ? "今の予想の、調教の補正をかける前の順位(馬場抜きも補正前から作るため)" : "今の予想の順位"}">今の<br>順位${useBef ? "<br><small>補正前</small>" : ""}</th><th>馬番</th><th>馬名</th><th class="n">勝率<br><small>馬場抜き</small></th><th class="n" title="${useBef ? "今の予想の、調教の補正をかける前の勝率" : "今の予想の勝率"}">今の<br>勝率${useBef ? "<br><small>補正前</small>" : ""}</th><th class="n" title="今 − 馬場抜き(ポイント)。馬場傾向の分だけの差">差</th><th class="n">3着内<br><small>馬場抜き</small></th></tr>`;
  for (const x of list) {
    const c0 = curOf.get(String(+x.r.umaban)) || {}, cur = c0.p ?? null, ck = c0.k ?? null, d = cur != null ? cur - x.p : null;
    h += `<tr><td class="n"><b>${x.k}</b></td><td class="n">${ck ?? "-"}${ck != null && ck !== x.k ? ` <span class="${ck < x.k ? "hi" : "dim"}">${ck < x.k ? "↑" : "↓"}${Math.abs(ck - x.k)}</span>` : ""}</td>` +
      `<td>${umaBadge(x.r.umaban, rid, rows)}</td><td>${esc(x.r.horse_name || "")}</td><td class="n">${pct(x.p)}</td><td class="n">${cur != null ? pct(cur) : "-"}</td>` +
      `<td class="n">${d == null ? "" : `<span class="${d >= 0.005 ? "hi" : d <= -0.005 ? "dim" : ""}">${d >= 0 ? "+" : "−"}${(Math.abs(d) * 100).toFixed(1)}</span>`}</td><td class="n">${x.t3 != null ? pct(x.t3) : "-"}</td></tr>`;
  }
  return h + `</table></div><div class="note">馬場傾向の特徴量(当日・前の開催日・この開催・過去の同じ週の内外と前後)を、そのコースのふだん(同じ競馬場・芝ダの前日までの3年の平均)に置き換えて、同じモデルで予想し直したもの。` +
    `「今回の馬場がいつもと同じだったら」の予想。差 = 今の勝率 − 馬場抜きの勝率(ポイント)で、+ は今の馬場傾向で上がっている馬。時計・雨などは置き換えていない。表示用で、推奨馬券には使わない。</div></div>`;
}
onRaceDocument("focusout", () => {
  if (!state.renderPending) return;
  setTimeout(() => {
    if (state.renderPending && !raceInputActive()) loadFiles([], true);
  }, 0);
});
onRaceDocument("change", e => {
  if (e.target?.id !== "nobiasView") return;
  state.nobiasOn = e.target.checked;
  try { localStorage.setItem("keiba-viewer:nobias", e.target.checked ? "1" : "0"); } catch (err) {}
  if (state.current && !state.dayPage) keepScroll(() => renderRace(state.current));
});
function horseCols(rid) {
  const jump = isJumpRace(rid), travel = state.predTravel?.get(rid);
  const o = r => getOdds(rid, r.umaban, r);
  const ratio = (a, b) => a != null && b ? a / b : null;
  const t3 = r => { const s = num(r["平均_3着内"]); if (s != null) return s; const v = MODELS_OF(r).map(m => num(r[`${m}_3着内`])).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b) / v.length : null; };
  return [
    ["予", r => num(r["平均_順位"]), 1, "rank", "予想の順位"],
    // 2026-11-22 ユーザーの指示: 印を馬番の左に
    ["印", r => { const m = markOf(rid, r.umaban); return m ? MARKS.indexOf(m) : null; }, 1, "mark-col", "自分で付ける印(◎ 〇 ▲ △ ★ ✓ 消)。印の順で並べる"],
    ["馬番", r => +r.umaban, 1, "uma-col", ""],
    ["馬名", r => r.horse_name || "", 1, "name-col", ""],
    ["馬<br>レーティング", r => horseRating(r), -1, "n", "前日までの走りと対戦相手から推定した独自の強さ。JRA公式値ではない"],
    ["勝率", r => num(r["平均_勝率"]), -1, "", ""],
    ["2・3着内", t3, -1, "", "3着内の確率で並べる"],
    ["馬体重", r => num(r["馬体重"]), -1, "n", ""],
    ["騎手", r => jockeyOf(rid, r), 1, "", "騎手(予想 CSV の時点。騎手変更は予想の作り直しで入る)"],
    ["騎手<br>レーティング" + (jump ? "<br><small>障害</small>" : ""), r => jockeyRating(r), -1, "n", jump ? "障害のレースだけで計算した点数(前日までの3年)。騎乗馬の障害での強さから見込まれる着順より上なら、50点より高い。40走未満は確度が低い" : "騎乗馬の強さから見込まれる着順と実際の差を50点基準に換算。騎手名に合わせると詳細を表示"],   // 2026-11-22 ユーザーの指示: 2・3着内の右に
    ...(jump ? [] : [[`騎手<br>(${esc(venueJockeyLabel(rid))})`, r => venueJockeyRating(r)?.score, -1, "n", "前日までの3年・同じ場と芝ダ（距離不問）。40走未満は薄く表示"]]),
    ["単勝<br>オッズ", o, 1, "n", ""],   // 11/28 ユーザーの指示: 妥当オッズと左右を入れ替え
    ["妥当オッズ<br>単/複", r => num(r["妥当オッズ_単勝"]), 1, "n", "単勝の妥当オッズで並べる"],
    ["単勝<br>期待値", r => ratio(o(r), num(r["妥当オッズ_単勝"])), -1, "n", "単勝の期待値 = 単勝オッズ ÷ 妥当オッズ(単勝)"],
    ["複勝<br>オッズ", r => num(r["複勝オッズ_下限"]), 1, "n", "下限で並べる"],
    ["複勝<br>期待値", r => ratio(num(r["複勝オッズ_下限"]), num(r["妥当オッズ_複勝"])), -1, "n", ""],
    ["1〜5着", r => upTo(r, 3), -1, "", "3着以内の確率で並べる"],
    ...(hasHorseResults(rid) ? [["結果<br>着順", r => horseResultRank(rid, r), 1, "n", "実際の着順。取消・中止など着順のない馬は末尾"]] : []),
    ["予想<br>着順", r => num(r["予想着順"]), 1, "n", ""],
    // 着順の見込み(2026-11-22 ユーザーの指示「予想着順列の右に列を追加して出したい」): 平均の勝率から作った着順の分布の真ん中の半分
    ["着順の<br>見込み", r => -(num(r["平均_勝率"]) ?? 0), 1, "n", "平均の勝率から作った着順の分布の、真ん中の半分(25%〜75%)。実際の着順が半々でこの範囲に入る見込み。勝率の高い順に並べる"],
    ["脚質", r => STYLE_ORDER[styleOf(r)] ?? 9, 1, "", "逃・先行・差・追込・自在・不明の順"],
    ["通過<br>予想", r => num(r["4角の番手"]), 1, "n", "前半(最初のコーナー)→ 4コーナーの予想の番手。4コーナーの番手で並べる"],
    ["上がり<br>予想", r => num(r["上がり3Fの予想"]), 1, "n", "上がり3F の予想(かっこ内はレースの中で速い順)"],
    // 一番右の列。並べ替えできるように12/26 にここへ移した(見出しの「意見」は horseHead がこの左に入れる)
    ...(travel ? [["予想<br>走行距離", r => travel.get(String(+r.umaban)), 1, "n", "予想の隊列(3Dレースシミュの「予想」)で走らせたときの走行距離。右の +○ は一番短い馬との差(m)。コース設定は画面の既定(一覧の最初)"]] : []),
  ];
}
// ---------- 自分で付ける印(◎ 〇 ▲ △ ★ ✓ 消)。表示だけで、予想・モデルには使わない ----------
// このブラウザの localStorage にレースごとに覚えておく: keiba-viewer:marks:<race_id(日付入り)> = {馬番: 印}。「-」は印なし
const MARKS = ["◎", "〇", "▲", "△", "★", "✓", "消"];
function marksOf(rid) {
  if (!state.marks) state.marks = {};
  if (!state.marks[rid]) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(`keiba-viewer:marks:${rid}`) || "null"); } catch (e) {}
    state.marks[rid] = saved && typeof saved === "object" ? saved : {};
  }
  return state.marks[rid];
}
// 12/20 ユーザーの指示: レース回顧の2つの表(各馬のペース・馬ごとの予想と結果)の馬番の左に、出走馬の表などで付けた印を出す
function rvMarkTd(rid, uma) {
  const m = uma != null && uma !== "" ? markOf(rid, String(+uma)) : "";   // 結果の馬番が 01 の形でも、出走馬の印(1)を引く
  return `<td class="n mark-col rvmark" data-rid="${esc(rid)}" data-u="${esc(String(+uma))}" data-m="${m}" data-sort="${m ? MARKS.indexOf(m) : 99}">${m || "-"}</td>`;
}
function refreshRvMarks(rid) {   // 印を変えたら、開いている回顧の表もその場で直す
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  raceAll(`td.rvmark[data-rid="${rid}"]`).forEach(td => {
    const m = markOf(rid, td.dataset.u);
    td.dataset.m = m; td.dataset.sort = m ? MARKS.indexOf(m) : 99; td.textContent = m || "-";
  });
}
function markOf(rid, uma) { const m = marksOf(rid)[String(uma)]; return MARKS.includes(m) ? m : ""; }
function setMark(rid, uma, m) {
  const ms = marksOf(rid);
  if (MARKS.includes(m)) ms[String(uma)] = m; else delete ms[String(uma)];
  saveMarks(rid, ms);
}
function saveMarks(rid, ms) {
  try {
    if (Object.keys(ms).length) localStorage.setItem(`keiba-viewer:marks:${rid}`, JSON.stringify(ms));
    else localStorage.removeItem(`keiba-viewer:marks:${rid}`);
    state.marks[rid] = ms;
    refreshRvMarks(rid);
    return true;
  } catch (e) { return false; }
}
function markSelect(rid, uma) {
  const m = markOf(rid, uma);
  return `<select class="mark" data-uma="${esc(uma)}" data-m="${m}" title="印を付ける(「-」で外す)" aria-label="${esc(uma)}番の印">` +
    ["", ...MARKS].map(x => `<option value="${x}" ${x === m ? "selected" : ""}>${x || "-"}</option>`).join("") + `</select>`;
}
// ---------- My予想(ユーザーの手入力。2026-12-13)。表示とコース模型の再生だけに使い、モデルの学習・評価には使わない ----------
// このブラウザの localStorage にレースごとに覚える: keiba-viewer:mypred:<race_id>。印は出走馬の表と同じもの(keiba-viewer:marks)。
// 公開版にはサーバーが無いので、控えは送らず、このブラウザにだけ残る(JSON の書き出し・読み込みで移せる)。
const MYPRED_POINTS = [["start", "スタート"], ["c1", "1角"], ["c2", "2角"], ["c3", "3角"], ["c4", "4角"], ["home", "ゴール前"]];
const MYPRED_STYLES = ["逃げ", "先行", "差し", "追込"], MYPRED_LANES = ["内", "中", "外"];
// 見出しに載せる解説。地点の場所と内外の幅は sim/race_sim.js・mypred_sim.js の値に合わせる
const MYPRED_POINT_HELP = {
  start: "発走して約300m(短い距離では距離の2割)の、序盤の隊列が決まる所",
  c1: "スタートと3角のあいだを3つに分けた1つ目",
  c2: "スタートと3角のあいだを3つに分けた2つ目",
  c3: "最後の直線の入口の約250m手前",
  c4: "最後の直線の入口",
  home: "ゴールの約200m手前(直線が短いときは直線の中ほど)",
};
const myPredPointHelp = key => [`場所: ${MYPRED_POINT_HELP[key]}(模型の上の目安)`,
  "左の数字: 前から何番目を走るか(番手)。1が先頭",
  "右の 内・中・外: 走る横の位置。内=内ラチ沿い",
  "芝の3角から直線: 中=馬群の真ん中あたり、外=馬群の外寄り(16頭なら内ラチから約7mと約11m。頭数が多いほど広い)",
  "それより前とダート: 中=内から馬1頭分ほど外(約1.3m)、外=2頭分ほど外(約2.6m)",
  "空欄はモデルの予想のまま"].join("\n");
const MYPRED_PUSH_HELP = ["左: どの地点から仕掛ける(前との差を詰めにいく)か",
  "右: 強さ 1〜5",
  "自動入力の「4角・3」はモデルの予想どおり。4角のまま強さだけ変えると、4・5は早めに前へ、1・2は控える",
  "地点を変えた場合や、最初から自分で書いた場合は、数字が大きいほど早く差を詰める(1でも少し早まる)",
  "仕掛けではゴールの順は指定できない(順は想定着順で書く)",
  "空欄は仕掛けの指定なし"].join("\n");
const myPredHead = (name, help) => `<th class="mp-help" tabindex="0" title="${esc(help)}">${name}</th>`;
function myPredKey(rid) { return `keiba-viewer:mypred:${rid}`; }
function myPredNormalize(value) {
  const obj = v => v && typeof v === "object" && !Array.isArray(v) ? v : {};
  const str = v => v == null ? "" : String(v);
  const src = obj(value), pace = obj(src.pace);
  const horses = Object.fromEntries(Object.entries(obj(src.horses)).map(([uma, raw]) => {
    const h = obj(raw), pos = obj(h.pos), push = obj(h.push);
    return [String(uma), { style: str(h.style), memo: str(h.memo), push: { at: str(push.at), level: str(push.level) },
      pos: Object.fromEntries(MYPRED_POINTS.map(([k]) => [k, { n: str(obj(pos[k]).n), lane: str(obj(pos[k]).lane) }])) }];
  }));
  const auto = src.auto && typeof src.auto === "object" && !Array.isArray(src.auto)
    ? Object.fromEntries(Object.entries(src.auto).map(([path, v]) => [path, str(v)])) : undefined;
  return { ...(src.modelFill === true ? { modelFill: true } : {}), ...(auto ? { auto } : {}), ...(src.adjusted ? {adjusted: obj(src.adjusted)} : {}),
    pace: { first: str(pace.first), second: str(pace.second) }, memo: str(src.memo),
    top3: [0, 1, 2].map(i => str((Array.isArray(src.top3) ? src.top3 : [])[i])), horses };
}
function loadMyPred(rid) {
  try { return myPredNormalize(JSON.parse(localStorage.getItem(myPredKey(rid)) || "null")); }
  catch (e) { return myPredNormalize(null); }
}
function saveMyPred(rid, value) {
  const pred = { race_id: String(rid), ...myPredNormalize(value) };
  try { localStorage.setItem(myPredKey(rid), JSON.stringify(pred)); } catch (e) { return false; }
  return true;
}
function myPredSend() {}   // 公開版は控えの送り先が無い
async function myPredRestore() { return false; }
function myPredExport(rid) { return JSON.stringify({ race_id: String(rid), ...loadMyPred(rid), marks: { ...marksOf(rid) } }, null, 2); }
function importMyPred(rid, text, keepMarks) {
  const value = JSON.parse(text);
  const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v), bad = () => { throw new Error("JSON の形式が正しくありません"); };
  if (!isObj(value)) bad();
  if (String(value.race_id) !== String(rid)) throw new Error("別のレースの予想です");
  // 形が違うものは読まない(空の予想で今の内容を消さないため)
  if (!isObj(value.horses) || !isObj(value.pace) || !Array.isArray(value.top3) || typeof value.memo !== "string") bad();
  if (!Object.values(value.horses).every(h => isObj(h) && (h.pos === undefined || isObj(h.pos)))) bad();
  if (value.marks !== undefined && !isObj(value.marks)) bad();
  if (value.auto !== undefined && !isObj(value.auto)) bad();
  if (!saveMyPred(rid, value)) throw new Error("このブラウザに保存できません");
  if (value.marks && !(keepMarks && Object.keys(marksOf(rid)).length)) {
    Object.keys(marksOf(rid)).forEach(u => setMark(rid, u, ""));
    Object.entries(value.marks).forEach(([u, m]) => setMark(rid, u, m));
  }
}
function myPredVenue(rid) {
  return {"01": "sapporo", "02": "hakodate", "03": "fukushima", "04": "niigata", "05": "tokyo", "06": "nakayama", "07": "chukyo", "08": "kyoto", "09": "hanshin", "10": "kokura"}[String(rid).slice(8, 10)];
}

// 模型を使うのはボタンを押したときだけ。CSV の並びも模型と合わせる。
async function myPredModel(rid, rows) {
  const info = state.info.get(rid) || {}, venue = myPredVenue(rid);
  const times = Array.from(state.times?.get(rid) || [], ([umaban, t]) =>
    ({ umaban, "予想秒差": t.s, "秒差_下": t.lo, "秒差_上": t.hi }));
  const notes = [];
  try {
    if (!window.RaceSim) await import(new URL("sim/race_sim.js", document.baseURI).href);
    if (!window.MyPredSim) await import(new URL("sim/mypred_sim.js", document.baseURI).href);
  } catch {
    return { notes: ["模型を読み込めずペース・番手・内外を省略"] };
  }
  const sim = window.RaceSim, mine = window.MyPredSim;
  const input = sim.fromCsv(info, rows, times), pace = mine.modelPace(input);
  if (!pace?.first || !pace?.second) notes.push("勝ちタイム・ラップ不足または範囲外のペースを省略");
  const { horses, distance } = input;
  if (!horses.length || !Number.isFinite(distance) || distance < 800 || distance > 5000 ||
      !horses.some(h => h.frontRank > 0) || horses.some(h => !Number.isFinite(h.expectedRank))) {
    notes.push("予想・距離不足で番手・内外を省略");
  } else if (horses.some(h => !Number.isFinite(h.gap))) {
    notes.push("タイム不足で番手・内外を省略");
  } else {
    // 走行画面と共通のコース表を使う。
    input.homeStraight = sim.homeStraight(undefined, venue, input.surface, distance);
    if (!venue) notes.push("模型のない競馬場のため直線長は概算");
    try {
      const positions = mine.modelPositions(sim.buildPlan(input));
      return { pace, positions, notes };
    } catch { notes.push("模型を計算できず番手・内外を省略"); }
  }
  return { pace, notes };
}

function myPredAutofill(pred, rows, model, overwrite, currentMarks) {
  let count = 0, marks;
  const notes = [...model.notes];
  const auto = pred.auto || {};
  function fill(obj, key, value, prefix) {
    if ((!overwrite && obj[key]) || value == null || value === "") return;
    if (pred.adjusted) delete pred.adjusted[`${prefix}.${key}`];
    auto[`${prefix}.${key}`] = obj[key] = String(value);
    count++;
  }
  for (const key of ["first", "second"]) fill(pred.pace, key, model.pace?.[key], "pace");
  const entries = rows.filter(r => Number.isInteger(+r.umaban) && +r.umaban >= 1 && +r.umaban <= 18);
  const runners = entries.filter(r => !("平均_勝率" in r) || num(r["平均_勝率"]) != null);
  const ranked = key => runners.filter(r => Number.isFinite(num(r[key])) && +r[key] > 0)
    .sort((a, b) => a[key] - b[key] || a.umaban - b.umaban).map(r => String(+r.umaban));
  const finish = ranked("予想着順"), ranks = ranked("平均_順位");
  if (finish.length < 3) notes.push("予想着順のない分は想定着順を省略");
  // 手入力の着順は固定し、残った馬を順に詰める。上書き時も欠損した分は残す。
  const used = new Set(overwrite ? pred.top3.slice(finish.length) : pred.top3);
  const candidates = finish.filter(u => !used.has(u));
  pred.top3.forEach((u, i) => {
    if (overwrite || !u) fill(pred.top3, i, candidates.shift(), "top3");
  });
  if (overwrite || !Object.keys(currentMarks).length) {
    if (!ranks.length || ranks.length < runners.length) notes.push("モデル順位不足で印を省略");
    else {
      marks = Object.fromEntries(ranks.slice(0, 5).map((u, i) => [u, ["◎", "〇", "▲", "△", "△"][i]]));
      for (const path of Object.keys(auto)) if (path.startsWith("marks.")) delete auto[path];
      for (const [u, m] of Object.entries(marks)) auto[`marks.${u}`] = m;
    }
  }
  const unknown = [];
  for (const r of entries) {
    const u = String(+r.umaban), before = count, p = `horses.${u}`;
    const h = pred.horses[u] || myPredNormalize({ horses: { x: {} } }).horses.x;
    fill(h.push, "at", "c4", `${p}.push`);
    fill(h.push, "level", "3", `${p}.push`);
    if (runners.includes(r)) {
      const style = styleOf(r);
      const name = { "逃": "逃げ", "先": "先行", "差": "差し", "追": "追込" }[style] || style;
      if (MYPRED_STYLES.includes(name)) fill(h, "style", name, p);
      else if (overwrite || !h.style) unknown.push(u);
    }
    for (const [at, pos] of Object.entries(model.positions?.[u] || {})) {
      fill(h.pos[at], "n", pos.n, `${p}.pos.${at}`);
      fill(h.pos[at], "lane", pos.lane, `${p}.pos.${at}`);
    }
    if (count > before) pred.horses[u] = h;
  }
  if (unknown.length) notes.push(unknown.join("・") + "番の脚質を省略");
  if (count || marks) pred.auto = auto;
  if (overwrite) delete pred.modelFill;
  return { count, marks, notes };
}
function renderMyPred(rid, rows) {
  const pred = loadMyPred(rid), list = [...rows].sort((a, b) => num(a.umaban) - num(b.umaban));
  const sel = (path, values, value, label) => `<select data-mp="${path}" aria-label="${esc(label)}"><option value="">-</option>` +
    values.map(v => { const [k, t] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(k)}" ${String(value) === String(k) ? "selected" : ""}>${esc(t)}</option>`; }).join("") + `</select>`;
  const input = (path, value, attrs, label) => `<input data-mp="${path}" value="${esc(value)}" ${attrs} aria-label="${esc(label)}">`;
  const candidate = myPredVenue(rid);
  const venue = window.RaceSim?.supportsRace(candidate, state.info.get(rid)) ? candidate : null;
  const horseOptions = list.map(r => [String(num(r.umaban)), `${num(r.umaban)} ${r.horse_name || ""}`]);
  const detailed = state.myPredDetailed === true;
  const points = detailed ? MYPRED_POINTS : [["c1", "最初のコーナー"], ["c4", "ラストコーナー"]];
  const body = list.map(r => {
    const u = String(num(r.umaban)), h = pred.horses[u] || myPredNormalize({ horses: { [u]: {} } }).horses[u], p = `horses.${u}`;
    return `<tr><td class="n">${u}</td><td>${esc(r.horse_name)}</td>${detailed ? `<td>${markSelect(rid, u)}</td><td>${sel(`${p}.style`, MYPRED_STYLES, h.style, `${u}番の脚質`)}</td>` : ""}` +
      points.map(([k, name]) => `<td class="mp-pos">${input(`${p}.pos.${k}.n`, h.pos[k].n, 'type="number" min="1" max="18" step="1"', `${u}番の${name}の番手`)}${sel(`${p}.pos.${k}.lane`, MYPRED_LANES, h.pos[k].lane, `${u}番の${name}の内外`)}</td>`).join("") +
      (detailed ? `<td class="mp-pos">${sel(`${p}.push.at`, MYPRED_POINTS, h.push.at, `${u}番の仕掛ける地点`)}${sel(`${p}.push.level`, ["1", "2", "3", "4", "5"], h.push.level, `${u}番の仕掛けの強さ`)}</td>` +
      `<td>${input(`${p}.memo`, h.memo, 'type="text" class="mp-memo"', `${u}番のメモ`)}</td>` : "") + "</tr>";
  }).join("");
  const pace = 'type="number" min="7" max="17" step="0.1"';
  return `<details class="mypred" ${state.myPredOpen ? "open" : ""}><summary>My予想(このブラウザに保存)</summary>` +
    `<div class="mp-row"><label>入力モード <select class="mp-mode"><option value="simple">簡易入力モード</option><option value="detail" ${detailed ? "selected" : ""}>詳細入力モード</option></select></label><button type="button" class="mp-autofill">モデルの予想で空欄を埋める</button>` +
    `<button type="button" class="mp-replace">モデルの予想で入れ直す</button>` +
    `<span class="muted">出走馬の表と共通の印は、1つでもあれば空欄補充では変更しません。入れ直すと仕掛け・強さも標準に戻り、メモだけが残ります。</span></div>` +
    `<div class="mp-row mp-legend"><span data-mp-state="auto">自動入力</span><span data-mp-state="edited">自動入力後に変更</span><span data-mp-state="adjusted">順位の自動調整</span>色なしは手入力・未入力</div>` +
    `<div class="muted mp-status" role="status"></div>` +
    (detailed ? `<div class="mp-row"><label>ペース想定 前半 ${input("pace.first", pred.pace.first, pace, "前半の1ハロン秒")} 秒/ハロン</label>` +
    `<label>後半 ${input("pace.second", pred.pace.second, pace, "後半の1ハロン秒")} 秒/ハロン</label></div>` : "") +
    `<div class="mp-row">想定着順 ${[0, 1, 2].map(i => `<label>${i + 1}着 ${sel(`top3.${i}`, horseOptions, pred.top3[i], `${i + 1}着の想定`)}</label>`).join("")}</div>` +
    (detailed ? `<div class="mp-row"><textarea data-mp="memo" placeholder="レース全体のメモ" aria-label="レース全体のメモ">${esc(pred.memo)}</textarea></div>` : "") +
    `<div class="scroll"><table><tr><th>馬番</th><th>馬名</th>${detailed ? "<th>印</th><th>脚質</th>" : ""}${points.map(([k, n]) => myPredHead(n, myPredPointHelp(k))).join("")}${detailed ? myPredHead("仕掛け・強さ", MYPRED_PUSH_HELP) + "<th>メモ</th>" : ""}</tr>${body}</table></div>` +
    `<div class="mp-row"><button type="button" class="mp-export">JSONを書き出し</button><button type="button" class="mp-import">JSONを読み込み</button>` +
    `<button type="button" class="mp-clear">このレースのMy予想を一括削除</button><input type="file" class="mp-file" accept="application/json,.json" hidden>` +
    (venue ? `<a class="nk-link" href="./course.html?race=${encodeURIComponent(rid)}&day=${encodeURIComponent(String(rid).slice(0, 8))}&venue=${venue}&mine=1" target="_blank" rel="opener" onclick="return openRaceSimulation(event,this)">My予想シミュを走らせる ↗</a><span class="mp-launch-status" role="status"></span>` : "") +
    `</div>` +
    `<div class="muted">番手は1が先頭。空欄と自動入力のままの欄は最新のモデルに従います。ペースは片方を変えると前後半の表示値を使います。</div>` +
    `<div class="muted">点線の付いた見出しにマウスを載せると、入力する内容の説明が出ます。番手と内外は概算です。この欄はモデルの学習・評価に使いません。</div></details>`;
}
function myPredSet(rid, path, value, rows = []) {
  const pred = loadMyPred(rid), keys = path.split(".");
  if (keys[0] === "horses" && !pred.horses[keys[1]]) pred.horses[keys[1]] = myPredNormalize({ horses: { x: {} } }).horses.x;
  if (pred.adjusted) delete pred.adjusted[path];
  if (keys[2] === "pos" && keys[4] === "n" && /^[1-9]\d*$/.test(value)) {
    const runners = rows.filter(r => !("平均_勝率" in r) || num(r["平均_勝率"]) != null).map(r => String(+r.umaban));
    const others = runners.filter(u => u !== keys[1]);
    const rank = u => Number(pred.horses[u]?.pos[keys[3]].n);
    if (runners.includes(keys[1]) && +value <= runners.length && others.every(u => rank(u) > 0)) {
      others.sort((a, b) => rank(a) - rank(b) || +a - +b);
      others.forEach((u, i) => {
        const next = i + 1 < +value ? i + 1 : i + 2;
        if (rank(u) === next) return;
        const peer = `horses.${u}.pos.${keys[3]}.n`;
        pred.horses[u].pos[keys[3]].n = String(next);
        (pred.adjusted ??= {})[peer] = true;
        if (pred.auto) delete pred.auto[peer];
      });
    }
  }
  let node = pred;
  for (const k of keys.slice(0, -1)) node = node[k];
  node[keys[keys.length - 1]] = value;
  return saveMyPred(rid, pred);
}
function myPredPaint(f) {
  if (f.dataset.mpAuto === undefined) return;
  const same = f.value === f.dataset.mpAuto;
  f.dataset.mpState = same ? "auto" : "edited";
  f.title = same ? "自動入力" : "自動入力後に変更";
}
function setupMyPred(rid, rows) {
  const box = document.querySelector("details.mypred");
  if (!box) return;
  const status = box.querySelector(".mp-status"), file = box.querySelector(".mp-file");
  const autofill = box.querySelector(".mp-autofill"), replace = box.querySelector(".mp-replace");
  const clear = box.querySelector(".mp-clear");
  const busy = value => { clear.disabled = autofill.disabled = replace.disabled = value; };
  function paintFields(auto = {}) {
    const paint = (f, path) => {
      if (auto[path] !== undefined) {
        f.dataset.mpAuto = auto[path];
        myPredPaint(f);
      } else if (f.dataset.mpAuto !== undefined) {
        delete f.dataset.mpAuto;
        delete f.dataset.mpState;
        f.title = f.dataset.uma ? "印を付ける(「-」で外す)" : "";
      }
    };
    box.querySelectorAll("[data-mp]").forEach(f => paint(f, f.dataset.mp));
    box.querySelectorAll("select.mark").forEach(f => paint(f, `marks.${f.dataset.uma}`));
  }
  function paintAdjusted(pred) {
    box.querySelectorAll("[data-mp]").forEach(f => {
      if (pred.adjusted?.[f.dataset.mp]) {
        f.value = f.dataset.mp.split(".").reduce((obj, k) => obj[k], pred);
        f.dataset.mpState = "adjusted";
        f.title = "順位の自動調整";
      } else if (f.dataset.mpState === "adjusted") {
        delete f.dataset.mpState;
        f.title = "";
        myPredPaint(f);
      }
    });
  }
  box.querySelector(".mp-mode").onchange = e => {
    state.myPredDetailed = e.target.value === "detail";
    state.myPredOpen = true;
    renderRace(rid);
  };
  const initial = loadMyPred(rid);
  paintFields(initial.auto);
  paintAdjusted(initial);
  busy(true);   // 控えの復元中に空の入力欄を保存しない
  async function applyModel(overwrite) {
    if (overwrite && !window.confirm("モデルの予想でペース・脚質・想定着順・印・番手・内外を入れ直し、仕掛けを4角・強さ3に戻しますか？ メモだけが残ります。")) return;
    busy(true);
    status.textContent = "模型を計算中…";
    try {
      const model = await myPredModel(rid, rows);
      if (raceOne("details.mypred") !== box) return;
      const pred = loadMyPred(rid);
      const { count, marks, notes } = myPredAutofill(pred, rows, model, overwrite, marksOf(rid));
      let message = overwrite ? "変更はありません" : "自動入力できる空欄はありません";
      if (count || marks) {
        if (!saveMyPred(rid, pred)) { status.textContent = "保存できませんでした"; return; }
        if (marks && saveMarks(rid, marks)) {
          raceAll("select.mark").forEach(s => {
            s.value = s.dataset.m = markOf(rid, s.dataset.uma);
          });
          raceAll("td.gmark").forEach(td => {
            td.dataset.m = markOf(rid, td.dataset.u);
            td.textContent = td.dataset.m || "-";
          });
        } else if (marks) notes.push("印を保存できませんでした");
        box.querySelectorAll("[data-mp]").forEach(f => {
          if (f.dataset.mp.endsWith("memo")) return;
          const value = f.dataset.mp.split(".").reduce((obj, k) => obj?.[k], pred);
          if ((overwrite || !f.value) && value) f.value = value;
        });
        paintFields(pred.auto);
        paintAdjusted(pred);
        myPredSend(rid);
        message = "自動入力して保存しました";
      }
      status.textContent = [message, ...notes].join("。");
    } finally { busy(false); }
  }
  autofill.onclick = () => applyModel(false);
  replace.onclick = () => applyModel(true);
  clear.onclick = () => {
    if (!window.confirm(`このレース（${rid}）のMy予想を一括削除しますか？ 詳細入力・メモ・出走馬表と共通の印もすべて消えます。`)) return;
    const previous = loadMyPred(rid);
    if (!saveMyPred(rid, {})) { status.textContent = "削除できませんでした"; return; }
    if (!saveMarks(rid, {})) {
      saveMyPred(rid, previous);
      status.textContent = "印を削除できませんでした";
      return;
    }
    myPredSend(rid);
    state.myPredOpen = true;
    renderRace(rid);
  };
  // 別窓に出したときに開いた分は、元のページの開閉として覚えない(12/21 Codex Rv)
  box.addEventListener("toggle", () => { if (box.ownerDocument === document) state.myPredOpen = box.open; });
  box.querySelectorAll("[data-mp]").forEach(f => f.addEventListener(f.tagName === "SELECT" || f.dataset.mp.endsWith(".n") ? "change" : "input", () => {
    myPredPaint(f);
    const ok = myPredSet(rid, f.dataset.mp, f.value.trim(), rows);
    if (ok && f.dataset.mp.endsWith(".n")) {
      const saved = loadMyPred(rid);
      paintFields(saved.auto);
      paintAdjusted(saved);
    }
    status.textContent = ok ? "保存しました" : "保存できませんでした";
    if (ok) { const hint=box.querySelector(".mp-launch-status"); if(hint)hint.textContent=""; myPredSend(rid); }
  }));
  box.querySelectorAll("select.mark").forEach(s => s.addEventListener("change", () => setTimeout(() => myPredSend(rid))));   // 印の保存のあとに送る
  box.querySelector(".mp-export").onclick = () => {
    const url = URL.createObjectURL(new Blob([myPredExport(rid)], { type: "application/json" })), link = document.createElement("a");
    link.href = url; link.download = `My予想_${rid}.json`; link.click();
    URL.revokeObjectURL(url);
  };
  box.querySelector(".mp-import").onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    try { importMyPred(rid, await chosen.text()); myPredSend(rid); renderRace(rid); }
    catch (e) { alert(`JSON を読み込めません: ${e.message}`); }
    finally { file.value = ""; }
  };
  myPredRestore(rid).then(found => {
    if (found && raceOne("details.mypred") === box) renderRace(rid);
    else busy(false);
  });
}
const MODELS_OF = r => Object.keys(r).filter(c => c.endsWith("_3着内") && !c.startsWith("平均") && !c.startsWith(PRE)).map(c => c.slice(0, -4));
function calibrationInfo(rows) {
  const fields = ["平均の温度", "着順の補正_2着", "着順の補正_3着"];
  if (!rows.some(r => fields.some(f => f in r))) return "";
  const values = raceFactors(rows);
  if (!values) return `<span class="chip warn">補正係数が不一致のため計算不可</span>`;
  return `<span class="chip gray" title="予想に使った補正係数">補正: 平均 ${values.temp.toFixed(3)}・2着 ${values.l2.toFixed(3)}・3着 ${values.l3.toFixed(3)}</span>`;
}
function horseRating(r) {
  return num("馬レーティング_U71" in r ? r["馬レーティング_U71"] : r["馬レーティング"]);
}
// 人のレーティング(人のレーティング.csv。2026-11-28 ユーザーの指示「騎手は表示の期間を3年に」「騎手名を押すと通算・1年・3年・芝・ダ・競馬場・距離別」)
// コードの照合: 先頭の 0・数値で読まれた ".0" を落としてそろえる。すべて 0(騎手未定など)は「コード無し」(12/16 Codex の指摘)
const normCode = v => v == null ? "" : String(v).trim().replace(/\.0+$/, "").replace(/^0+/, "");
const sameCode = (a, b) => { const x = normCode(a); return x !== "" && x === normCode(b); };
function personLookup(rid, kind, name, code) {
  const rows = state.people?.get(String(rid).slice(0, 8)) || [];
  if (normCode(code)) return {row: rows.find(x => x["区分"] === kind && sameCode(x["コード"], code))};
  const matches = name ? rows.filter(x => x["区分"] === kind && x["名前"] === name) : [];
  return {row: matches.length === 1 ? matches[0] : null, ambiguous: matches.length > 1};
}
// 騎手コード: 予想 CSV の騎手コード(騎手名と同じ行)だけを使う。馬の CSV のコードは前日に作ったもので、乗り替わりや
// 同名の別の騎手のことがあるので使わない。コードの無い古い CSV は騎手名で引く(同名がいれば特定しない。12/15・12/16 Codex の指摘)
function jockeyCode(r) {
  return normCode(r.jockey_cd) ? r.jockey_cd : null;
}
function jockeyLookup(r) {
  // 騎手名は予想 CSV の行だけ(結果の CSV の騎手は表示の名前にだけ使い、点数の照合には使わない。強調の今日の騎手と同じ)
  return personLookup(r.race_id, "騎手", r.jockey_name || "", jockeyCode(r));
}
const personScore = v => v == null || !Number.isFinite(v) ? null : Math.max(0, 50 + v * 100);
const ambiguousPerson = kind => `同名の${kind}が複数いるため特定できません。`;
// 障害のレースの騎手レーティングは、障害のレースだけで計算した値(人のレーティング.csv の「障害」。12/26 ユーザーの指示)。
// 列の無い日の CSV では出さない(平地だけの値を障害の値と取り違えないように)
function isJumpRace(rid) {
  return (state.info?.get(rid)?.["芝ダ"] || state.races?.get(rid)?.[0]?.["芝ダ"]) === "障害";
}
function jumpRatingMissing(p) {
  return p && !("障害" in p) ? "この日のデータには、障害だけの騎手レーティングがありません" : "前日までの3年に、数えられる障害の騎乗がありません";
}
function jockeyRating(r, {row: p, ambiguous} = jockeyLookup(r)) {
  if (ambiguous) return null;
  if (isJumpRace(r.race_id)) return num(p?.["障害_走数"]) > 0 ? num(p["障害"]) : null;
  if (p) { const n = num(p["3年_走数"]); return n > 0 ? num(p["3年"]) : null; }   // 3年(人のレーティング.csv)が無い日は前の1年の列
  const n = num(r["騎手レーティング対象数"]);
  return n != null && n > 0 ? num(r["騎手レーティング"]) : null;
}
function venueJockeyLabel(rid) {
  const surface = state.info?.get(rid)?.["芝ダ"] || state.races?.get(rid)?.[0]?.["芝ダ"];
  return surface ? JYO_NAME(rid.slice(8, 10)) + surface : "場×芝ダ";
}
function venueJockeyRating(r) {
  const rid = r.race_id, venue = rid.slice(8, 10);
  const surface = state.info?.get(rid)?.["芝ダ"] || r["芝ダ"];
  const code = jockeyCode(r) || jockeyLookup(r).row?.["コード"];
  if (!code || !surface) return null;
  const row = state.peopleConditions?.get(rid.slice(0, 8))?.find(v =>
    v["区分"] === "騎手" && sameCode(v["コード"], code) && v["芝ダ"] === surface &&
    String(v["場"] || "").padStart(2, "0") === venue && !v["距離"]);
  const n = num(row?.["走数"]), score = personScore(num(row?.["値"]));
  return n > 0 && score != null ? {score, n, condition: JYO_NAME(venue) + surface} : null;
}
function venueJockeyCell(r) {
  const rating = venueJockeyRating(r);
  if (!rating) return '<span class="dim">-</span>';
  const {score, n, condition} = rating, level = confidenceLevel(n, "騎手");
  const label = condition + "（距離不問・前日までの3年）";
  return `<span class="${level === "低" ? "dim" : ""}" title="${esc(label)} ${n}走・確度 ${level}">${score.toFixed(1)}</span>` +
    confByRuns(n, "騎手", {}, label);
}
function jockeyRatingTitle(r) {
  const lookup = jockeyLookup(r), p = lookup.row;
  if (lookup.ambiguous) return ambiguousPerson("騎手");
  const v = jockeyRating(r, lookup);
  if (v == null || !Number.isFinite(v)) return "";
  if (isJumpRace(r.race_id)) return `騎手レーティング(障害だけ・前日までの3年): ${personScore(v).toFixed(1)}点(基準50点、${num(p["障害_走数"])}走・確度 ${confidenceLevel(num(p["障害_走数"]), "騎手")})。騎手名を押すと通算も出る`;
  return p ? `騎手レーティング(前日までの3年): ${personScore(v).toFixed(1)}点(基準50点、${num(p["3年_走数"])}走・確度 ${confidenceLevel(num(p["3年_走数"]), "騎手")})。騎手名を押すと条件別` :
    `騎手レーティング(前日までの1年): ${personScore(v).toFixed(1)}点(基準50点、対象 ${num(r["騎手レーティング対象数"])}走)`;
}
const JYO_NAME = c => (typeof JYO !== "undefined" && JYO[String(c).padStart(2, "0")]) || c;
function horseConfidenceContext(x, r) {
  const origin = [num(x["外国馬"]) === 1 || r["所属コード"] === "4" ? "外国馬" : "",
    num(x["JRA風_地方から"]) === 1 ? "地方の走りで補完" : ""].filter(Boolean).join("・");
  const recentJra = num(x["地方所属"]) === 1 ? num(x["直近5走のJRAの数"]) : null;
  return {origin, recentJra};
}
function confidenceLevel(n, kind, {origin, recentJra} = {}) {
  if (origin) return "低";
  if (kind === "馬") return n >= 5 && (recentJra == null || recentJra >= 3) ? "高" : n >= 2 ? "中" : "低";
  return n >= 120 ? "高" : n >= 40 ? "中" : "低";
}
function confByRuns(n, kind, context = {}, runLabel = "", level = confidenceLevel(n, kind, context)) {
  const horse = kind === "馬", high = horse ? 5 : 120, mid = horse ? 2 : 40;
  const label = runLabel || (horse ? "参考にした走数" : "この条件の走数");
  const recent = context.recentJra == null ? "" : `地方所属・直近5走のうちJRA ${context.recentJra}走`;
  const why = [context.origin, n == null ? "走数不明" : `${label} ${n}走`, recent].filter(Boolean).join("・");
  const rule = context.origin ? "外国馬・地方の走りで補完した馬は低" :
    `${mid}走以上で中、${high}走以上で高${recent ? "。直近5走でJRAが3走未満なら中が上限" : ""}`;
  const tip = `確度 ${level}：${why}（${rule}）`;
  return ratingDot(level, tip);
}
function ratingDot(level, tip) {
  const [cls, mark] = { "高": ["ch", "●"], "中": ["cm", "◐"], "低": ["cl", "○"] }[level] || ["cm", "◐"];
  return `<span class="cdot ${cls}" title="${esc(tip)}" aria-label="${esc(tip)}">${mark}</span>`;
}
function ratingRow(label, value, runs, kind, {context, match = false, featured = false, digits = 1} = {}) {
  const v = kind === "馬" ? value : runs > 0 ? personScore(value) : null;
  const score = Number.isFinite(v) ? `<b>${v.toFixed(digits)}</b>${confByRuns(runs, kind, context)}` : `<span class="dim">-</span>`;
  return `<tr class="${featured ? "rating-match rating-feature" : match ? "rating-condition" : ""}"><td>${esc(label)}</td><td class="n">${score}</td><td class="n">${runs == null ? "-" : runs.toLocaleString("ja-JP")}</td></tr>`;
}
const ratingGroup = label => `<tr class="rating-group"><th>${esc(label)}</th><th class="n rating-col" aria-hidden="true">値</th><th class="n rating-col" aria-hidden="true">走数</th></tr>`;
// まとまりごとに tbody を分ける: PC 版はこれを横に並べて、スクロールを減らす(12/26 ユーザーの指示)。携帯は縦に1列のまま
const ratingTable = rows => `<table class="rating-table"><thead><tr><th>条件</th><th class="n">値</th><th class="n">走数</th></tr></thead>` +
  rows.split(/(?=<tr class="rating-group">)/).map(g => `<tbody>${g}</tbody>`).join("") + `</table>`;

function horseRatings(x, r) {
  if (!x) return horseRating(r) == null ? `<p class="muted">この馬のレーティングはありません。</p>` :
    `<p>予想時の馬レーティング ${ratingCell(r, "馬レーティング")} ${ratingConf(r, "馬レーティング")}</p><p class="muted">条件別のレーティングは未収録です。</p>`;
  const n = num(x["JRA風_走数"]), local = num(x["JRA風_地方から"]) === 1;
  const context = horseConfidenceContext(x, r);
  const category = x["JRA風_今年の最高の距離区分"];
  const catLabel = {S: "短距離", M: "マイル", I: "中距離", L: "長距離", E: "超長距離"}[category] || category;
  const row = (key, label, runs = n, digits = 1) => ratingRow(label, num(x[key]), runs, "馬", {context, digits});
  let rows = ratingGroup("JRA風") + row("JRA風_前日まで", "前日まで") +
    row("JRA風_今年の最高", `今年の最高（${catLabel || "-"}）`) +
    row("JRA風_今回の距離区分での最高", "今回の距離区分での最高") + row("JRA風_前走", "前走") +
    row("JRA風_近5走の最高", "近5走の最高") + row("JRA風_換算", "今年の最高の換算値");
  const splits = [
    ["この競馬場での最高", "この競馬場", "この競馬場（今回と同じ芝ダ）"],
    ...[["短距離", "1300m以下"], ["マイル", "1301〜1899m"], ["中距離", "1900〜2100m"], ["長距離", "2101〜2700m"], ["超長距離", "2701m以上"]]
      .map(([c, range]) => [c + "の最高", c, `${c}（${range}）`]),
    ["もう一方の芝ダの最高", "もう一方の芝ダ", "もう一方の芝ダ"]
  ].filter(([key]) => "JRA風_" + key in x);
  if (splits.length) {
    rows += ratingGroup("条件別の最高（JRA・全期間）");
    for (const [key, count, label] of splits) rows += row("JRA風_" + key, label, num(x[`JRA風_${count}の走数`]));
  }
  // 理想体重(12/15 ユーザーの指示「このレースでのこの馬の理想体重」「確度アイコンつけて」)。前日までの JRA の走から。今回の馬体重が分かれば差も出す
  if ("理想体重_3着内" in x) {
    const now = num(r["馬体重"]);
    const wlabel = (label, key) => { const v = num(x[key]); return now != null && v != null ? `${label}（今回 ${now - v > 0 ? "+" : ""}${Math.round(now - v)}kg）` : label; };
    const bestDay = String(x["理想体重_最高の走の日"] || ""), bestV = num(x["理想体重_最高の走の値"]);
    rows += ratingGroup("理想体重（kg）") +
      ratingRow(wlabel("3着以内のときの平均", "理想体重_3着内"), num(x["理想体重_3着内"]), num(x["理想体重_3着内の走数"]) ?? 0, "馬", {context, digits: 0}) +
      ratingRow(wlabel("今回と同じ芝ダ・距離区分で3着以内", "理想体重_同条件"), num(x["理想体重_同条件"]), num(x["理想体重_同条件の走数"]) ?? 0, "馬", {context, digits: 0}) +
      ratingRow(wlabel(`いちばん良い走り${bestDay.length === 8 ? `（${+bestDay.slice(0, 4)}/${+bestDay.slice(4, 6)}/${+bestDay.slice(6)}${bestV != null ? `・${bestV.toFixed(1)}` : ""}）` : ""}`, "理想体重_最高の走"),
        num(x["理想体重_最高の走"]), num(x["理想体重_最高の走の走数"]) ?? 0, "馬", {context, digits: 0});
  }
  rows += ratingGroup("独自のレーティング") + row("独自_全体", "全体", n, 2) + row("独自_全体のぶれ", "全体のぶれ", n, 2) +
    row("独自_今回の芝ダ距離", "今回の芝ダ・距離", num(x["独自_今回の芝ダ距離の走数"]), 2);
  const reason = [context.origin, n == null ? "JRAの走数不明" : `JRA ${n}走`, local ? `地方 ${num(x["JRA風_地方の走数"]) ?? "-"}走` : "",
    context.recentJra == null ? "" : `地方所属・直近5走のうちJRA ${context.recentJra}走`].filter(Boolean).join("・");
  return `<p>確度 ${esc(x["確度"] || "-")}（${esc(reason)}）</p>${ratingTable(rows)}<p class="note">前日までの走りから推定した馬の強さです。距離別の最高は今回と同じ芝ダで集計しています。条件別の走数がない項目では、確度の目安にしたJRAの走数を示します。</p>`;
}

const trainerSplits = ["休み明け(10週以上)", "間隔4週以内", "遠征", "北海道遠征", "昇級初戦", "乗り替わり"];
function currentRatingConditions(r, info) {
  const conditions = new Set();
  const debut = r.jyoken_cd === "701" || /新馬/.test(info["レース名"] || "");
  if (debut) conditions.add("新馬戦");
  // 2歳の新馬戦は「新馬戦」と「2歳戦」の両方に当たる(12/15 Codex の指摘)
  if (+r.age === 2 || /[2２]歳/.test(info["レース名"] || "")) conditions.add("2歳戦");
  if (+r.sex_cd === 2 || r["性別"] === "牝" || (info["条件の印"] || "").includes("牝馬限定")) conditions.add("牝馬");
  // 調教師の条件: 馬の CSV にその列があれば(0 も含めて)その値を使う。列の無い古い CSV では、前の版と同じく表示用の列から判定する(12/15 Codex の指摘)
  const days = num(r.days_since ?? r["前走からの日数"]);
  const region = num(r["所属コード"] ?? r.tozai_cd), venue = +String(r.race_id).slice(8, 10);
  const legacy = {
    "休み明け(10週以上)": days >= 70,
    "間隔4週以内": days > 0 && days <= 28,
    "遠征": (region === 1 && venue >= 7 && venue <= 10) || (region === 2 && venue >= 3 && venue <= 6),
    "北海道遠征": (region === 1 || region === 2) && [1, 2].includes(venue),
    "昇級初戦": num(r.prev_class_level) != null && num(r.class_level) > num(r.prev_class_level),
    "乗り替わり": Boolean((normCode(r.prev_jockey_cd) && normCode(currentJockeyCode(r.race_id, r.umaban)) &&
      !sameCode(r.prev_jockey_cd, currentJockeyCode(r.race_id, r.umaban))) ||
      (r["前走騎手"] && r.jockey_name && r["前走騎手"] !== r.jockey_name))
  };
  for (const key of trainerSplits) if (key in r && r[key] !== "" && r[key] != null ? num(r[key]) === 1 : legacy[key]) conditions.add(key);
  // 乗り替わり(12/15 ユーザーの指示「乗り替わりの強調も直して」): 馬の CSV は前日に作るので、前走の騎手コードがあれば今日の騎手と比べ直す
  // 前走・今日の両方の騎手が分かったときだけ付ける(初出走・騎手未定・同名で特定できないときは付けない。12/16 Codex の指摘)
  if ("前走の騎手コード" in r) {
    const prev = r["前走の騎手コード"], now = currentJockeyCode(r.race_id, r.umaban);
    conditions.delete("乗り替わり");
    if (normCode(prev) && normCode(now) && !sameCode(prev, now)) conditions.add("乗り替わり");
  }
  return conditions;
}
// 今日の騎手のコード: 予想 CSV のその行だけから決める(結果の CSV の騎手は使わない)。コードが無ければ、空でない騎手名が
// その日の人のレーティングで一人に決まるときだけ、その人のコード
function currentJockeyCode(rid, umaban) {
  const p = (state.races?.get(rid) || []).find(x => String(+x.umaban) === String(+umaban));
  if (!p) return null;
  if (jockeyCode(p)) return p.jockey_cd;
  const name = p.jockey_name;
  if (!name) return null;
  const rows = (state.people?.get(String(rid).slice(0, 8)) || []).filter(x => x["区分"] === "騎手" && x["名前"] === name);
  return rows.length === 1 ? rows[0]["コード"] : null;
}

function personRatings(r, kind, name, code) {
  const rid = r.race_id, day = rid.slice(0, 8), venue = rid.slice(8, 10), info = state.info.get(rid) || {};
  const {row: p, ambiguous} = personLookup(rid, kind, name, code);
  const heading = kind === "騎手" ? "" : `<h3>${esc(kind)}　${esc(p?.["名前"] || name || "")}</h3>`;
  if (ambiguous) return heading + `<p class="muted">${esc(ambiguousPerson(kind))}</p>`;
  if (kind === "騎手" && isJumpRace(rid)) {   // 障害のレースでは障害の行だけ(12/26)
    if (!p || !("障害" in p)) return heading + `<p class="muted">${esc(p ? jumpRatingMissing(p) : "この日のレーティングはありません。")}</p>`;
    return heading + ratingTable(ratingGroup("障害のレースだけ") + ratingRow("3年", num(p["障害"]), num(p["障害_走数"]) ?? 0, kind, {featured: true}) +
      ratingRow("通算", num(p["障害通算"]), num(p["障害通算_走数"]) ?? 0, kind));
  }
  const surface = info["芝ダ"] || r["芝ダ"], distance = num(info["距離"] || r["距離"]);
  const exact = state.peopleConditions?.get(day);
  let rows = "";
  if (exact && (p || code) && kind !== "馬主" && surface && distance) {
    const found = exact.find(v => v["区分"] === kind && sameCode(v["コード"], p?.["コード"] || code) &&
      v["場"].padStart(2, "0") === venue && v["芝ダ"] === surface && num(v["距離"]) === distance);
    rows += ratingGroup("今回と同じ条件（3年）") + ratingRow(`${JYO_NAME(venue)}・${surface} ${distance}m`, num(found?.["値"]), num(found?.["走数"]) ?? 0, kind, {featured: true});
    // 2条件の組み合わせ(12/15 ユーザーの指示「足して確度も出して」): 場×芝ダ(距離が空の行)・芝ダ×距離(場が空の行)
    if (exact.some(v => !v["場"] || !v["距離"])) {
      const same = v => v["区分"] === kind && sameCode(v["コード"], p?.["コード"] || code) && v["芝ダ"] === surface;
      const vs = exact.find(v => same(v) && v["場"] && v["場"].padStart(2, "0") === venue && !v["距離"]);
      const sd = exact.find(v => same(v) && !v["場"] && num(v["距離"]) === distance);
      rows += ratingRow(`${JYO_NAME(venue)}・${surface}（距離は問わない）`, num(vs?.["値"]), num(vs?.["走数"]) ?? 0, kind) +
        ratingRow(`${surface} ${distance}m（競馬場は問わない）`, num(sd?.["値"]), num(sd?.["走数"]) ?? 0, kind);
    }
  }
  if (p) {
    const matches = currentRatingConditions(r, info);
    const bands = {"〜1400": "1400m以下", "〜1800": "1401〜1800m", "〜2200": "1801〜2200m", "2201〜": "2201m以上"};
    const groups = [
      ["期間", ["通算", "1年", "3年"]], ["芝ダ（3年）", ["芝", "ダート"]],
      ["競馬場（3年）", Object.keys(p).filter(k => /^場\d+$/.test(k))], ["距離（3年）", Object.keys(bands)],
      ["馬の条件（3年）", ["牝馬", "2歳戦", "新馬戦"]]
    ];
    if (kind === "調教師") groups.push(["調教師の条件（3年）", trainerSplits]);
    for (const [group, keys] of groups) {
      const available = keys.filter(k => k in p);
      if (!available.length) continue;
      rows += ratingGroup(group);
      for (const key of available) {
        const label = key.startsWith("場") ? JYO_NAME(key.slice(1)) : bands[key] || key;
        rows += ratingRow(label, num(p[key]), num(p[key + "_走数"]) ?? 0, kind, {match: matches.has(key)});
      }
    }
  }
  if (!p && kind === "騎手" && num(r["騎手レーティング対象数"]) > 0) {
    rows += ratingGroup("期間") + ratingRow("1年", num(r["騎手レーティング"]), num(r["騎手レーティング対象数"]), kind);
  }
  const missing = name || code ? "この日のレーティングはありません。" : `この馬の${kind}を特定できる情報がありません。`;
  return heading + (rows ? ratingTable(rows) : `<p class="muted">${esc(missing)}</p>`);
}

function showRatingModal(title, content, trigger) {
  const dialog = document.createElement("dialog");
  dialog.className = "bpz-back rating-dialog";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<div class="bpz"><div class="bpz-bar"><b>${esc(title)}</b><button type="button" autofocus>閉じる</button></div><div class="rating-body">${content}
    <p class="note">人の点数は50点が基準です。馬の強さから見込んだ着順より上なら点数が上がります。新馬戦は着順の真ん中を基準にします。走数が少ないほど50点に寄せています。</p>
    <p class="note">確度は ● 高・◐ 中・○ 低。人は40走で中、120走で高。馬は各行の走数が2走以上で中、5走以上で高です。地方所属馬は、前日までの直近5走でJRAが3走未満なら中が上限です（直近5走の内訳があるCSVのみ）。外国馬と地方の走りで値を補った馬は常に低です。ここで示す値は表示用で、予想や買い目には使っていません。</p></div></div>`;
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  const linkType = trigger.classList.contains("jkLink") ? ".jkLink" : ".horse-rating-link";
  const link = `${linkType}[data-rid="${CSS.escape(trigger.dataset.rid)}"][data-uma="${CSS.escape(trigger.dataset.uma)}"]`;
  const scope = trigger.closest(".viz-card") ? ".viz-card " : "tr.horse ";
  dialog.onclose = () => {
    dialog.remove();
    (trigger.isConnected ? trigger : document.querySelector(scope + link) || document.querySelector(link))?.focus({preventScroll: true});
  };
  document.body.appendChild(dialog);
  dialog.showModal();
}

// 適性(12/26 ユーザーの指示「血統や戦歴から芝ダ・距離適性＆向いている競馬場・馬場状態を確度付きで」「モーダルの上部に」)。
// 適性_….csv の値は「強さから見込んだ着順より何頭ぶん上に来やすいか」(16頭立て)。CSV が無い日は出さない
const aptWord = v => v >= 0.5 ? "向く" : v >= 0.2 ? "やや向く" : v > -0.2 ? "ふつう" : v > -0.5 ? "やや不向き" : "不向き";
function aptCell(a, {label = true} = {}) {
  const v = num(a["値"]), level = a["確度"], pedOnly = a["項目"] === "馬場" || (num(a["自分の走数"]) ?? 0) === 0;   // 馬場は血統だけで出す
  const own = num(a["自分の走数"]) ?? 0, sire = num(a["父の産駒の走数"]) ?? 0, bms = num(a["母父の産駒の走数"]) ?? 0;
  const why = `${a["区分"]}：自分 ${own}走・父の産駒 ${sire.toLocaleString("ja-JP")}走・母父の産駒 ${bms.toLocaleString("ja-JP")}走${pedOnly ? "（血統だけ）" : ""}`;
  const name = label ? `${esc(a["区分"])} ` : "";
  if (level === "わからない" || v == null) return `<span class="apt dim" title="${esc(why + "。データが足りないのでわからない")}">${name}わからない</span>`;
  const cls = v >= 0.2 ? "apt-up" : v <= -0.2 ? "apt-down" : "";
  const sv = Math.abs(v) < 0.05 ? "0.0" : `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
  return `<span class="apt ${cls}" title="${esc(`${why}。強さから見込んだ着順より ${sv}頭ぶん（16頭立て）`)}">${name}<b>${aptWord(v)}</b>` +
    `<small>${sv}</small>${ratingDot(level, `確度 ${level}：${why}`)}${pedOnly ? `<small class="dim">血統</small>` : ""}</span>`;
}
function horseAptitude(r) {
  const rows = state.aptitude?.get(r.race_id)?.get(String(+r.umaban));
  if (!rows?.length) {
    // その日の適性の CSV があるのにこの馬の行が無いとき(障害のレース・前日のあとに出走が決まった馬)だけ一言。CSV が無い日は何も出さない
    const day = String(r.race_id).slice(0, 8);
    return [...(state.aptitude?.keys() || [])].some(k => k.startsWith(day)) ?
      `<h3>適性</h3><p class="muted">この馬の適性はありません（障害のレースは出しません）。</p>` : "";
  }
  const items = [...new Set(rows.map(a => a["項目"]))];
  let body = "";
  for (const item of items) {
    const g = rows.filter(a => a["項目"] === item);
    // 馬場は CSV を前日に作るので、今回の区分は当日のレース情報の馬場状態で選ぶ(発表前は空。途中で変われば読み直しで変わる)
    const baba = item === "馬場" ? String(state.info.get(r.race_id)?.["馬場状態"] || "").trim() : "";
    const babaCat = /^(重|不良)$/.test(baba) ? "重・不良" : baba;
    const now = item === "馬場" ? g.find(a => babaCat && a["区分"] === babaCat) : g.find(a => +a["今回"] === 1);
    let others = g.filter(a => a !== now);
    // 競馬場は 10 場あるので、自分が走ったことのある場だけ(値の大きい順)
    if (item === "競馬場") others = others.filter(a => (num(a["自分の走数"]) ?? 0) > 0).sort((x, y) => (num(y["値"]) ?? -99) - (num(x["値"]) ?? -99));
    body += `<tr><th>${esc(item)}</th><td class="apt-now">${now ? `<small class="dim">今回</small> ${aptCell(now)}` : `<span class="dim">${item === "馬場" ? "今回は発表前" : "-"}</span>`}</td>` +
      `<td class="apt-others">${others.length ? others.map(a => aptCell(a)).join("") : `<span class="dim">ほかの区分の走りなし</span>`}</td></tr>`;
  }
  return `<h3>適性</h3><table class="apt-table"><tbody>${body}</tbody></table>` +
    `<p class="note">馬の強さから見込んだ着順より、その条件で何頭ぶん上（＋）・下（−）に来やすいか（16頭立てに直した見込み）。前日までの戦歴と、父・母父の産駒の成績を、走数が少ないほど血統寄りに混ぜています。距離・競馬場・馬場は今回と同じ芝ダの中で比べた値。「血統」は血統だけから出した値（馬場はその馬自身の戦歴では当たらなかったので、いつも血統だけ）。確度は2019〜2023年の確かめで決めた ● 高・◐ 中・○ 低で、芝ダの向き不向きがいちばん当たります（初めての芝ダや走数の少ないとき）。同じ条件を何走も走っている馬は、その分がもう強さに入っているので値は小さくなります。表示用で、予想や買い目には使っていません。</p>`;
}

function horseRatingModal(r, trigger) {
  const x = state.jraRate?.get(r.race_id)?.get(String(+r.umaban));
  const {jockey_cd: _stale, ...xs} = x || {};   // 馬の CSV の騎手コードは前日のもの。予想の行の値を上書きさせない
  const entry = {...r, ...xs};
  let content = `${horseAptitude(r)}<h3>馬のレーティング</h3>${horseRatings(x, r)}`;
  for (const [kind, key] of [["調教師", "trainer"], ["馬主", "owner"]]) {
    content += personRatings(entry, kind, entry[key + "_name"] || entry[kind + "名"] || entry[kind], entry[key + "_cd"] || entry[kind + "コード"]);
  }
  showRatingModal(`${r.horse_name} のレーティング`, content, trigger);
}
function personModal(rid, kind, name, r, trigger) {
  const x = state.jraRate?.get(rid)?.get(String(+r?.umaban));
  // 馬の CSV(前日に作った)の騎手コードは前の騎手のことがあるので、予想の行の jockey_cd を上書きさせない。
  // 点数の照合の名前も予想 CSV の行だけ(名前が無ければコードも無いときは特定しない)
  const {jockey_cd: _stale, ...xs} = x || {};
  showRatingModal(`${kind} ${name} のレーティング`, personRatings({...r, ...xs, race_id: rid}, kind, r?.jockey_name || "", r && jockeyCode(r)), trigger);
}
onRaceDocument("click", e => {
  const a = e.target.closest?.(".jkLink, .horse-rating-link");
  if (!a) return;
  e.preventDefault();
  const {rid, uma, name} = a.dataset;
  const r = state.races.get(rid)?.find(row => +row.umaban === +uma);
  if (a.classList.contains("jkLink")) personModal(rid, "騎手", name, r, a);
  else if (r) horseRatingModal(r, a);
});
// 負担重量(レース情報.csv の「斤量」= "馬番:58 …"、無い前の日は結果の「斤量」。12/27 ユーザーの指示)
function futanMark(rid, r) {
  const v = num(String(state.info.get(rid)?.["斤量"] || "").split(" ").find(x => x.startsWith(+r.umaban + ":"))?.split(":")[1])
    ?? num((state.results.get(rid) || []).find(x => +x["馬番"] === +r.umaban)?.["斤量"]);
  return v ? `<span class="futan" title="負担重量 ${v}kg">(${v})</span>` : "";
}
const jkLink = (rid, r) => { const nm = jockeyOf(rid, r); return nm ? `<a href="#" class="jkLink" aria-haspopup="dialog" data-rid="${esc(rid)}" data-uma="${esc(r.umaban)}" data-name="${esc(nm)}" title="押すと条件別のレーティング">${esc(nm)}</a>` : `<span class="dim">-</span>`; };
// JRA で走っていない馬(地方・海外から来た馬)の、地方の走りから出した JRA風レーティング(2026-12-13 ユーザーの指示)。
// ほかの馬の値(U27)とは尺度が違うので「地」を付けて薄く出し、並べ替えには入れない。
function narRatingCell(r) {
  const x = state.jraRate?.get(String(r.race_id))?.get(String(+r.umaban));
  const v = num(x?.["JRA風_前日まで"]);
  if (!x || num(x["JRA風_地方から"]) !== 1 || v == null) return `<span class="dim">-</span>`;
  const title = `JRAで走っていないので、地方の走り(${num(x["JRA風_地方の走数"]) ?? "?"}走)から出したJRA風レーティング(前日まで)。` +
    `ほかの馬の値とは尺度が違う(並べ替えには入れない)。2019〜2023年の確かめでは、地方の走りだけの馬の先着を当てた割合は65%(JRAの馬全体は66%)。確度は低`;
  return `<span class="dim" title="${esc(title)}">地 ${v.toFixed(1)}</span>`;
}
function ratingCell(r, name) {
  const lookup = name === "騎手レーティング" ? jockeyLookup(r) : null;
  if (lookup?.ambiguous) return `<span class="dim" title="${esc(ambiguousPerson("騎手"))}">特定できません</span>`;
  const v = lookup ? jockeyRating(r, lookup) : horseRating(r);
  if ((v == null || !Number.isFinite(v)) && name === "馬レーティング") return narRatingCell(r);
  if ((v == null || !Number.isFinite(v)) && lookup && isJumpRace(r.race_id)) return `<span class="dim" title="${esc(jumpRatingMissing(lookup.row))}">-</span>`;
  if (v == null || !Number.isFinite(v)) return `<span class="dim">-</span>`;
  const n = num(r["騎手レーティング対象数"]);
  if (name === "騎手レーティング") {
    const score = Math.max(0, 50 + v * 100);
    return `<span>${score.toFixed(1)}</span>`;
  }
  const u71 = name === "馬レーティング" && "馬レーティング_U71" in r;
  if (name === "馬レーティング" && !u71) {
    const score = Math.max(0, 50 + 25 * v);
    const title = "馬の強さの推定値を見やすい点数に換算しています。勝率ではありません";
    return `<span title="${esc(title)}">${score.toFixed(1)}</span>`;
  }
  const title = name === "騎手レーティング" && n != null ? `対象 ${n}走` : u71 ? "前日までの推定値（JRA公式値ではありません）" : "前日までの馬の強さの推定値";
  return `<span title="${esc(title)}">${!u71 && v >= 0 ? "+" : ""}${v.toFixed(name === "騎手レーティング" ? 3 : 2)}</span>`;
}
// 騎手名: 予想 CSV の列(11/23 から)。無い古い CSV は、結果の CSV の騎手で補う
function jockeyOf(rid, r) {
  if (r.jockey_name) return r.jockey_name;
  const res = state.results?.get(rid), x = (res?.rows || res || []).find?.(y => String(+y["馬番"]) === String(+r.umaban));
  return x?.["騎手"] || "";
}
function horseHead(rid) {
  const cur = horseSortState(rid);
  const ths = horseCols(rid).map(([label, , , cls, tip], i) =>
    `<th class="${cls} sortable${cur.i === i ? " sorted" : ""}" data-sort="${i}" title="${esc((tip ? tip + "。" : "") + "押すと並べ替え(もう一度で逆順)")}">` +
    `${label}${cur.i === i ? `<span class="sortmark">${cur.dir === 1 ? "▲" : "▼"}</span>` : ""}</th>`);
  ths.splice(ths.length - (state.predTravel?.get(rid) ? 1 : 0), 0, `<th class="hide-sm">意見</th>`);
  return ths.join("");
}
function sortHorses(rid, rows) {
  const cur = horseSortState(rid);
  const f = horseCols(rid)[cur.i][1];
  return [...rows].sort((a, b) => {
    const x = f(a), y = f(b);
    if (x == null || x === "") return 1;                     // 値の無い馬はいつも後ろ
    if (y == null || y === "") return -1;
    const c = typeof x === "string" ? x.localeCompare(y, "ja") : x - y;
    return c * cur.dir || num(a["平均_順位"]) - num(b["平均_順位"]);
  });
}
// 回顧の表(各馬のペース(推測)・馬ごとの予想と結果): 見出しを押すと並べ替え、もう一度で逆順(2026-12-20 ユーザーの指示)。最初は元の並び
function domSortKey(cell) {
  const mark = cell?.querySelector?.("select.mark");      // 印の欄: 今選んでいる印の順(無しは後ろ)
  if (mark) return mark.value ? MARKS.indexOf(mark.value) : null;
  // 12/20 Rv 指摘9: data-sort があればそれで並べる(2つの値が入った欄)。「1:34.5」のようなタイムは秒にする
  if (cell?.dataset?.sort != null) { const v = num(cell.dataset.sort); return v ?? (cell.dataset.sort || null); }
  const t = (cell?.textContent || "").trim().replace(/,/g, "");
  const tm = t.match(/^(\d+):(\d+(\.\d+)?)/);
  if (tm) return +tm[1] * 60 + +tm[2];
  if (!t || t === "-" || t === "—") return null;
  const m = t.match(/^[+\-−]?\d+(\.\d+)?/);
  return m ? parseFloat(m[0].replace("−", "-")) : t;
}
onRaceDocument("click", e => {
  const th = e.target.closest?.("table.domsort th");
  if (!th || th.classList.contains("nosort")) return;
  const table = th.closest("table"), head = th.parentElement, idx = [...head.children].indexOf(th);
  const dir = +table.dataset.sortIdx === idx && table.dataset.sortIdx != null ? -(+table.dataset.sortDir) : +th.dataset.dir || 1;
  if (table.dataset.keep) (state.domSorts = state.domSorts || {})[table.dataset.keep] = { idx, dir };
  applyDomSort(table, idx, dir);
});
// data-keep のある表は、選んだ並びを覚えて描き直しのあとにも当てる(当日は1分ごとに描き直すので)
function applyDomSort(table, idx, dir) {
  const head = table.rows[0], th = head.children[idx], body = [...table.rows].slice(1);
  if (!th) return;
  body.forEach((r, i) => { if (r.dataset.orig == null) r.dataset.orig = i; });
  table.dataset.sortIdx = idx; table.dataset.sortDir = dir;
  body.sort((a, b) => {
    const x = domSortKey(a.cells[idx]), y = domSortKey(b.cells[idx]);
    if (x == null || y == null) return x == null && y == null ? a.dataset.orig - b.dataset.orig : x == null ? 1 : -1;   // 値の無い行はいつも後ろ
    const c = typeof x === typeof y ? (typeof x === "number" ? x - y : String(x).localeCompare(y, "ja")) : typeof x === "number" ? -1 : 1;
    return c * dir || a.dataset.orig - b.dataset.orig;
  });
  const parent = body[0]?.parentElement;
  if (parent) body.forEach(r => parent.appendChild(r));
  head.querySelectorAll(".sortmark").forEach(s => s.remove());
  th.insertAdjacentHTML("beforeend", `<span class="sortmark">${dir === 1 ? "▲" : "▼"}</span>`);
}
function setupHorseSort(root, rid) {
  root.querySelectorAll("th.sortable").forEach(th => th.onclick = () => {
    const i = +th.dataset.sort, cur = horseSortState(rid);
    state.horseSort = { i, dir: cur.i === i ? -cur.dir : horseCols(rid)[i][2], resultsVisible: hasHorseResults(rid), jump: isJumpRace(rid) };
    // 並べ替えても、表の左右の位置(とページの位置)は押したときのまま(12/26 ユーザーの指示)。別ウインドウに出しているときも同じ
    const x = th.closest(".scroll")?.scrollLeft || 0;
    keepScroll(() => renderRace(rid));
    const box = raceOne(".horse-table")?.closest(".scroll");
    if (box) box.scrollLeft = x;
  });
}
// 枠の色(JRA の枠番: 8頭以下は馬番 = 枠番。9頭以上は外の枠から1頭ずつ多くなる)
const WAKU_COLORS = { 1: ["#ffffff", "#222"], 2: ["#222222", "#fff"], 3: ["#e53935", "#fff"], 4: ["#1e63c4", "#fff"],
  5: ["#f5d000", "#222"], 6: ["#2e9e4f", "#fff"], 7: ["#f08a00", "#222"], 8: ["#f48fb1", "#222"] };
function wakuOf(uma, n) {
  if (n <= 8) return uma;
  const base = Math.floor(n / 8), extra = n % 8;
  let end = 0;
  for (let w = 1; w <= 8; w++) { end += base + (w > 8 - extra ? 1 : 0); if (uma <= end) return w; }
  return 8;
}
// 枠番: 出走表の値(レース情報.csv の「枠番」= "馬番:枠番 …"、無ければ結果の「枠」)を先に使う。どちらも無い古いデータは、
// 頭数を一番大きい馬番として計算する。取消の馬の行が抜けても枠がずれないように、行数では数えない(12/26 ユーザーの指示)
function maxUma(rows) { return Math.max(rows.length, ...rows.map(r => +(r.umaban ?? r["馬番"]) || 0)); }
function frameOf(rid, uma, rows) {
  const ok = w => w >= 1 && w <= 8 ? w : 0;
  const listed = String(state.info.get(rid)?.["枠番"] || "").split(" ").find(x => x.startsWith(+uma + ":"));
  return ok(+(listed || "").split(":")[1]) || ok(+(state.results.get(rid) || []).find(r => +r["馬番"] === +uma)?.["枠"]) || wakuOf(+uma, maxUma(rows));
}
function umaBadge(uma, rid, rows) { return wakuBadge(uma, frameOf(rid, uma, rows)); }
function wakuBadge(uma, w) {   // 数字を w 枠の色で出す
  const [bg, fg] = WAKU_COLORS[w] || ["", ""];
  return `<span class="uma" style="background:${bg};color:${fg};border-color:${w === 1 ? "var(--line)" : bg}" title="${w}枠">${esc(uma)}</span>`;
}

// ---------- 単勝オッズ(予想 CSV の値。手入力はやめた) ----------
function manualOdds() { return false; }
function placeOdds(r) {
  const a = num(r["複勝オッズ_下限"]), b = num(r["複勝オッズ_上限"]);
  return a == null ? "" : `${a.toFixed(1)}<span class="dim">-${b == null ? "" : b.toFixed(1)}</span>`;
}
function getOdds(rid, uma, r) {
  // 単勝オッズは予想 CSV の値だけを使う(手入力はやめた。前に手で入れてブラウザに残っている値は使わない)
  return r && "単勝オッズ" in r ? num(r["単勝オッズ"]) : null;
}
function ninkiOf(rid, rows) {
  // 単勝オッズの低い順の人気(同じオッズは同じ人気)。馬番 → 人気
  const xs = rows.map(r => [String(r.umaban), getOdds(rid, r.umaban, r)]).filter(([, o]) => o != null);
  return new Map(xs.map(([u, o]) => [u, 1 + xs.filter(([, p]) => p < o).length]));
}
// 期待値の変化: 今のオッズのまま、妥当オッズだけ枠順確定の時点の値にしたときとの差
function evMove(odds, r, col) {
  const a = num(r[preCol(col)]), b = num(r[col]);
  return !changeView() || odds == null || !a || !b ? "" : valueMove(odds / b, odds / a, 2);
}
// 2着内・3着内(モデルの平均)の変化
// モデルごとの値(<頭><モデル>_<名前>)の重み付き平均(<モデル>_重み、無ければ等しい重み)。表の2着内・3着内と、その変化で同じものを使う(12/21 Codex Rv)
function wMean(r, ms, pre, name) { let s = 0, w = 0; for (const m of ms) { const x = num(r[`${pre}${m}_${name}`]); if (x == null) continue; const k = num(r[`${m}_重み`]) ?? 1; s += k * x; w += k; } return w > 0 ? s / w : null; }
function preTops(r, ms) {
  if (!changeView() || state.noBias) return "";   // 馬場傾向を外した表示には、枠順確定の時点の馬場抜きが無いので出さない(Codex Rv)
  if (num(r["オッズで取消"]) === 1) return "";      // 取消の馬は 2着内・3着内を出さないので変化も出さない(12/21 Codex Rv)
  // 12/21 Codex Rv: 表に出している 平均_2着内・3着内 と、枠順時の同じ列の差で出す(得意モデル表示は favPreApply が同じ出し方で枠順時を作る)。
  // 今の列はあるのに枠順時が無い(調教抜きの表示など)ときは出し方がそろわないので出さない。どちらも無い昔の CSV だけモデルの平均(重み付き)の差
  const one = name => {
    const cur = num(r[`平均_${name}`]), pre = num(r[`${PRE}平均_${name}`]);
    if ((cur == null) !== (pre == null)) return "";   // 片方だけあるときは出し方がそろわないので出さない(Codex Rv)
    // 昔の CSV: 両方の時点で値のあるモデルがそろっているときだけ比べる(片方だけ欠けると別の組み合わせの平均を比べてしまう。Codex Rv)
    if (cur == null && ms.some(m => (num(r[`${m}_${name}`]) == null) !== (num(r[`${PRE}${m}_${name}`]) == null))) return "";
    const a = cur != null ? pre : wMean(r, ms, PRE, name), b = cur != null ? cur : wMean(r, ms, "", name);
    if (a == null || b == null || Math.abs(b - a) < 0.0005) return "";
    return `<span class="chg ${b > a ? "up" : "down"}">${name} ${b > a ? "+" : ""}${((b - a) * 100).toFixed(1)}%</span>`;
  };
  return one("2着内") + one("3着内");
}
function evCell(odds, fair) {
  if (odds == null || !fair) return "";
  const ev = odds / fair;
  return `<span class="${ev >= 1 ? "hi" : "dim"}" style="${ev >= 1.2 ? "font-weight:800" : ""}">${ev.toFixed(2)}</span>`;
}
function styleOf(r) {
  // 脚質の予想。新しい CSV は「脚質の予想」(不明・自在を分ける)、古い CSV の「自在」は分からない馬だったので「不明」にする
  if (r["脚質の予想"]) return r["脚質の予想"];
  const v = styleName(r["脚質(近5走)"]);
  return v === "自在" ? "不明" : v;
}
function styleName(v) {
  // 古い CSV の1文字の書き方も直す。脚質が決まらない馬は「自在」
  return { "逃": "逃", "先": "先行", "差": "差", "追": "追込" }[v] || (["先行", "追込", "自在"].includes(v) ? v : "自在");
}
function gapMark(odds, fair, label) {
  // 実際のオッズと妥当オッズの差の印。比(オッズ ÷ 妥当オッズ = 期待値)で ▲▲ 1.5以上・▲ 1.2以上・▼ 0.8未満・▼▼ 0.5未満
  if (!odds || !fair) return "";
  const r = odds / fair;
  const [mark, cls] = r >= 1.5 ? ["▲▲", "gu2"] : r >= 1.2 ? ["▲", "gu1"] : r < 0.5 ? ["▼▼", "gd2"] : r < 0.8 ? ["▼", "gd1"] : ["", ""];
  if (!mark) return "";
  return `<span class="gap ${cls}" title="${label}: 実際のオッズ ${fix(odds)} ÷ 妥当オッズ ${fix(fair)} = ${r.toFixed(2)}(${r >= 1 ? "妥当より高い = 予想の上では得" : "妥当より低い = 予想の上では損"})">${mark}</span>`;
}
function fairRange(r, ms, col) {
  // 6モデルの確率の最小〜最大から、妥当オッズの幅(1 ÷ 確率)
  const v = ms.map(m => num(r[`${m}_${col}`])).filter(x => x != null && x > 0);
  if (!v.length) return "";
  return `${fix(1 / Math.max(...v))}〜${fix(1 / Math.min(...v))}`;
}
// レーティングの確度の印(2026-12-14 ユーザーの指示「馬名の横に出てる確度みたいに」)。印と色は cdot の3段階(● 高・◐ 中・○ 低)と同じ。
// 馬の一覧には day_ratings.py が CSV に保存した全体の確度を使う。
// 騎手: 旧CSVも含めて3年の走数からモーダルと同じ基準で判定する。
function ratingConf(r, name) {
  if (name === "騎手レーティング") {
    const lookup = jockeyLookup(r);
    if (!lookup.row || jockeyRating(r, lookup) == null) return "";
    if (isJumpRace(r.race_id)) return confByRuns(num(lookup.row["障害_走数"]), "騎手", {}, "前日までの3年の障害の騎乗");
    return confByRuns(num(lookup.row["3年_走数"]), "騎手", {}, "前日までの3年の騎乗");
  }
  const x = state.jraRate?.get(String(r.race_id))?.get(String(+r.umaban));
  if (!x) return horseRating(r) == null ? "" : '<span class="cdot cm" title="確度の資料なし" aria-label="確度不明">?</span>';
  return confByRuns(num(x["JRA風_走数"]), "馬", horseConfidenceContext(x, r), "JRAの走数", x["確度"] || undefined);
}
function cdot(r, name) {
  // 予想の数字の確度の印。点(0〜100)があれば5段階の円グラフ(○ ◔ ◑ ◕ ●)、無い古い CSV は3段階(● ◐ ○)。上にのせると点と根拠
  const c = r[`${name}の確度`];
  if (!c) return "";
  const why = r[`${name}の確度の根拠`] || "", pts = num(r[`${name}の確度の点`]);
  const cls = { "高": "h", "中": "m", "低": "l" }[c] || "m";
  const mark = pts != null ? "○◔◑◕●"[Math.min(4, Math.floor(pts / 20))] : { "高": "●", "中": "◐", "低": "○" }[c] || "◐";
  const tip = `${name}の確度 ${pts != null ? pts + "(" + c + ")" : c}${why ? ": " + why : ""}`;
  return `<span class="cdot c${cls}" title="${esc(tip)}">${mark}</span>`;
}
function passing(r) {
  const a = num(r["前半の番手"]), b = num(r["4角の番手"]);
  if (a == null && b == null) return "";
  return `${a ?? "-"}<span class="dim">→</span>${b ?? "-"}`;
}
function lastThree(r) {
  const v = num(r["上がり3Fの予想"]), k = num(r["上がりの順位"]);
  if (v == null) return "";
  return `${v.toFixed(1)}<span class="${k != null && k <= 3 ? "hi" : "dim"}">(${k ?? "-"})</span>`;
}
function confChip(r, name) {
  // 展開・馬場の数字の確度(予想 CSV の「<名前>の確度」)。上にのせると根拠
  const c = r[`${name}の確度`];
  if (!c) return "";
  return ` <span class="chip ${c === "高" ? "up" : c === "低" ? "warn" : "gray"}" title="${esc(r[`${name}の確度の根拠`] || "")}">確度 ${esc(c)}</span>`;
}
function levelRow(r) {
  // このレースのレベル(上位3頭の近5走の最高タイム指数の平均を、同じクラス・芝ダのレースと比べた 0〜100)
  const pts = num(r["レースのレベルの点"]);
  if (pts == null && !r["レースのレベルの確度"]) return "";
  const guide = r["レースのレベルの目安"] || "", i = guide.indexOf("(");
  const word = i > 0 ? guide.slice(0, i) : "", why = i > 0 ? guide.slice(i + 1, -1) : "";
  const tone = /かなり高い/.test(word) ? "warn" : /高い/.test(word) ? "" : /低い/.test(word) ? "up" : "gray";
  const tip = "速く走れる馬がどれくらいそろったレースかの目安。0〜100点で、50点がふつう、高いほど速い馬がそろっている。\n\n" +
    "出し方\n1. 馬ごとに、近5走の走破タイム指数の一番高い値を取る(指数 = 同じ競馬場・芝ダ・距離・馬場状態の、それまでの3年の平均タイムより何%速いか)\n" +
    `2. その上位3頭(値のある馬が3頭未満なら、いる馬だけ)を平均する(${num(r["レースのレベル"]) != null ? "このレースは " + r["レースのレベル"] : "このレースは値なし"})\n` +
    `3. 2019〜2023年の${!guide || /同じクラス/.test(guide) ? "同じクラス・" : ""}同じ芝ダのレースの中で、下から何%の位置かを点にする\n\n` +
    "札は20点ごとの5段階。過去の走りの速さだけで決まり、今回の決着タイムや荒れやすさの予想ではない。";
  return `<div class="pace"><div class="pl"><span class="level-help" title="${esc(tip)}">このレースのレベル</span></div><div><span class="level-help" title="${esc(tip)}" style="text-decoration:none"><b>${pts != null ? pts : "-"}</b><span class="dim"> / 100</span></span>` +
    (word ? ` <span class="chip ${tone}">${esc(word)}</span>` : "") + confChip(r, "レースのレベル") +
    `<div class="note" style="margin:0">${esc(why)}${why ? "。" : ""}上位3頭の近5走の最高タイム指数の平均 ${esc(r["レースのレベル"] ?? "-")}。` +
    `${r["レースのレベルの確度の根拠"] ? "確度の根拠: " + esc(r["レースのレベルの確度の根拠"]) : ""}</div></div></div>`;
}
// 勝ちタイムの予想(レース情報.csv。基準 = 同じ競馬場・芝ダ・距離・馬場状態の過去3年の勝ちタイムの平均 + レースのレベルなどの補正)
const clock = v => v == null ? "" : `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, "0")}`;
function confPie(c, pts, why) {
  // 確度の印(confChip と同じ見た目に、点があれば5段階の円グラフを足す)。上にのせると点と根拠
  if (!c) return "";
  const mark = pts != null ? "○◔◑◕●"[Math.min(4, Math.floor(pts / 20))] + " " : "";
  return ` <span class="chip ${c === "高" ? "up" : c === "低" ? "warn" : "gray"}" title="${esc(`確度 ${pts != null ? pts + "(" + c + ")" : c}${why ? ": " + why : ""}`)}">${mark}確度 ${esc(c)}</span>`;
}
function settleConf(rows) {
  // 決着予想の確度: 各馬の「通過予想の確度の点」を、その馬が1〜3着に来る確率(Harville の式)で重み付けした平均
  const w = new Map();
  for (const [a, b, c, v] of harville(rows)) for (const x of [a, b, c]) w.set(String(+x), (w.get(String(+x)) || 0) + v);
  let s = 0, t = 0;
  for (const r of rows) {
    const pts = num(r["通過予想の確度の点"]), k = w.get(String(+r.umaban)) || 0;
    if (pts != null) { s += pts * k; t += k; }
  }
  if (!t) return null;
  const pts = Math.round(s / t);
  return { pts, c: pts >= 67 ? "高" : pts >= 34 ? "中" : "低",
    why: "1〜3着に来そうな馬ほど重く、各馬の通過予想(4角の番手)の確度の点を平均(3着内の確率で重み付け)" };
}
function winTimeRow(i, rid) {
  const v = num(i?.["勝ちタイムの予想"]);
  if (v == null) return "";
  const ck = clockPct(rid);
  return `<div class="pace"><div class="pl">勝ちタイムの予想</div><div><b>${clock(v)}前後</b> ${clockChip(ck.pred, "予想")}` + confPie(i["勝ちタイムの確度"], num(i["勝ちタイムの確度の点"]), i["勝ちタイムの確度の根拠"]) +
    (ck.pred != null ? `<div>${clockVs(rid, v)} <span class="muted">(${pctFmt(ck.pred)})</span></div>` : `<div class="muted">比べる平均なし(同じコースの過去のレースが少ない)</div>`) + clockBaseNote(rid) + clockWhy(rid) +
    `<div class="note" style="margin:0">${i["勝ちタイムの幅"] ? `半分のレースは ${esc(String(i["勝ちタイムの幅"]).split("〜").map(x => clock(+x)).join("〜"))} に入る。` : ""}` +
    (i["予想ラップ"] ? "1ハロンごとの予想ラップの合計(レースのレベル・前に行く馬の速さ・クラス・頭数・馬場・それまでの時計から予想)"
      : "レースのレベル(上位3頭の指数)・前に行く馬の速さ・クラス・頭数で補正。当日の時計は入っていない") + `</div></div></div>`;
}
// 決着の形の予想: 1〜3着の組の確率(Harville の式。組み合わせ馬券と同じ)と予想の4角の番手から、
// 「前残り(1〜3着のうち2頭以上が4角で前)」「混ざった(1頭)」「差し・追込(0頭)」の確率。前 = 4角で max(3, 頭数の1/4) 番手以内。
// レース回顧の「決着」と同じ決め方で、回顧で予想と実際を比べる
const SETTLE = ["前残り", "混ざった", "差し・追込"];
function settleProbs(rows) {
  const n = rows.length, lim = Math.max(3, Math.round(n * 0.25));
  const front = new Set(rows.filter(r => num(r["4角の番手"]) != null && Math.round(num(r["4角の番手"])) <= lim).map(r => +r.umaban));
  if (!front.size) return null;
  const p = [0, 0, 0];
  let tot = 0;
  for (const [a, b, c, v] of harville(rows)) {
    const k = [a, b, c].filter(x => front.has(+x)).length;
    p[k >= 2 ? 0 : k === 1 ? 1 : 2] += v; tot += v;
  }
  return tot ? { p: p.map(x => x / tot), lim, front: [...front].sort((x, y) => x - y) } : null;
}
function settleRow(rows) {
  const s = settleProbs(rows);
  if (!s) return "";
  const i = s.p.indexOf(Math.max(...s.p));
  const sc = settleConf(rows);
  return `<div class="pace"><div class="pl">決着予想</div><div><b>${SETTLE[i]}</b> <span class="chip gray">${pct(s.p[i], 0)}</span>` +
    (sc ? confPie(sc.c, sc.pts, sc.why) : "") +
    `<div class="note" style="margin:0">${SETTLE.map((w, k) => `${w} ${pct(s.p[k], 0)}`).join("・")}。` +
    `4角で${s.lim}番手以内の予想の馬(${s.front.join("・")}番)が1〜3着に何頭入るかで分ける(2頭以上で前残り、0頭で差し・追込)</div></div></div>`;
}
function t1000Row(r) {
  // 前半1000m の通過タイムの予想(基準 = 同じ条件の過去3年の平均)
  const v = num(r["前半1000mの予想"]), base = num(r["前半1000mの基準"]);
  if (v == null) return "";
  const d = base == null ? null : v - base;
  const word = d == null ? "" : d <= -0.8 ? "速い" : d <= -0.3 ? "やや速い" : d >= 0.8 ? "遅い" : d >= 0.3 ? "やや遅い" : "普通";
  const diff = d == null ? "" : Math.abs(d) < 0.05 ? "基準と同じ" : `基準より ${Math.abs(d).toFixed(1)}秒${d < 0 ? "速い" : "遅い"}`;
  return `<div class="pace"><div class="pl">前半1000m</div><div><b>${v.toFixed(1)}秒前後</b>` +
    (word ? ` <span class="chip ${paceTone(word)}">${word}</span>` : "") + confChip(r, "前半1000m") +
    `<div class="note" style="margin:0">${diff}${base == null ? "" : `(基準: 同じ競馬場・芝ダ・距離・馬場状態の過去3年の平均 ${base.toFixed(1)}秒)`}` +
    (r["前半1000mの幅"] ? `。半分のレースは ${esc(r["前半1000mの幅"])}秒に入る` : "") +
    (r["前半1000mの確度の根拠"] ? `。確度の根拠: ${esc(r["前半1000mの確度の根拠"])}` : "") + `</div></div></div>`;
}
function biasTone(w) { return /並み/.test(w) ? "gray" : /やや/.test(w) ? "" : "warn"; }
function paceTone(w) { return /速い|多い/.test(w) ? (w.startsWith("やや") ? "" : "warn") : /遅い|少ない/.test(w) ? "up" : "gray"; }
// ---------- 自信と混戦の10段階 ----------
const CONF_WORDS = {10: "かなり高い", 9: "かなり高い", 8: "高い", 7: "高い", 6: "やや高い", 5: "普通", 4: "やや低い", 3: "低い", 2: "かなり低い", 1: "かなり低い"};
const MIX_WORDS = {10: "大混戦", 9: "大混戦", 8: "混戦", 7: "混戦", 6: "やや混戦", 5: "普通", 4: "やや堅い", 3: "堅い", 2: "かなり堅い", 1: "かなり堅い"};
function confLevel(rows) {
  // 予想 CSV の「自信の段階」(6モデル平均を検証期間と比べたもの)。無い古い CSV は、各モデルの自信の上位%の平均で代わりにする
  const r = rows[0], lv = num(r["自信の段階"]);
  if (lv) return withScore({ lv, top: num(r["自信の上位%(平均)"]), exact: true });
  const tops = models(rows).map(m => num(r[`${m}_自信の上位%`])).filter(v => v != null);
  if (!tops.length) return null;
  const top = tops.reduce((a, b) => a + b) / tops.length;
  return withScore({ lv: Math.min(10, Math.max(1, 10 - Math.floor(top / 10))), top, exact: false });
}
// 自信の100段階(2026-11-16 ユーザーの指示「10段階だけど100段階にできたりする？」)。検証期間のレースの中の上位% から 100 − 上位%(1〜100)。
// 10段階(推奨買い目・資金配分の組分けに使う)はそのまま。100段階は見る用で、買う・買わないの組分けには使わない(組が細かすぎて回収率が当てにならないため)
function withScore(c) {
  c.score = c.top != null ? Math.min(100, Math.max(1, Math.round(100 - c.top))) : c.lv * 10;
  return c;
}
// 12/20 ユーザーの指示: レース概要の自信・混戦も、馬体重の版で枠順確定の時点から変わったら個別馬と同じ緑・赤で差を出す。
// 出す・出さないは「馬体重確定前からの変化」の✓(changeView)。100段階の値どうしの差。混戦も上がるを緑にする(12/20 ユーザーの指示「混戦の色を逆に」)
function scoreOf(top) { return top == null ? null : Math.min(100, Math.max(1, Math.round(100 - top))); }
function scoreMove(r0, topCol, lowerBetter) {
  if (!changeView()) return "";
  const a = scoreOf(num(r0[PRE + topCol])), b = scoreOf(num(r0[topCol]));
  return a == null || b == null || a === b ? "" : valueMove(b, a, 0, lowerBetter).replace('class="chg', `title="枠順確定の時点 ${a}" class="chg`);
}
function meter(lv, cls) {
  return `<div class="meter ${cls}">${Array.from({ length: 10 }, (_, i) => `<i class="${i < lv ? "on" : ""}"></i>`).join("")}</div>`;
}
function confMeter(rows) {
  const c = confLevel(rows), r0 = rows[0];
  if (!c) return "";
  return `<div class="mt"><div class="mh"><span class="ml">自信</span><b class="mv">${c.score}</b><span class="dim">/100</span>${c.exact ? scoreMove(r0, "自信の上位%(平均)", false) : ""}` +
    `<span class="chip ${c.lv >= 7 ? "up" : c.lv <= 3 ? "gray" : ""}">${CONF_WORDS[c.lv]}</span></div>${meter(c.lv, "conf")}` +
    `<div class="note" style="margin:4px 0 0">予想1位の勝率 ${pct(num(r0["平均_自信"]))}。検証期間(2019〜2023年)のレースの中で上位 ${fix(c.top, 0)}%` +
    (c.exact ? "" : "(各モデルの平均で代用)") + `</div></div>`;
}
function mixScore(r0, lv) { const t = num(r0["混戦の上位%"]); return t != null ? Math.min(100, Math.max(1, Math.round(100 - t))) : lv * 10; }
// 表の混戦の欄: レース一覧・個別レースと同じ100段階で出し、10段階(推奨表の組分けに使う値)は上にのせると出す(12/23 ユーザーの指示「混戦のメモリ揃え」)
// 画面に出す文から課題番号(「(U98)」「・U98」など)を外す。CSV の根拠などに入っていることがある(12/23 ユーザーの指示「ビューアには課題番号で書かない」)
function noTaskNo(s) { return String(s ?? "").replace(/[(（]U\d{2,3}[a-z]?[)）]/g, "").replace(/[・、]U\d{2,3}[a-z]?(?=[)）。]|$)/g, ""); }
function mixCell(r0, cls = "n") {
  const lv = num(r0?.["混戦の段階"]);
  return lv ? `<td class="${cls}" data-l="混戦" title="10段階で ${lv}・${MIX_WORDS[lv] || ""}">${mixScore(r0, lv)}</td>` : `<td class="${cls}" data-l="混戦">-</td>`;
}
function mixMeter(rows) {
  const r0 = rows[0], lv = num(r0["混戦の段階"]), n = num(r0["有力頭数"]), gap = num(r0["1位と2位の勝率差"]);
  if (!lv && n == null) return "";
  // 11/28 ユーザーの指示: 自信と同じく100段階で出す(混戦の上位% から。100 に近いほど混戦)
  const mtop = num(r0["混戦の上位%"]), score = mtop != null ? Math.min(100, Math.max(1, Math.round(100 - mtop))) : lv * 10;
  const head = lv ? `<b class="mv">${score}</b><span class="dim">/100</span>${mtop != null ? scoreMove(r0, "混戦の上位%", false) : ""}<span class="chip ${lv >= 7 ? "warn" : "gray"}">${MIX_WORDS[lv]}</span>` : "";
  return `<div class="mt"><div class="mh"><span class="ml">混戦</span>${head}</div>${lv ? meter(lv, "mix") : ""}` +
    `<div class="note" style="margin:4px 0 0">有力頭数 ${fix(n, 1)}頭(勝率が均等なら頭数と同じ、1強なら 1 に近い)・1位と2位の勝率差 ${pct(gap)}` +
    (lv ? `。混戦の度合いは上位 ${fix(num(r0["混戦の上位%"]), 0)}%` : "") + `</div></div>`;
}
function kpi(v, l) { return `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`; }

// 確率の列の変化(枠順確定の時点からのポイント差。+0.4% など)
function pctMove(r, col) {
  if (!changeView()) return "";
  const a = num(r[preCol(col)]), b = num(r[col]);
  if (a == null || b == null) return "";
  const d = (b - a) * 100;
  return Math.abs(d) < 0.05 ? "" : `<span class="chg ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : ""}${d.toFixed(1)}%</span>`;
}
// 着順の見込み(列の名前は 11/22 に「順位の幅」から変えた。右の欄の「順位の幅」= 6モデルの順位の差とは別。2026-11-22 ユーザーの指示「１～５みたいな感じの幅のある順位も併記して出せる？」「50の表の併記だけで大丈夫」):
// そのモデルの全頭の勝率から、勝率の高い馬から順に残りの馬の勝率の比で着順を決めるくり返し(Plackett-Luce)で着順の分布を作り、
// 25%点〜75%点(真ん中の半分)を出す。乱数は種を固定して、開くたびに同じ値にする。モデルの勝率だけから作った見込みの範囲
const RANK_BAND = new Map();
function rankBand(rid, m, umaban, given = null) {
  // given: 表に出している行(得意モデルだけの平均のときは出し直した行)。無ければ CSV の行
  const key = rid + "|" + m + (given && (state.favActive || state.noTrain || state.noBias) ? "|fav" : "");
  const allRows = given || state.races.get(rid) || [], rows = activeRows(allRows);
  if (!rows.some(r => String(r.umaban) === String(umaban))) return undefined;
  const factors = m === "平均" ? raceFactors(allRows) : {l2: 1, l3: 1};
  if (!factors || rows.some(r => { const p = num(r[`${m}_勝率`]); return p == null || p < 0 || p > 1; })) return undefined;
  const signature = JSON.stringify([factors.l2, factors.l3, rows.map(r => [String(r.umaban), num(r[`${m}_勝率`])])]);
  if (RANK_BAND.get(key)?.signature !== signature) {
    const p = rows.map(x => Math.max(num(x[`${m}_勝率`]) ?? 0, 1e-6)), n = p.length, N = 4000;
    const cnt = rows.map(() => new Array(n).fill(0));
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let k = 0; k < N; k++) {
      const left = p.map((v, i) => i);
      for (let pos = 0; pos < n; pos++) {
        const weights = p.map(v => Math.pow(v, pos === 0 ? 1 : pos === 1 ? factors.l2 : factors.l3));
        const tot = left.reduce((s, i) => s + weights[i], 0);
        let u = rnd() * tot, j = 0;
        while (j < left.length - 1 && (u -= weights[left[j]]) > 0) j++;
        const h = left.splice(j, 1)[0]; cnt[h][pos]++;
      }
    }
    const band = new Map(rows.map((x, i) => {
      // [25%点, 75%点, 10%点, 90%点, 平均の着順](10%・90%・平均はビジュアライズ予想で使う)
      let c = 0, lo = null, hi = null, p10 = null, p90 = null, mean = 0;
      for (let pos = 0; pos < n; pos++) {
        const q = cnt[i][pos] / N; c += q; mean += q * (pos + 1);
        if (p10 == null && c >= 0.10) p10 = pos + 1; if (lo == null && c >= 0.25) lo = pos + 1;
        if (hi == null && c >= 0.75) hi = pos + 1; if (p90 == null && c >= 0.90) p90 = pos + 1;
      }
      return [String(x.umaban), [lo, hi, p10, p90, mean]];
    }));
    RANK_BAND.set(key, {signature, band});
  }
  return RANK_BAND.get(key).band.get(String(umaban));
}
// ビジュアライズ予想(2026-11-22 ユーザーの指示「『出走馬』項目の下の項目として…取りうるであろう順位などを図示する『ビジュアライズ予想』項目を追加したい」)
// 1頭1行。横の軸は着順(左が1着)。太い帯 = 着順の見込み(50%)、細い線 = 80% の範囲、点 = 平均の着順。並びは表と同じ(予想の順位)
function renderViz(rid, rows, favBox = "") {
  // 2026-11-22 ユーザーの指示: 馬体重確定前・後の切り替え、馬名の右に予想着順・実際の着順、予想着順・実際の着順・馬番で並べ替え(最初は予想の順位の並び)
  const n = rows.length;
  if (n < 2) return "";
  const hasPreV = rows.some(r => num(r["枠順時_勝率"]) != null);
  // 2026-11-28: 走破タイムの版(U69 の幅つき)。タイム_….csv があるレースだけ
  const secs = state.times?.get(rid);
  if (secs && state.vizAxis === "sec") return renderVizSec(rid, rows, secs, favBox);
  const pre = hasPreV && !!state.vizPre;
  const m = pre ? "枠順時" : "平均";
  const x = v => ((v - 0.5) / n * 100).toFixed(2) + "%";
  // 結果が出ていれば実際の着順の印(2026-11-22 ユーザーの指示「結果が出ていたら実結果を示す点をそれぞれの項目内に表示してほしい」)
  const res = new Map((state.results.get(rid) || []).map(x => [String(+x["馬番"]), num(x["着順"])]));
  const ticks = [...new Set([1, ...Array.from({ length: Math.floor(n / 5) }, (_, k) => (k + 1) * 5), n])].filter(v => v <= n);
  const gridTicks = [...new Set([...ticks, 2, 3])].filter(v => v <= n).sort((a, b) => a - b);   // 2着・3着の縦の点線も(2026-11-22 ユーザーの指示)
  const items = rows.map((r, i) => ({ r, i, b: rankBand(rid, m, r.umaban, state.favActive || state.noTrain || state.noBias ? rows : null), k: res.get(String(+r.umaban)) }))
    .filter(o => o.b && o.b[0] != null);
  // 単勝オッズと人気(2026-11-22 ユーザーの指示。出走馬の表と同じ getOdds。人気はオッズの低い順)
  for (const o of items) o.o = getOdds(rid, o.r.umaban, o.r);
  const oddsSorted = items.map(o => o.o).filter(v => v != null && v > 0).sort((a, b) => a - b);
  for (const o of items) o.nk = o.o != null && o.o > 0 ? oddsSorted.indexOf(o.o) + 1 : null;
  const sort = ["res", "uma", "ninki", "odds"].includes(state.vizSort) ? state.vizSort : "pred";   // 11/22: 平均の着順の並びはやめた(予想着順とほぼ同じ)
  const big = 999;
  const dir = state.vizDir === -1 ? -1 : 1;   // 同じ見出しをもう一度押すと逆の順(2026-11-22 ユーザーの指示)
  if (sort === "ninki" || sort === "odds") items.sort((a, b) => (a.o ?? big) - (b.o ?? big) || a.b[4] - b.b[4]);
  else if (sort === "res") items.sort((a, b) => (a.k ?? big) - (b.k ?? big) || a.b[4] - b.b[4]);
  else if (sort === "uma") items.sort((a, b) => +a.r.umaban - +b.r.umaban);
  else if (pre) items.sort((a, b) => (num(a.r["枠順時_順位"]) ?? big) - (num(b.r["枠順時_順位"]) ?? big));
  if (dir === -1) {   // 逆の順。結果の無い馬は逆にしても下のまま
    const none = sort === "res" ? items.filter(o => o.k == null) : sort === "ninki" || sort === "odds" ? items.filter(o => o.o == null) : [];
    const rest = items.filter(o => !none.includes(o)).reverse();
    items.splice(0, items.length, ...rest, ...none);
  }
  // 並べ替えは列の見出しを押す(2026-11-22 ユーザーの指示「行のタイトルを押したらソートされる方式にして」)
  const sb = (k, l, tip) => `<span class="vizSort${sort === k ? " on" : ""}" data-k="${k}" title="${tip}で並べる">${l}${sort === k ? (dir === 1 ? " ▲" : " ▼") : ""}</span>`;
  let h = `<div class="card day-fold viz-card" data-pop="ビジュアライズ予想"><h3>ビジュアライズ予想<button class="help" data-help="viz" title="ビジュアライズ予想の各項目の説明">？</button>${updTag(["予想"], rid)}</h3>` +
    `<div class="calc" style="margin-bottom:6px;gap:10px">` +
    favBox + (secs ? `<span class="tabs" style="margin:0"><button class="vizAxis on" data-v="rank">着順</button><button class="vizAxis" data-v="sec" title="走破タイムの予想と幅（予想の勝ちタイムを 0 にそろえる）">走破タイム</button></span>` : "") + (hasPreV ? `<label title="馬体重が出る前(枠順確定の時点)の予想の勝率で描く"><input type="checkbox" id="vizPre" ${pre ? "checked" : ""}> 馬体重確定前の予想</label>` : "") +
    `<span class="muted" style="font-size:12px">列の見出し(馬番・人気・単勝・予想着順・結果)を押すと並べ替え</span>` +
    `<button class="nkMarksBtn" title="このページの印を netkeiba のこのレースに転記する(確認のダイアログが出る。使い方は右の ？)">netkeiba に印を転記</button><button class="help nkHelpBtn" title="netkeiba への印の転記の使い方(ブックマークの登録)">？</button>${nkSentTag(rid)}</div>` +
    `<div class="viz"><div class="viz-row viz-axis"><div class="viz-mark muted">印</div><div class="viz-name">${sb("uma", "馬番・馬名", "馬番")}</div><div class="viz-jk muted">騎手</div><div class="viz-n">${sb("ninki", "人気", "人気")}</div><div class="viz-n">${sb("odds", "単勝", "単勝オッズ")}</div><div class="viz-n">${sb("pred", "予想着順", "予想着順")}</div><div class="viz-n">${sb("res", "結果", "結果")}</div><div class="viz-track">` +
    gridTicks.map(t => `<span class="viz-tick" style="left:${x(t)}">${ticks.includes(t) ? `${t}着` : t}</span>`).join("") + `</div><div></div></div>`;
  for (const { r, b, k, o, nk } of items) {
    const [lo, hi, p10, p90, mean] = b, inB = k != null && k >= lo && k <= hi;
    h += `<div class="viz-row" title="${esc(r.horse_name)}: 着順の見込み ${bandStr(b)}(80% の範囲 ${p10}〜${p90}、平均 ${mean.toFixed(1)}着)${k != null ? `・結果 ${k}着` : ""}">` +
      `<div class="viz-mark">${markSelect(rid, r.umaban)}</div><div class="viz-name">${umaBadge(r.umaban, rid, rows)} ${esc(r.horse_name)}</div><div class="viz-jk">${jkLink(rid, r)}</div>` +
      `<div class="viz-n">${nk ?? `<span class="dim">-</span>`}</div><div class="viz-n">${o != null ? fix(o) : `<span class="dim">-</span>`}</div><div class="viz-n">${num(r[pre ? "枠順時_順位" : "平均_順位"]) ?? "-"}${cdot(r, "予想")}</div>` +
      `<div class="viz-n">${k != null ? `<b class="${inB ? "hi" : ""}">${k}</b>` : `<span class="dim">-</span>`}</div><div class="viz-track">` +
      gridTicks.map(t => `<span class="viz-grid" style="left:${x(t)}"></span>`).join("") +
      `<span class="viz-w" style="left:${x(p10)};width:calc(${x(p90)} - ${x(p10)})"></span>` +
      `<span class="viz-b" style="left:calc(${x(lo)} - 6px);width:calc(${x(hi)} - ${x(lo)} + 12px)"></span>` +
      `<span class="viz-dot" style="left:${x(mean)}"></span>` +
      (k != null && k >= 1 && k <= n ? `<span class="viz-res${inB ? " in" : ""}" style="left:${x(k)}" title="結果 ${k}着"></span>` : "") +
      `</div><div class="viz-txt">${bandStr(b)}</div></div>`;
  }
  return h + `</div><div class="note">${pre ? "馬体重確定前(枠順確定の時点)" : "今"}の平均の勝率から、勝率の高い馬から順に残りの馬の勝率の比で着順を決めるくり返しで作った着順の分布。` +
    `「予想着順」は予想の順位(勝率の順)、「結果」は実際の着順。太い帯は実際の着順が半々で入る範囲(表の「着順の見込み」)、細い線は 80% の範囲、点は平均の着順。` +
    `結果が出たレースは、実際の着順を黄色の ◆ で出す。帯が短いほど予想がはっきりしている。モデルの勝率だけから作った見込みで、当たり方はまだ確かめていない。</div></div>`;
}
function renderVizSec(rid, rows, secs, favBox) {
  // 走破タイムの版(U69。2026-11-28 ユーザーの指示「着順と同じように騎手・人気・単勝」「予想走破タイムの列」
  // 「グラフの0秒を予想走破タイム(予想の勝ちタイム)にし、結果はそれを基に点を打つ」)。
  // 横の軸 = 予想の勝ちタイム(そのレースで一番速い予想)からの秒。点 = その馬の予想、帯 = 20〜80% の幅、◆ = 実際の走破タイム − 予想の勝ちタイム
  const n = rows.length;
  // 馬体重確定前の版(11/28 ユーザーの指示)。チェックは着順の版と共通(state.vizPre)
  const preT = state.timesPre?.get(rid), usePre = !!(preT && state.vizPre);
  if (usePre) secs = preT;
  const any = [...secs.values()][0] || {};
  const hasT = any.t != null;
  const t0 = hasT ? Math.min(...[...secs.values()].map(v => v.t).filter(v => v != null)) : null;   // 予想の勝ちタイム
  const resRows = state.results.get(rid) || [];
  const win = resRows.find(x => num(x["着順"]) === 1);
  const resOf = u => {
    const x = resRows.find(y => String(+y["馬番"]) === u);
    if (!x) return null;
    if (hasT) { const a = parseRunTime(x["走破タイム"]); return a == null ? null : a - t0; }
    return num(x["着順"]) === 1 ? 0 : num(x["タイム差"]);   // 予想タイムが無いときは 1着からの秒差
  };
  // 11/28 ユーザーの指示「順位のように 50% の範囲を帯、50〜80% を線」。予想は 20・50・80% の分位なので、
  // 片側ずつ正規分布の比(25%: 0.674/0.842、10%: 1.282/0.842)で 25〜75%・10〜90% に広げる(近似)
  const K50 = 0.6745 / 0.8416, K80 = 1.2816 / 0.8416;
  const items = rows.map(r => { const u = String(+r.umaban), v0 = secs.get(u); if (!v0 || v0.s == null) return null;
    const v = { ...v0 };
    if (v.lo != null && v.hi != null) { const dl = Math.max(v.s - v.lo, 0), dh = Math.max(v.hi - v.s, 0);
      v.b1 = v.s - dl * K50; v.b2 = v.s + dh * K50; v.w1 = v.s - dl * K80; v.w2 = v.s + dh * K80; }
    return { r, v, k: resOf(u), o: getOdds(rid, r.umaban, r) }; }).filter(Boolean);
  const anyRes = items.some(it => it.k != null);   // 11/28 ユーザーの指示: 結果が出ていないときは結果の列ごと出さない
  const oddsSorted = items.map(o => o.o).filter(v => v != null && v > 0).sort((a, b) => a - b);
  for (const o of items) o.nk = o.o != null && o.o > 0 ? oddsSorted.indexOf(o.o) + 1 : null;
  const sort = ["uma", "res", "ninki", "odds", "prank"].includes(state.vizSort) ? state.vizSort : "pred";
  const dir = state.vizDir === -1 ? -1 : 1;
  const prk = r => num(r[usePre ? "枠順時_順位" : "平均_順位"]);   // 予想着順(着順の版と同じ値。2026-12-13 ユーザーの指示「予想タイムの左に予想着順の列」)
  const val = o => sort === "uma" ? +o.r.umaban : sort === "res" ? o.k : sort === "ninki" ? o.nk : sort === "odds" ? o.o : sort === "prank" ? prk(o.r) : o.v.s;
  items.sort((a, b) => val(a) == null ? (val(b) == null ? +a.r.umaban - +b.r.umaban : 1) :
    val(b) == null ? -1 : dir * (val(a) - val(b)) || +a.r.umaban - +b.r.umaban);
  const sb = (k, label, tip) => `<span class="vizSort${sort === k ? " on" : ""}" data-k="${k}" title="${tip}で並べる">${label}${sort === k ? (dir === 1 ? " ▲" : " ▼") : ""}</span>`;
  // 軸の範囲: 予想の幅と結果がおさまるように(はみ出す結果は端に寄せる)。0.5秒刻みに丸める
  const vals = items.flatMap(o => [o.v.w1, o.v.w2, o.k].filter(v => v != null));
  const lo = Math.floor(Math.min(-0.5, ...vals.filter(v => v > -3)) * 2) / 2, hi = Math.ceil(Math.min(Math.max(1, ...vals), 6) * 2) / 2;
  const x = v => ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo) * 96 + 2).toFixed(2) + "%";
  const step = hi - lo > 4 ? 1 : 0.5, ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(1));
  const lab = v => v === 0 ? (hasT ? clock(t0) : "0秒") : `${v > 0 ? "+" : ""}${v}秒`;
  const tm = v => v == null ? "-" : hasT ? clock(t0 + v) : `${v.toFixed(2)}秒`;
  let h = `<div class="card day-fold viz-card" data-pop="ビジュアライズ予想"><h3>ビジュアライズ予想<button class="help" data-help="viz" title="ビジュアライズ予想の各項目の説明">？</button>${updTag(["予想", "タイム"], rid)}</h3>` +
    `<div class="calc" style="margin-bottom:6px;gap:10px">${favBox}<span class="tabs" style="margin:0"><button class="vizAxis" data-v="rank">着順</button><button class="vizAxis on" data-v="sec">走破タイム</button></span>` +
    (preT ? `<label title="馬体重が出る前の特徴量で予想した走破タイムで描く"><input type="checkbox" id="vizPre" ${usePre ? "checked" : ""}> 馬体重確定前の予想</label>` : "") +
    `<span class="muted" style="font-size:12px">列の見出し(馬番・人気・単勝・予想着順・予想タイム・結果)を押すと並べ替え</span></div>` +
    `<div class="viz vizt${anyRes ? "" : " nores"}"><div class="viz-row viz-axis"><div class="viz-mark muted">印</div><div class="viz-name">${sb("uma", "馬番・馬名", "馬番")}</div><div class="viz-jk muted">騎手</div>` +
    `<div class="viz-n">${sb("ninki", "人気", "人気")}</div><div class="viz-n">${sb("odds", "単勝", "単勝オッズ")}</div><div class="viz-n">${sb("prank", "予想着順", "予想着順")}</div><div class="viz-n">${sb("pred", "予想", "予想タイム")}</div>${anyRes ? `<div class="viz-n">${sb("res", "結果", "実際の走破タイム")}</div>` : ""}<div class="viz-track">` +
    ticks.map(t => `<span class="viz-tick" style="left:${x(t)}${t === 0 ? ";font-weight:700;color:var(--text)" : ""}">${lab(t)}</span>`).join("") + `</div><div></div></div>`;
  for (const { r, v, k, o, nk } of items) {
    const inB = k != null && v.b1 != null && k >= v.b1 - 1e-9 && k <= v.b2 + 1e-9;
    h += `<div class="viz-row" title="${esc(r.horse_name)}: 予想 ${tm(v.s)}(50% ${tm(v.b1)}〜${tm(v.b2)}・80% ${tm(v.w1)}〜${tm(v.w2)})${k != null ? `・結果 ${tm(k)}` : ""}">` +
      `<div class="viz-mark">${markSelect(rid, r.umaban)}</div><div class="viz-name">${umaBadge(r.umaban, rid, rows)} ${esc(r.horse_name)}</div><div class="viz-jk">${jkLink(rid, r)}</div>` +
      `<div class="viz-n">${nk ?? `<span class="dim">-</span>`}</div><div class="viz-n">${o != null ? fix(o) : `<span class="dim">-</span>`}</div>` +
      `<div class="viz-n">${prk(r) ?? `<span class="dim">-</span>`}${cdot(r, "予想")}</div><div class="viz-n">${tm(v.s)}</div>${anyRes ? `<div class="viz-n">${k != null ? `<b class="${inB ? "hi" : ""}">${tm(k)}</b>` : `<span class="dim">-</span>`}</div>` : ""}<div class="viz-track">` +
      ticks.map(t => `<span class="viz-grid" style="left:${x(t)}${t === 0 ? ";opacity:.9;border-left-style:solid" : ""}"></span>`).join("") +
      (v.b1 != null ? `<span class="viz-w" style="left:${x(v.w1)};width:calc(${x(v.w2)} - ${x(v.w1)})"></span><span class="viz-b" style="left:calc(${x(v.b1)} - 6px);width:calc(${x(v.b2)} - ${x(v.b1)} + 12px)"></span>` : "") +
      `<span class="viz-dot" style="left:${x(v.s)}"></span>` + (k != null ? `<span class="viz-res${inB ? " in" : ""}" style="left:${x(k)}" title="結果 ${tm(k)}"></span>` : "") +
      `</div><div class="viz-txt">${v.b1 != null ? `${v.b1.toFixed(1)}〜${v.b2.toFixed(1)}` : ""}</div></div>`;
  }
  return h + `</div><div class="note">走破タイムの予想（LightGBM の分位回帰で 1着からの秒差の 20%・50%・80% を予想し、勝ちタイムの予想に足したもの）。` +
    `横の軸の 0 は、このレースの予想の勝ちタイム${hasT ? `(${clock(t0)})` : ""}で、右へいくほど遅い。点は予想、太い帯は半々(50%)で入る範囲、細い線は 80% の範囲(モデルの 20・50・80% の予想から正規分布の比で広げた近似)、◆ は実際の走破タイム(結果が出たら。帯の中なら緑)。` +
    `右端の数字は 50% の帯(予想の勝ちタイムからの秒)。2023年で確かめると、モデルの 20〜80% の幅に実際が入った割合は 56%(狙いの 60% より少し狭い)ので、帯・線も少し狭めに出ている見込み。勝ちタイムの予想のぶれはまだ幅に入っていない。予想(勝率)には使っていない。<br>` +
    `<b>着順の版と並びが違うことがある理由</b>: ①別のモデル(着順の版は6本のモデルの平均勝率、こちらは走破タイム用のモデル1本で、馬のレーティングは入っていない)、` +
    `②予想するものが違う(着順の版は「1着になる確率」、こちらは「ふつうに走ったときのタイム」。ぶれの大きい馬は勝率では上でも、真ん中のタイムでは下になりやすい)、` +
    `③隣の馬との差が 0.1秒未満のことが多く、わずかな差で入れ替わる。${usePre ? "今は馬体重が出る前の版。" : ""}</div></div>`;
}
function vizHelpHTML() {
  return `<p>1頭1行で、その馬が実際に何着くらいに来そうかの見込みを横向きの図で出す。横の軸は着順で、左が1着、右が最下位。</p>` +
    `<h3>図の見方</h3><table>` +
    `<tr><th>太い帯</th><td>着順の見込み。実際の着順が半々(50%)の確率でこの範囲に入る見込み。右端の「1〜4」などの数字と、出走馬の表の「着順の見込み」と同じ。帯が短いほど予想がはっきりしていて、長いほどどこに来てもおかしくない。</td></tr>` +
    `<tr><th>細い線</th><td>80% の確率で入る範囲(広めに見たとき)。</td></tr>` +
    `<tr><th>丸い点</th><td>平均の着順(下の「作り方」のくり返しで出た着順の平均)。行にのせると数字でも出る。</td></tr>` +
    `<tr><th>◆</th><td>結果が出たレースの実際の着順(黄色)。</td></tr></table>` +
    `<h3>列</h3><table>` +
    `<tr><th>予想着順</th><td>予想の順位(6モデルの平均の勝率が高い順)。出走馬の表の「予」の列と同じ。</td></tr>` +
    `<tr><th>結果</th><td>実際の着順(結果が出たレースだけ)。着順の見込みの帯の中なら緑の字。</td></tr></table>` +
    `<h3>並び</h3><table>` +
    `<tr><th>人気・単勝</th><td>単勝オッズと、その低い順の人気(出走馬の表と同じオッズ。発走前は今のオッズ、終わったレースは確定オッズ)。</td></tr>` +
    `<tr><th>並べ替え</th><td>列の見出し(馬番・馬名、人気、単勝、予想着順、結果)を押すと、その順に並ぶ。同じ見出しをもう一度押すと逆の順(▲ 小さい順・▼ 大きい順)。最初は予想着順の小さい順。</td></tr>` +
    `<tr><th>印</th><td>左端の「印」の列で印(◎ 〇 ▲ △ ★ ✓ 消)を付けられる。出走馬の表の印と共通で、どちらで付けても両方に出る。</td></tr>` +
    `<tr><th>予想着順</th><td>予想の順位(6モデルの平均の勝率が高い順)。横の印は確度(○ ◔ ◑ ◕ ● の5段階で、●ほど当たりやすい。出走馬の表の馬名の横と同じ)。</td></tr>` +
    `<tr><th>結果</th><td>実際の着順の順(結果の無い馬は下)。</td></tr>` +
    `<tr><th>馬番</th><td>馬番の順。</td></tr></table>` +
    `<h3>馬体重確定前の予想</h3><p>✓を入れると、馬体重が出る前(枠順確定の時点)の予想の勝率で描き直す。馬体重や当日の馬場傾向で見込みがどう変わったかを比べられる。枠順確定の時点の値が無いレースでは出ない。</p>` +
    `<h3>作り方</h3><p>そのレースの全頭の勝率から、勝率の高い馬から順に、残った馬の勝率の比で次の着順を決める(1着を決めたら、残りの馬で2着を決める…)。` +
    `これを4000回くり返して、馬ごとに何着が何回出たかを数え、着順の分布を作る。乱数は毎回同じなので、開き直しても同じ値になる。` +
    `「得意モデルのみの予想を表示」に✓があるときは、得意モデルだけの平均の勝率から作る。</p>` +
    `<p class="muted">モデルの勝率だけから作った見込みで、実際にこの割合で帯の中に入るかは、まだ確かめていない。予想 CSV は変えず、ビューアの中だけで計算している。</p>`;
}
function bandStr(b) { return b && b[0] != null ? (b[0] === b[1] ? `${b[0]}` : `${b[0]}〜${b[1]}`) : "-"; }
function detail(r, ms) {
  const rankMv = m => { const a = num(r[preCol(`${m}_順位`)]), b = num(r[`${m}_順位`]); return changeView() && a != null && b != null ? moveMark(a - b) : ""; };   // ↑ は順位が上がった
  let t = `<div class="grid2"><div class="scroll"><table><tr><th>モデル</th><th class="n">順位</th><th class="n" title="そのモデルの全頭の勝率から作った着順の分布の、真ん中の半分(25%〜75%)の範囲。実際の着順が半々でこの範囲に入る見込み">着順の見込み</th><th class="n">勝率</th><th class="n">2着内</th><th class="n">3着内</th></tr>`;
  const bandTxt = m => bandStr(rankBand(r.race_id, m, r.umaban));
  for (const m of ms) t += `<tr><td>${esc(m)}</td><td class="n">${esc(r[`${m}_順位`])}${rankMv(m)}</td><td class="n">${bandTxt(m)}</td>` +
    `<td class="n">${pct(num(r[`${m}_勝率`]))}${pctMove(r, `${m}_勝率`)}</td>` +
    `<td class="n">${pct(num(r[`${m}_2着内`]))}${pctMove(r, `${m}_2着内`)}</td><td class="n">${pct(num(r[`${m}_3着内`]))}${pctMove(r, `${m}_3着内`)}</td></tr>`;
  t += `</table></div><dl class="kv">`;
  // 項目 → どの確度を付けるか(勝率のばらつき・順位の幅は、それ自体が予想の確度の目安)
  t += `<dt>妥当オッズ(単勝)</dt><dd>${fix(num(r["妥当オッズ_単勝"]))}${colMove(r, "妥当オッズ_単勝", 1, true)}<span class="dim">(6モデルで ${fairRange(r, ms, "勝率")})</span>${cdot(r, "予想")}</dd>`;
  t += `<dt>妥当オッズ(複勝)</dt><dd>${fix(num(r["妥当オッズ_複勝"]))}${colMove(r, "妥当オッズ_複勝", 1, true)}<span class="dim">(6モデルで ${fairRange(r, ms, "3着内")})</span>${cdot(r, "予想")}</dd>`;
  const extra = [["1着の確率", "予想"], ["2着の確率", "予想"], ["3着の確率", "予想"], ["4着の確率", "予想"], ["5着の確率", "予想"],
    ["勝率のばらつき", "目安"], ["順位の幅", "目安"], ["位置取り(近5走、0=前・1=後ろ)", "脚質"], ["前に行く順位", "脚質"],
    ["前半の速さの順位", "前半の速さ"]];
  for (const [c, k] of extra) if (c in r && r[c] !== "") {
    const mark = k === "目安" ? ` <span class="dim" title="6モデルの意見の割れ具合。小さいほど予想の確度が高い">(確度の目安)</span>` : cdot(r, k);
    // 変化: 確率はポイント差、ばらつき・順位の幅・順位は小さいほど緑、位置取りは数字の増減
    const mv = c.endsWith("確率") ? pctMove(r, c) : c === "勝率のばらつき" ? colMove(r, c, 4, true)
      : c.endsWith("順位") || c === "順位の幅" ? colMove(r, c, 1, true) : colMove(r, c, 3);
    t += `<dt>${esc(c)}</dt><dd>${c.endsWith("確率") ? pct(num(r[c])) : esc(r[c])}${mv}${mark}</dd>`;
  }
  if (r["根拠_上げた"]) t += `<dt>根拠(上げた)</dt><dd>${reasonText(r["根拠_上げた"])}${cdot(r, "予想")}</dd>`;
  if (r["根拠_下げた"]) t += `<dt>根拠(下げた)</dt><dd>${reasonText(r["根拠_下げた"])}${cdot(r, "予想")}</dd>`;
  return t + `</dl>${changeView() ? preDiffList(r) : ""}<div class="note">根拠のかっこ内は、その項目でこの馬の点数が同じレースの平均より上がった・下がった分(説明用の LightGBM の点数)。` +
    `点数の差 d は、勝つ見込みを約 e<sup>d</sup> 倍にする(+0.5 で約1.6倍、+0.2 で約1.2倍、−0.1 で約0.9倍)。</div></div>`;
}

// ---------- 推奨買い目と、入れた予算での資金配分 ----------
const BUDGET_TIERS = [[500, "〜500円"], [1000, "600〜1000円"], [3000, "1100〜3000円"], [5000, "3100〜5000円"], [Infinity, "5100円以上"]];
function savedBudget() { try { return num(localStorage.getItem("keiba-viewer:budget")); } catch (e) { return state.budget ?? null; } }
function saveBudget(v) { state.budget = v; try { localStorage.setItem("keiba-viewer:budget", v ?? ""); } catch (e) {} }
// このレースだけの手入力の予算(日別ページの資金配分案から送ったもの)。あれば共通の手入力より先に使う
function raceBudgetOf(rid) {
  if (!state.raceBudget) state.raceBudget = {};
  if (!(rid in state.raceBudget)) {
    let v = null;
    try { v = num(localStorage.getItem(`keiba-viewer:budget:${rid}`)); } catch (e) {}
    state.raceBudget[rid] = v || null;
  }
  return state.raceBudget[rid];
}
function saveRaceBudget(rid, v) {
  if (!state.raceBudget) state.raceBudget = {};
  state.raceBudget[rid] = v || null;
  try { if (v) localStorage.setItem(`keiba-viewer:budget:${rid}`, v); else localStorage.removeItem(`keiba-viewer:budget:${rid}`); } catch (e) {}
}
function savedMode() { try { return localStorage.getItem("keiba-viewer:alloc") || "均等"; } catch (e) { return state.alloc || "均等"; } }
function saveMode(v) { state.alloc = v; try { localStorage.setItem("keiba-viewer:alloc", v); } catch (e) {} }

function activeRows(rows) { return rows.filter(r => num(r["オッズで取消"]) !== 1); }
function paidThird(rid) {
  const third = (state.results?.get(rid) || []).filter(r => num(r["着順"]) === 3).map(r => num(r["馬番"]));
  return third.length > 0 && (state.pays?.get(rid) || []).some(r => r["券種"] === "複勝" && r["精算区分"] !== "返還" && num(r["払戻金"]) > 0 && third.includes(num(r["組み合わせ"])));
}
function placeCount(rows) {
  const active = activeRows(rows), values = active.map(r => num(r["複勝着払キー"]));
  if (!active.length) return null;
  // 着払の列が無い前の日は頭数から。発売のあとの取消で7頭以下になったレースは3着まで払うので、3着の馬に払戻があれば3着まで(通期の集計と同じ。12/29 Codex Rv 3)
  if (active.every(r => !("複勝着払キー" in r))) return paidThird(active[0].race_id) ? 3 : active.length < 5 ? 0 : active.length < 8 ? 2 : 3;
  if (active.some(r => !("複勝着払キー" in r)) || values.some(v => v == null || ![0, 2, 3].includes(v) || v !== values[0])) return null;
  return values[0];
}
function raceBlocked(rid) {
  const rows = state.races.get(rid);
  return !!rows?.length && (activeRows(rows).length !== rows.length || !probabilityReady(rows) || placeCount(rows) == null);
}
// 取消などで資金配分案・見送り推奨の対象から外した理由(12/24 改善案 A2。前は何も言わずに外していた)
function raceBlockReason(rid) {
  const rows = state.races.get(rid) || [];
  if (!rows.length) return "";
  const act = new Set(activeRows(rows).map(r => String(r.umaban)));
  const off = rows.filter(r => !act.has(String(r.umaban))).map(r => num(r.umaban));
  if (off.length) return `${off.join("・")}番が取消・除外`;
  if (!probabilityReady(rows)) return "予想の値・補正係数がそろっていない";
  if (placeCount(rows) == null) return "複勝の発売条件が分からない";
  return "";
}
function blockedNote(rids, raceLink, what) {
  return rids.length ? `<div class="note">取消などで${what}の対象から外したレース: ${rids.map(rid => `${raceLink(rid)}(${esc(raceBlockReason(rid))})`).join("、")}。` +
    `個別レースのページで推奨買い目を確かめる(取消の馬を除いた買い目が出る)。</div>` : "";
}
// 買い方の「1」「2」がどの順位か(12/24 改善案 A1)。推奨表は 12/22 から、1100円以上の区分を2着内の確率の順位で選ぶ
// (予想 CSV に 平均_2着内 があるとき。raceday の plan_for_race と同じ)。それより前の日・〜1000円・列が無い日は勝率の順位
function rankBasis(rid, tier) {
  const k = BUDGET_TIERS.findIndex(([, n]) => n === tier);
  const rows = state.races.get(rid) || [];
  return k >= 2 && String(rid).slice(0, 8) >= "20261222" && rows.some(r => num(r["平均_2着内"]) != null) ? "2着内の確率の順位" : "勝率の順位";
}
function ticketEligible(rows, ticket) {
  return !ticketExclusion(rows, ticket);
}
function ticketExclusion(rows, ticket) {
  if (!rows?.length) return "出走馬未確認";
  const spec = CALC_KINDS[ticket.kind], t = ticket.t;
  if (!spec || !Array.isArray(t) || t.length !== spec[0] || new Set(t.map(String)).size !== t.length) return "買い目不正";
  if (ticket.kind === "複勝" && placeCount(rows) === 0) return "複勝発売無し";
  const valid = new Set(activeRows(rows).map(r => String(r.umaban)));
  if (!t.every(u => valid.has(String(u)))) return "取消扱い";
  if (ticket.kind === "複勝" && placeCount(rows) == null) return "発売条件未確認";
  return "";
}
function harville(raceRows) {
  // 予想に使うモデルの平均の勝率から、着順の上位3頭の並びごとの確率(補正つきの Harville の式)。
  // 1着は勝率の比、2着は残りの馬の 勝率^λ2 の比、3着は 勝率^λ3 の比。λ は予想 CSV の「着順の補正_2着・3着」
  // (2026-11-13 からの予想。それより前の予想には列が無いので λ=1 = もとの Harville の式)
  if (!probabilityReady(raceRows)) return [];
  const {l2, l3} = raceFactors(raceRows);
  const horses = activeRows(raceRows).map(r => [String(r.umaban), Math.max(num(r["平均_勝率"]) || 0, 1e-12)]);
  const total = horses.reduce((a, [, p]) => a + p, 0) || 1;
  const q = horses.map(([u, p]) => [u, p / total, Math.pow(p / total, l2), Math.pow(p / total, l3)]);
  if (q.length === 1) return [[q[0][0], null, null, 1]];
  if (q.length === 2) return q.map(([a, p], i) => [a, q[1 - i][0], null, p]);
  // U86①(12/16〜): 2・3着の比を、勝った馬(3着は1・2着の馬)の脚質で変える。2着 ∝ q^λ2·exp(b1·s勝·s + b2·s)、
  // 3着 ∝ q^λ3·exp(c1·(s勝+s2着)/2·s + c2·s)。s は「前に行く度合い」をレースの中で平均0にした値(欠損は 0)。
  // 係数の列(脚質の補正_…)が無い予想は λ だけの形(b・c = 0)
  const co = ["脚質の補正_2着の組", "脚質の補正_2着の前", "脚質の補正_3着の組", "脚質の補正_3着の前"].map(k => num(raceRows[0]?.[k]));
  const useStyle = co.every(v => v != null && Number.isFinite(v));
  const [b1, b2, c1, c2] = useStyle ? co : [0, 0, 0, 0];
  const raw = activeRows(raceRows).map(r => num(r["前に行く度合い"]));
  const known = raw.filter(v => v != null && Number.isFinite(v));
  const mean = known.length ? known.reduce((a, v) => a + v, 0) / known.length : 0;
  const st = q.map((_, i) => useStyle && raw[i] != null && Number.isFinite(raw[i]) ? raw[i] - mean : 0);
  const out = [];
  q.forEach(([a, pa], i) => {
    const w2 = q.map((x, j) => j === i ? 0 : x[2] * Math.exp(b1 * st[i] * st[j] + b2 * st[j]));
    const d2 = w2.reduce((s, v) => s + v, 0);
    if (!(d2 > 0)) return;
    q.forEach(([b], j) => {
      if (j === i) return;
      const sab = (st[i] + st[j]) / 2;
      const w3 = q.map((x, k) => k === i || k === j ? 0 : x[3] * Math.exp(c1 * sab * st[k] + c2 * st[k]));
      const d3 = w3.reduce((s, v) => s + v, 0);
      if (!(d3 > 0)) return;
      q.forEach(([c], k) => { if (k !== i && k !== j) out.push([a, b, c, pa * w2[j] / d2 * w3[k] / d3]); });
    });
  });
  return out;
}
function planTickets(parts, rows) {
  const out = [];
  const places = placeCount(rows);
  const scratched = new Set(rows.filter(r => num(r["オッズで取消"]) === 1).map(r => String(r.umaban)));
  for (const x of parts) {
    if (x["券種"] === "複勝" && !places) continue;
    const odds = (x["買い目のオッズ"] || "").split(" / ");
    (x["買い目"] || "").split(" / ").forEach((ticket, i) => {
      if (!/^\d+(?:[-→]\d+)*$/.test(ticket)) return;
      const t = ticket.split(/[-→]/);
      if (!t.some(u => scratched.has(u))) out.push({ kind: x["券種"], t, csvOdds: num(odds[i]) });
    });
  }
  return out;
}
// 買い目のうち1点以上が当たる確率。同時に当たる分は重ねて数えない(tri = harville の並びごとの確率)
function anyHitProb(tri, tickets, places) {
  return tri.reduce((s, y) => s + (tickets.some(x => hits(x.kind, x.t, y, places)) ? y[3] : 0), 0);
}
function hits(kind, t, [a, b, c], places) {
  // 着順 a-b-c(3着まで)で、買い目 t(馬番の配列)が当たるか
  const top2 = [a, b], top3 = [a, b, c];
  switch (kind) {
    case "単勝": return t[0] === a;
    case "複勝": return top3.slice(0, places).includes(t[0]);
    case "ワイド": return t.every(x => top3.includes(x));
    case "馬連": return t.every(x => top2.includes(x));
    case "馬単": return t[0] === a && t[1] === b;
    case "3連複": return t.every(x => top3.includes(x));
    case "3連単": return t[0] === a && t[1] === b && t[2] === c;
  }
  return false;
}
function allocWeights(mode, probs, odds) {
  // 配分の重み。均等: 同じ。確率比例: 確率。払戻均等化: 1 ÷ オッズ(当たればどれでも払戻がほぼ同じ。オッズが無ければ妥当オッズ)。
  // 期待値追求型: 期待値(確率 × オッズ)が 1 を超える分(1 を超える買い目が無ければ期待値そのもの)。オッズの無い買い目は買わない
  return probs.map((p, i) => {
    const o = odds[i];
    if (mode === "均等") return 1;
    if (mode === "確率比例") return p;
    if (mode === "払戻均等化") return o ? 1 / o : p;
    return o ? p * o : 0;
  }).map((w, i, ws) => {
    if (mode !== "期待値追求型") return w;
    const anyEdge = ws.some(x => x > 1);
    return anyEdge ? Math.max(0, w - 1) : w;
  });
}
function allocate(budget, probs, mode, odds = []) {
  // 100円単位の配分。重みの大きい買い目から1点100円ずつ置き(予算が点数に足りなければ重みの小さい買い目は外す)、残りを重みで分ける。
  // 均等は残りを同じだけ、余りは確率の高い順に100円ずつ。重みが0の買い目(期待値追求型でオッズが無い・期待値が低い)は買わない
  const n = probs.length, units = Math.floor(budget / 100);
  const w = allocWeights(mode, probs, odds);
  const key = mode === "均等" ? probs : w;
  const order = key.map((v, i) => [v, i]).filter(([v]) => mode === "均等" || v > 0).sort((x, y) => y[0] - x[0]).map(([, i]) => i);
  const amt = new Array(n).fill(0);
  const use = order.slice(0, Math.min(order.length, units));
  if (!use.length) return amt;
  let left = units - use.length;
  use.forEach(i => amt[i] = 1);
  if (mode === "均等") {
    const each = Math.floor(left / use.length);
    use.forEach(i => amt[i] += each); left -= each * use.length;
  } else {
    // 1点100円を置いたあとの残りを、重みに合わせて足す(払戻均等化は 金額 ∝ 重み になるように全体で合わせる)
    const ws = use.reduce((s, i) => s + w[i], 0) || 1;
    const target = use.map(i => [i, units * w[i] / ws - 1]);
    const plus = target.map(([i, v]) => [i, Math.max(0, v)]);
    const sum = plus.reduce((s, [, v]) => s + v, 0) || 1;
    const share = plus.map(([i, v]) => [i, left * v / sum]);
    share.forEach(([i, v]) => amt[i] += Math.floor(v));
    left -= share.reduce((s, [, v]) => s + Math.floor(v), 0);
    share.sort((x, y) => (y[1] % 1) - (x[1] % 1));
    for (const [i] of share) { if (left <= 0) break; amt[i]++; left--; }
  }
  for (const i of use) { if (left <= 0) break; amt[i]++; left--; }
  return amt.map(u => u * 100);
}

function planSel() {
  const ok = v => v === "manual" || FUND_MODES.some(([k]) => k === v) ? v : "manual";
  try { return ok(localStorage.getItem("keiba-viewer:planSel")); } catch (e) { return ok(state.planSel); }
}
// O3(12/24): 推奨買い目の「設定」(選び方・種類・配分)を開いているか。既定はたたむ。このブラウザに覚える
function planSetOpen() { try { return localStorage.getItem("keiba-viewer:planSetOpen") === "1"; } catch (e) { return !!state.planSetOpen; } }
function planSetSummary(psel, pmode, pgroup, mode, budget) {
  const sel = psel === "manual" ? "手動" + (pmode ? "・" + ({ "おすすめ": "おすすめ(1券種)", "組み合わせ": "券種を組み合わせ" }[pmode] || pmode) : "") + (pmode === "券種別" && pgroup ? "・" + pgroup : "")
    : (FUND_MODES.find(([k]) => k === psel)?.[1] || psel);
  return `選び方: ${sel}・配分: ${budget ? mode : "区分の金額で均等"}`;
}
function renderPlan(rid) {
  if (state.planTickets) state.planTickets[rid] = [];
  const allPlans = state.plans.get(rid);
  const all = allPlans?.filter(x => !(x["券種"] === "複勝" && placeCount(state.races.get(rid) || []) === 0));
  if (!all) return state.plans.size ? "" : `<div class="card muted">推奨買い目は、<code>推奨買い目</code> フォルダの CSV も落とすと出ます。</div>`;
  if (!all.length) return `<div class="card">発売中の券種の推奨買い目はありません。</div>`;
  // 推奨の種類(おすすめ・組み合わせ・券種別)。古い CSV(種類の列なし)は「おすすめ」だけ
  const kindOfRow = x => x["種類"] || "おすすめ";
  const modes = ["おすすめ", "組み合わせ", "券種別"].filter(m => all.some(x => kindOfRow(x) === m));
  const pmode = modes.includes(state.planMode) ? state.planMode : modes[0];
  const inMode = all.filter(x => kindOfRow(x) === pmode);
  const groups = [...new Set(inMode.map(x => x["分け"] || pmode))];     // 券種別のときは券種
  const pgroup = groups.includes(state.planGroup) ? state.planGroup : groups[0];
  const rowsG = inMode.filter(x => (x["分け"] || pmode) === pgroup);
  const tiers = [...new Set(rowsG.map(x => x["予算"]))];
  const own = raceBudgetOf(rid);
  const budget = own ?? savedBudget(), mode = savedMode();
  let tierName = budget ? BUDGET_TIERS.find(([lim]) => budget <= lim)[1] : null;
  if (own) {
    // 資金配分案から送った額: 日別ページと同じく、点数 × 100円 が額を超えるなら収まる下の区分にする
    const pts = t => rowsG.filter(x => x["予算"] === t).reduce((a, x) => a + (num(x["点数"]) || 0), 0);
    const skipT = t => all.some(x => x["予算"] === t && x["券種"] === "見送り");   // U98(券種別には見送りの行が無いので、レースの全部の行で見る)
    for (let k = skipT(tierName) ? -1 : BUDGET_TIERS.findIndex(([, n]) => n === tierName); k >= 0; k--) {
      const t = BUDGET_TIERS[k][1];
      if (tiers.includes(t) && pts(t) > 0 && pts(t) * 100 <= own) { tierName = t; break; }
    }
  }
  // 手入力の予算があればその金額が入る区分の買い方を使う(区分のボタンは選ばない)。無ければ選んだ区分
  const tab = tierName && tiers.includes(tierName) ? tierName : tiers.includes(state.planTab) ? state.planTab : tiers[0];
  const tierOn = t => !budget && t === tab;
  let parts = rowsG.filter(x => x["予算"] === tab);       // 1つ(組み合わせは2つ)の買い方
  // 買い方の選び方のモード(2026-11-21 ユーザーの指示): 手動(上のタブで選ぶ)のほか、日別ページと同じ 回収率重視・的中重視(ワイド抜き)・ワイド・超的中重視 で自動で選ぶ
  const psel = planSel();
  let autoOpt = null;
  if (psel !== "manual") {
    FUND_MODE_OVERRIDE = psel;
    const opts = fundOptions(rid);
    const amount = budget ?? (BUDGET_TIERS.find(([, n]) => n === tab)?.[0] ?? 500);
    autoOpt = opts.length ? fundChoose(opts, Number.isFinite(amount) ? amount : 100000, budget ? mode : "均等") : null;
    FUND_MODE_OVERRIDE = null;
    if (autoOpt) parts = autoOpt.parts;
  }
  // U98: 予算の区分が見送りなら、券種別のタブでも見送り(下の区分の券種別に代えない。12/23)
  if (!autoOpt && budget && tierName && all.some(x => x["予算"] === tierName && x["券種"] === "見送り"))
    parts = all.filter(x => x["予算"] === tierName && x["券種"] === "見送り").slice(0, 1);
  const r = parts[0];
  const raceRows = state.races.get(rid) || [];
  const tosu = activeRows(raceRows).length, places = placeCount(raceRows);
  if (!probabilityReady(raceRows) || places == null) return `<div class="card">予想値・補正係数または発売条件が不一致のため計算できません</div>`;
  // 買い目を全部の買い方から集める(券種・組・CSV のオッズ)
  const tickets = planTickets(parts, raceRows);
  for (let i = tickets.length - 1; i >= 0; i--) if (!ticketEligible(raceRows, tickets[i])) tickets.splice(i, 1);
  const kinds = [...new Set(parts.map(x => x["券種"]))];
  const roi = num(r?.["過去の回収率"]), honest = num(r?.["確かめの回収率"]);
  const fs = favSame(rid);
  // data-fold: 開閉を覚える鍵を固定する。見出しの「1位＝/≠1番人気」のチップで鍵が変わり、レースごとに開き直しになっていた(12/23)
  let h = `<div class="card" data-pop="推奨買い目と資金配分" data-fold="推奨買い目と資金配分"><h3>推奨買い目と資金配分${updTag(["推奨買い目", "オッズ"], rid)}` +
    (fs == null ? "" : ` <span class="chip ${fs ? "gray" : "up"}" title="モデルの1位(平均の勝率)と単勝の1番人気(今のオッズ)。日別ページの「1位≠1番人気だけ」では、同じレースは買わない">${fs ? "1位＝1番人気" : "1位≠1番人気"}</span>`) + `</h3>` +
    // O3(12/24): 選び方・種類・配分は「設定」にたたみ、ふだんは今の設定の1行と、予算の区分・買い目だけを出す(開いたかは覚える)
    `<details class="plan-set"${planSetOpen() ? " open" : ""}><summary>設定 <span class="muted">${esc(planSetSummary(psel, pmode, pgroup, mode, budget))}</span>` +
    (autoOpt ? `<span class="muted"> → ${esc(autoOpt.name)}の${esc(fundLabel(autoOpt))}</span>` : "") + `</summary>` +
    `<div class="tabs psel" style="margin-bottom:6px"><span class="muted" style="align-self:center;margin-right:6px">選び方:</span>` +
    [["manual", "手動で選ぶ", "下のタブで買い方を選ぶ"], ...FUND_MODES].map(([k, l, tip]) =>
      `<button data-t="${k}" class="${k === psel ? "on" : ""}" title="${esc(tip)}">${l}</button>`).join("") +
    (autoOpt ? `<span class="muted" style="align-self:center;margin-left:6px">→ ${esc(autoOpt.name)}の${esc(fundLabel(autoOpt))}${autoOpt.hit != null ? `(過去の的中率 ${fix(autoOpt.hit)}%)` : ""}</span>` : "") + `</div>` +
    (psel !== "manual" ? "" : `<div class="tabs pmode" style="margin-bottom:6px">` + modes.map(m => `<button data-t="${m}" class="${m === pmode ? "on" : ""}" title="${
      { "おすすめ": "1つの買い方で一番良かったもの", "組み合わせ": "券種の違う2つの買い方を合わせて一番良かったもの", "券種別": "券種ごとに一番良かった買い方" }[m]}">${
      { "おすすめ": "おすすめ(1券種)", "組み合わせ": "券種を組み合わせ", "券種別": "券種別" }[m]}</button>`).join("") + `</div>`) +
    (psel === "manual" && pmode === "券種別" ? `<div class="tabs pgroup" style="margin-bottom:6px">` +
      groups.map(g => `<button data-t="${esc(g)}" class="${g === pgroup ? "on" : ""}">${esc(g)}</button>`).join("") + `</div>` : "") +
    // 配分(設定の中)
    `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 8px">` +
    `<span class="muted">配分:</span><label><input type="radio" name="alloc" value="均等" ${mode === "均等" ? "checked" : ""}> 均等</label>` +
    `<label><input type="radio" name="alloc" value="確率比例" ${mode === "確率比例" ? "checked" : ""}> 確率に比例</label>` +
    `<label title="どの買い目が当たっても払戻がほぼ同じになるように(オッズが低い買い目ほど多く)"><input type="radio" name="alloc" value="払戻均等化" ${mode === "払戻均等化" ? "checked" : ""}> 払戻均等化</label>` +
    `<label title="期待値(確率 × オッズ)が1を超える分に比例して置く。オッズの無い買い目は買わない"><input type="radio" name="alloc" value="期待値追求型" ${mode === "期待値追求型" ? "checked" : ""}> 期待値追求型</label>` +
    `<span class="note" style="margin:0">${budget ? "" : "配分は予算を手入力したときに使う(区分のときは区分の1点の金額で均等)。"}</span></div></details>` +
    // 予算: 固定の区分と手入力を同じ列に。手入力を使うと区分の選択は外れる
    `<div class="tabs plan" style="align-items:center;margin-bottom:8px">` + tiers.map(t => `<button data-t="${esc(t)}" class="${tierOn(t) ? "on" : ""}">${esc(t)}</button>`).join("") +
    `<label class="budgetbox${budget ? " on" : ""}" title="${own ? "日別ページの資金配分案から送った、このレースだけの金額(書き換えるとこのレースだけ変わる。空にすると共通の手入力に戻る)" : "金額を入れると、その金額が入る区分の買い方を使う(すべてのレースで共通。このブラウザに覚えておく)"}">手入力 ` +
    `<input id="budget" class="odds" style="width:80px" inputmode="numeric" value="${budget ?? ""}" placeholder="例 2300"> 円</label>` +
    (own ? `<span class="chip warn" title="日別ページの資金配分案から送った金額">このレースだけ(資金配分案から)</span><button id="budgetReset" title="このレースだけの金額を消して、共通の手入力(${savedBudget() ? savedBudget().toLocaleString() + "円" : "なし"})に戻す">共通に戻す</button>` : "") +
    `</div>`;
  if (!tickets.length) {
    (state.planTickets = state.planTickets || {})[rid] = [];   // 回顧が前の区分の買い目を使わないように(Codex Rv 12/23)
    // U98(12/22): 600円以上の予算で予想1位の予想の確度が低いレースは「見送り」の行(買い方・券種が 見送り)
    if (parts.length && parts.every(x => x["券種"] === "見送り"))
      return h + `<div class="muted">見送り: ${esc(noTaskNo(parts[0]["根拠"]) || "予想1位の予想の確度が低いレース")}</div></div>`;
    return h + `<div class="muted">${esc(parts.map(x => x["買い方"]).join(" + "))} はこのレースでは買えません(頭数が足りない、複勝の発売なし など)。</div></div>`;
  }
  const tri = harville(raceRows);
  const probs = tickets.map(x => tri.reduce((s, y) => s + (hits(x.kind, x.t, y, places) ? y[3] : 0), 0));
  const money = budget ?? parts.reduce((s, x) => s + Number(x["合計"] || 0), 0);
  // 期待値・配分に使うオッズ: 手入力の単勝 → オッズの CSV → 単勝は予想 CSV の単勝オッズ → 推奨買い目 CSV の値。
  // 日別ページの資金配分案(ticketValue)と同じ順にそろえる。前は推奨買い目 CSV の値だけで、作り直しの時刻がずれると期待値が違って見えた(12/24 改善案 A3)
  const oddsOf = x => {
    const row = x.kind === "単勝" ? raceRows.find(y => String(y.umaban) === String(x.t[0])) : null;
    if (row && manualOdds(rid, row.umaban)) return getOdds(rid, row.umaban, row);
    const v = state.odds.get(rid)?.get(ticketKey(x.kind, x.t));
    if (v != null) return v;
    const o = row ? getOdds(rid, row.umaban, row) : null;
    return o ?? x.csvOdds;
  };
  const ticketOdds = tickets.map(oddsOf);
  const amt = budget ? allocate(budget, probs, mode, ticketOdds) : tickets.map(() => Number(r["1点の金額"]));
  const spent = amt.reduce((a, b) => a + b, 0);
  // どれか当たる確率は、買う(金額が0円でない)買い目だけで数える
  const anyHit = anyHitProb(tri, tickets.filter((x, i) => amt[i] > 0), places);
  let back = 0, priced = 0;
  tickets.forEach((x, i) => { const o = oddsOf(x); if (o && amt[i]) { back += probs[i] * o * amt[i]; priced += amt[i]; } });
  h += `<div class="kpis" style="margin:0 0 8px">` +
    kpi(esc(kinds.join(" + ")), `買い方: ${esc(parts.map(x => x["買い方"]).join(" + "))}(${rankBasis(rid, r?.["予算"])}で)`) +
    kpi(`${amt.filter(a => a > 0).length}点・${spent.toLocaleString()}円`, budget ? `予算 ${budget.toLocaleString()}円(${mode})` : `区分の金額 ${money.toLocaleString()}円(均等)`) +
    kpi(pct(anyHit), "どれか当たる確率(買う買い目だけ。予想の上で)") +
    kpi(priced ? `<span class="${back / priced >= 1 ? "hi" : ""}">${fix(back / priced * 100)}%</span>` : "-", "回収率の期待値(このレースのオッズで)") +
    kpi(`<span class="${roi >= 100 ? "hi" : ""}">${fix(roi)}%</span>`, `過去の回収率(的中率 ${fix(num(r["過去の的中率"]))}%)`) +
    kpi(`<span class="${honest >= 100 ? "hi" : ""}">${fix(honest)}%</span>`, "選び方を別の年で確かめた回収率") + `</div>`;
  const oddsKind = (state.odds.has(rid) && state.oddsKind.get(rid)) || r["オッズの種類"];   // 期待値に使ったオッズ(日別ページと同じ。A3)
  const kindNote = (oddsKind ? `<span class="chip gray" title="期待値に使ったオッズの発表・取得の日時(オッズは発走まで変わる)">オッズ: ${esc(oddsKind)}</span>` : "") +
    (r["予想の段階"] && r["予想の段階"] !== "馬体重あり" ? `<span class="chip gray" title="朝のオッズで出した、馬体重が入る前の版の推奨買い目。馬体重が入ると(発走55分前ごろ)作り直す">枠順確定の版(馬体重の前)</span>` : "");
  const many = kinds.length > 1;
  state.planTickets = state.planTickets || {};
  state.planTickets[rid] = tickets.map((x, i) => ({ kind: x.kind, t: x.t, amount: amt[i] || 0 }));
  h += `<div class="scroll"><table><tr><th><input type="checkbox" class="planAll" title="全部選ぶ"></th>${many ? "<th>券種</th>" : ""}<th>買い目</th><th class="n">確率</th><th class="n">妥当なオッズ</th><th class="n">オッズ</th>` +
    `<th class="n">期待値</th><th class="n">金額</th><th class="n">当たったときの払戻</th><th class="n" title="結果(払戻の CSV)が出たレースの当たり・はずれ。当たりは今の金額での払戻">結果</th></tr>`;
  tickets.forEach((x, i) => {
    const o = oddsOf(x), p = probs[i], lower = x.kind === "複勝" || x.kind === "ワイド";
    const backI = amt[i] && o ? `${Math.round(amt[i] * o).toLocaleString()}円` + (lower ? "〜" : "") : `<span class="dim">-</span>`;
    const s = ticketSettlement(rid, x.kind, x.t, amt[i]), hp = s.status === "的中" ? s.per100 : null;
    h += `<tr class="${amt[i] ? "" : "dim"}${hp != null ? " hit" : ""}"${hp != null ? ` title="的中(100円あたり ${hp.toLocaleString()}円)"` : ""}><td><input type="checkbox" class="planPick" data-i="${i}" data-k="${esc(tickets[i].kind + ":" + tickets[i].t.join("-"))}"></td>${many ? `<td>${esc(x.kind)}</td>` : ""}<td><b>${esc(x.t.join(x.kind === "馬単" || x.kind === "3連単" ? "→" : "-"))}</b>${spikeMark(rid, x.kind, x.t)}</td>` +
      `<td class="n">${pct(p)}</td><td class="n">${p > 0 ? fix(1 / p) + gapMark(o, 1 / p, x.kind + (lower ? "(下限)" : "")) : ""}</td>` +
      `<td class="n">${o ? fix(o) + (lower ? "〜" : "") : `<span class="dim">オッズなし</span>`}</td><td class="n">${o && p ? evCell(o, 1 / p) : ""}</td>` +
      `<td class="n">${amt[i] ? amt[i].toLocaleString() + "円" : "買わない"}</td><td class="n">${backI}</td>` +
      // 当たり・はずれ(2026-11-21 ユーザーの指示)
      `<td class="n">${amt[i] ? esc(settlementText(s)) : "買わない"}</td></tr>`;
  });
  h += `</table></div><div class="calc" style="margin-top:8px"><button id="planSendAll">↓ 全部を買い目候補に送る</button>` +
    `<button id="planSendPick">↓ 選んだものを買い目候補に送る</button>` +
    `<span class="note" style="margin:0">送ると、下の「買い目候補」の欄に今の金額で足す(0円の買い目は100円で送る)。</span></div>` +
    (kindNote ? `<div style="margin-top:6px">${kindNote}</div>` : "") +
    (budget && spent < budget ? `<div class="note">残り ${(budget - spent).toLocaleString()}円は使わない(100円単位にそろえた余り)。</div>` : "") +
    (budget && amt.some(a => !a) ? `<div class="note">予算が点数に足りないので、確率の低い買い目は買わない。</div>` : "") +
    `<div class="note">根拠: ${esc(noTaskNo(r["根拠"]))}</div>` +
    `<div class="note">買い目の数字は馬番。確率は予想に使うモデルの平均の勝率から、補正つきの Harville の式(2着・3着は勝率の差を少しなだらかにして決める。人気馬の2・3着を高く見すぎないため)で計算したもの(予想の上の値)。オッズはオッズの CSV の値(日別ページの資金配分案と同じ。取った時刻は上の「オッズ:」)で、無い買い目は推奨買い目を作ったときの値。単勝は手入力があればそれ。` +
    `終わったレースも、ふつうはそのときのオッズのまま(確定オッズのときは「オッズ: 確定」と出る)。期待値 = オッズ × 確率。複勝・ワイドは下限のオッズ。` +
    `買い方の「1」「2」は予想順位(〜1000円は勝率の順位、1100円以上は2着内の確率の順位。12/22〜)。600円以上の区分は、予想1位の予想の確度が低いレースなら見送り(下の区分の買い目では代えない)。` +
    `過去の回収率は100%を下回るものが多く、儲かることを約束するものではない。</div></div>`;
  return h;
}
// ---------- 買いの集中(12/28 ユーザーの指示「異常なオッズがあったら気づけるように」。有馬記念の3連単 1-15-2 がきっかけ) ----------
// 組の支持率(オッズの逆数の割合)を、ほかの券種から見込んだ支持率と比べる。3連単は 3連複、馬単は 馬連 の支持率を、単勝の勝率から出した着順の割合で分けて見込む。
// 2倍以上買われていて、支持率が 0.5% 以上の組だけを出す(2019〜2023年の確定オッズ 2,586 レースで、3連単は 0.4%・馬単は 1.3% のレースに出る)。
// 馬連・3連複は、同じ見方だとふだんから外れが大きいので見ない。表示だけで、予想・買い目の計算には使わない。
const SPIKE_KINDS = { "3連単": "3連複", "馬単": "馬連" }, SPIKE_TIMES = 2, SPIKE_SHARE = 0.005;
// オッズの逆数の合計 × 払戻率は、全部の組がそろっていれば 1 になる。欠けた組があると、残りの組が買われたように見えるので比べない
const SPIKE_PAYBACK = { "馬連": .775, "馬単": .75, "3連複": .75, "3連単": .725 }, SPIKE_FULL = 0.97;
const SPIKE_GAP = 10;   // 単勝と組み合わせのオッズの時刻がこの分数より離れていたら比べない(単勝だけ動いた分が集中に見えるため)
const spikeCache = new WeakMap();   // オッズの表 → 見込みとの比べ(1回の描画で何度も使う)
function spikeTable(odds) {
  if (spikeCache.has(odds)) return spikeCache.get(odds);
  const by = {}, out = new Map();
  for (const [key, o] of odds) if (o > 0) { const i = key.indexOf("|"), k = key.slice(0, i); (by[k] = by[k] || new Map()).set(key.slice(i + 1), 1 / o); }
  const share = m => { let s = 0; for (const v of m.values()) s += v; return new Map([...m].map(([k, v]) => [k, v / s])); };
  const win = by["単勝"] ? share(by["単勝"]) : new Map();
  const pow = x => { const m = new Map([...win].map(([u, p]) => [u, p ** x])); return { m, s: [...m.values()].reduce((a, v) => a + v, 0) }; };
  const p2 = pow(.88), p3 = pow(.8);   // 2着・3着は勝率の差をなだらかに
  const order = ([a, b, c]) => win.get(a) * p2.m.get(b) / (p2.s - p2.m.get(a)) * (c == null ? 1 : p3.m.get(c) / (p3.s - p3.m.get(a) - p3.m.get(b)));
  const perms = t => t.length < 2 ? [t] : t.flatMap((x, i) => perms([...t.slice(0, i), ...t.slice(i + 1)]).map(r => [x, ...r]));
  if (win.size >= 5) for (const [kind, base] of Object.entries(SPIKE_KINDS)) {
    const full = k => { let s = 0; for (const v of by[k]?.values() || []) s += v; return s * SPIKE_PAYBACK[k] >= SPIKE_FULL; };
    if (!full(kind) || !full(base)) continue;
    const real = share(by[kind]);
    for (const [k0, v] of share(by[base])) {
      const all = k0.split("-");
      if (!all.every(u => win.has(u))) continue;
      const rows = perms(all).map(t => ({ kind, t, w: order(t) })), sum = rows.reduce((s, x) => s + x.w, 0);
      for (const x of rows) {
        const r = real.get(x.t.join("-")), want = v * x.w / sum;
        if (r == null || !(want > 0)) continue;
        Object.assign(x, { share: r, want, times: r / want, odds: odds.get(ticketKey(kind, x.t)) });
        out.set(ticketKey(kind, x.t), x);
      }
    }
  }
  spikeCache.set(odds, out);
  return out;
}
const isSpike = x => !!x && x.times >= SPIKE_TIMES && x.share >= SPIKE_SHARE;
function spikeOdds(rid) {   // 比べてよいときだけ、そのレースのオッズを返す
  const at = [...String(state.oddsKind.get(rid) || "").matchAll(/(\d+)\/(\d+) (\d+):(\d+) 時点/g)].map(m => Date.UTC(2000, m[1] - 1, +m[2], +m[3], +m[4]) / 60000);
  return at.length === 2 && Math.abs(at[0] - at[1]) > SPIKE_GAP ? null : state.odds.get(rid);
}
function oddsSpikes(rid) {
  const odds = spikeOdds(rid);
  return odds ? [...spikeTable(odds).values()].filter(isSpike).sort((a, b) => (b.share - b.want) - (a.share - a.want)) : [];
}
function spikeMark(rid, kind, t) {   // 買い目の表に付ける印
  const odds = SPIKE_KINDS[kind] && spikeOdds(rid), x = odds ? spikeTable(odds).get(ticketKey(kind, t.map(String))) : null;
  return isSpike(x) ? `<span class="chip warn spike-mark" title="${esc(`買いの集中: ほかの券種から見込んだ約${fix(x.odds * x.times)}倍に対して ${fix(x.odds)}倍。見込みの約${x.times.toFixed(1)}倍買われていて、配当が下がっている`)}">⚠ 集中</span>` : "";
}
function spikeToggle(el) {   // 開いた行は、オッズの更新で描き直しても開いたままにする
  const s = state.spikeOpen = state.spikeOpen || new Set();
  if (el.open) s.add(el.dataset.k); else s.delete(el.dataset.k);
}
function renderSpikes(rid) {
  const list = oddsSpikes(rid);
  if (!list.length) return "";
  const rows = state.races.get(rid) || [], table = spikeTable(state.odds.get(rid));
  const name = x => x.t.map(u => umaBadge(u, rid, rows)).join("→");
  let h = `<div class="card spike" data-open="1"><h3>⚠ 買いの集中</h3>`;
  for (const x of list.slice(0, 5)) {
    const k = `${rid}|${ticketKey(x.kind, x.t)}`, horses = [...x.t].sort((a, b) => a - b).join("-");
    const same = [...table.values()].filter(y => y.kind === x.kind && [...y.t].sort((a, b) => a - b).join("-") === horses).sort((a, b) => a.odds - b.odds);
    h += `<details data-k="${esc(k)}" ontoggle="spikeToggle(this)"${state.spikeOpen?.has(k) ? " open" : ""}><summary>${esc(x.kind)} ${name(x)} ` +
      `見込み 約${fix(x.odds * x.times)}倍 → <b>${fix(x.odds)}倍</b> <span class="muted">(見込みの約${x.times.toFixed(1)}倍買われている)</span></summary>` +
      `<table><tr><th>同じ馬の並び</th><th class="n">オッズ</th><th class="n">見込み</th><th class="n" title="実際の支持率 ÷ 見込んだ支持率">買われ方</th></tr>` +
      same.map(y => `<tr><td>${name(y)}</td><td class="n">${isSpike(y) ? `<b>${fix(y.odds)}倍</b>` : fix(y.odds) + "倍"}</td><td class="n">${fix(y.odds * y.times)}倍</td><td class="n">${y.times.toFixed(1)}倍</td></tr>`).join("") + `</table></details>`;
  }
  return h + (list.length > 5 ? `<div class="muted">ほか ${list.length - 5}組</div>` : "") +
    `<div class="note">ほかの券種のオッズから見込むより2倍以上買われていて、支持率が0.5%以上の3連単・馬単。その組の配当は見込みより下がっている。買われた理由はオッズからは分からない。` +
    `売れ始めで票の少ないうちは出やすい。${state.oddsKind.get(rid) ? `オッズ: ${esc(state.oddsKind.get(rid))}。` : ""}表示だけで、予想や買い目の計算には使わない。</div></div>`;
}
// ---------- 買い目を入れて計算(フォーメーション) ----------
const CALC_KINDS = { "単勝": [1, true], "複勝": [1, true], "ワイド": [2, false], "馬連": [2, false], "馬単": [2, true],
  "3連複": [3, false], "3連単": [3, true] };   // 券種 → [頭数, 着順の順番が要るか]
function ticketKey(kind, t) { return `${kind}|${t.join("-")}`; }
function parseHorses(text, valid) {
  // 「3,5,7」「3 5 7」「1-4」(1〜4)などを馬番の配列に。出走していない馬番は外す
  const out = new Set();
  for (const part of String(text || "").split(/[,、\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:[-〜~](\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let u = Math.min(a, b); u <= Math.max(a, b); u++) if (valid.has(String(u))) out.add(String(u));
  }
  return [...out];
}
function expandTickets(kind, cols) {
  const [n, ordered] = CALC_KINDS[kind];
  let combos = [[]];
  for (let i = 0; i < n; i++) {
    const col = cols[Math.min(i, cols.length - 1)] || [];
    combos = combos.flatMap(c => col.filter(u => !c.includes(u)).map(u => [...c, u]));
  }
  if (!ordered) combos = combos.map(c => [...c].sort((a, b) => a - b));
  const seen = new Set();
  return combos.filter(c => { const k = c.join("-"); if (seen.has(k)) return false; seen.add(k); return true; });
}
function renderCalc(rid) {
  const raceRows = state.races.get(rid) || [];
  if (!probabilityReady(raceRows) || placeCount(raceRows) == null) return `<div class="card">予想値・補正係数または発売条件が不一致のため計算できません</div><div class="card basket-card">` + renderBasket(rid, [], placeCount(raceRows), state.odds.get(rid), raceRows) + `</div>`;
  const valid = new Set(activeRows(raceRows).map(r => String(r.umaban)));
  const c = state.calc[rid] || (state.calc[rid] = { kind: "馬連", rows: [[], [], []], unit: "100" });
  const allowedKinds = Object.keys(CALC_KINDS).filter(k => k !== "複勝" || placeCount(raceRows) > 0);
  if (!allowedKinds.includes(c.kind)) { c.kind = allowedKinds[0]; c.rows = [[], [], []]; }
  const [n, ordered] = CALC_KINDS[c.kind];
  // ボックス(11/29 ユーザーの指示でチェックボックスに): ✓のあいだは2行目以降をいつも1行目と同じにする
  if (c.box) c.rows = [0, 1, 2].map(() => [...c.rows[0]]);
  const horses = [...valid].sort((a, b) => a - b);
  const cols = c.rows.slice(0, n).map(r => horses.filter(u => r.includes(u)));
  const places = placeCount(raceRows);
  const tickets = (c.kind !== "複勝" || places > 0) && cols.every(x => x.length) ? expandTickets(c.kind, cols) : [];
  const unit = roundYen(c.unit);
  const odds = state.odds.get(rid);
  const tri = harville(raceRows);
  const lower = c.kind === "複勝" || c.kind === "ワイド";
  let h = `<div class="card" data-pop="買い目を入れて計算"><h3>買い目を入れて計算(フォーメーション)</h3>` +
    `<div class="calc">` +
    `<label>券種 <select id="calcKind">${allowedKinds.map(k => `<option ${k === c.kind ? "selected" : ""}>${k}</option>`).join("")}</select></label>` +
    `<label>1点 <input id="calcUnit" class="odds" type="number" min="0" step="100" style="width:90px" value="${roundYen(c.unit)}"> 円</label>` +
    (n > 1 ? `<label title="✓のあいだは、1行目の馬を全部の行に入れる(ボックス)"><input type="checkbox" id="calcBoxMode" ${c.box ? "checked" : ""}> ボックス</label>` : "") +
    `<button id="calcClear">チェックを消す</button></div>`;
  // 馬番のチェックボックスの表(行 = 1着・1頭目 / 2着・2頭目 / 3着・3頭目、列 = 馬番と全通り)
  const rowName = i => n === 1 ? "馬番" : ordered ? `${i}着` : `${i}頭目`;
  const nameOf = u => raceRows.find(r => String(r.umaban) === u)?.horse_name || "";
  h += `<div class="scroll"><table class="grid"><tr><th></th>` +
    horses.map(u => `<th class="gc" title="${esc(nameOf(u))}">${u}</th>`).join("") + `<th class="gc">全通り</th><th class="gc" title="印(消 は除く)の付いた馬をその行に入れる">印の馬</th></tr>` +
    // 出走馬の表で付けた印(買い目を選ぶときの目安。印を変えるとここもすぐ変わる)
    `<tr class="gmarks"><th class="gr" title="出走馬の表で付けた印">印</th>` +
    horses.map(u => { const m = markOf(rid, u); return `<td class="gc gmark" data-u="${u}" data-m="${m}" title="${esc(nameOf(u))}">${m || "-"}</td>`; }).join("") + `<td></td><td></td></tr>`;
  for (let i = 1; i <= n; i++) {
    const row = c.rows[i - 1];
    const all = horses.length && horses.every(u => row.includes(u));
    h += `<tr><th class="gr">${rowName(i)}</th>` +
      horses.map(u => `<td class="gc"><input type="checkbox" class="calcBox" data-i="${i}" data-u="${u}" ${row.includes(u) ? "checked" : ""} ${c.box && i > 1 ? "disabled" : ""}></td>`).join("") +
      `<td class="gc"><input type="checkbox" class="calcAll" data-i="${i}" ${all ? "checked" : ""} ${c.box && i > 1 ? "disabled" : ""}></td>` +
      // 印の付いた馬を選ぶ(2026-11-22 ユーザーの指示。消 の馬は入れない。今の選びに足す)
      `<td class="gc" style="white-space:nowrap"><button class="calcMarked" data-i="${i}" title="印(消 は除く)の付いた馬をこの行に入れる" ${c.box && i > 1 ? "disabled" : ""}>印を選択</button>` +
      // 行ごとの全消去(11/29 ユーザーの指示)
      ` <button class="calcRowClear" data-i="${i}" title="この行のチェックを全部外す" ${c.box && i > 1 ? "disabled" : ""}>全消去</button></td></tr>`;
  }
  h += `</table></div><div class="note">${n === 1 ? "買う馬にチェック。" : ordered ? "着順ごとに馬にチェック(1着の行が1着、2着の行が2着…)。" :
    "1頭目・2頭目…の行に馬をチェック。順番は問わず、同じ組は1点にまとめる。"}` +
    `ボックスに✓を付けると、1行目の馬を全部の行に入れる(2行目以降は1行目と同じになる)。「全消去」はその行のチェックを全部外す。流しは1行目に軸、2行目以降に相手をチェック。「印を選択」はその行に印(消 は除く)の付いた馬を足す。馬番にのせると馬名。</div>`;
  // 今の選び方の組(買い目候補に移す前の下見)
  h += `<h3 style="margin-top:14px">選んでいる馬券</h3>`;
  if (!tickets.length) {
    h += `<div class="muted">馬を選ぶと、ここに選んでいる馬券が出ます。</div>`;
  } else {
    let pc = 0, pb = 0;
    const prev = tickets.map(t => {
      const p = tri.reduce((s, x) => s + (hits(c.kind, t, x, places) ? x[3] : 0), 0);
      let o = odds?.get(ticketKey(c.kind, t));
      if (c.kind === "単勝") {
        const row = raceRows.find(x => String(x.umaban) === t[0]);
        if (row && manualOdds(rid, row.umaban)) o = getOdds(rid, row.umaban, row);
      }
      const a = calcAmtOf(c, t);
      if (o && a) { pc += a; pb += p * o * a; }
      return { t, p, o, a };
    }).sort(tSortCmp(state.calcSort?.[rid]) || ((x, y) => y.p - x.p));
    const anyP = tri.reduce((s, x) => s + (tickets.some(t => hits(c.kind, t, x, places)) ? x[3] : 0), 0);
    const sep = CALC_KINDS[c.kind][1] && n > 1 ? "→" : "-";
    const actual = calcTicketResults(rid, c.kind, prev);
    h += `<div class="kpis" style="margin:6px 0 8px">` +
      kpi(`${c.kind} ${tickets.length}点・${prev.reduce((s, r) => s + r.a, 0).toLocaleString()}円`, `1点 ${unit.toLocaleString()}円${prev.some(r => r.a !== unit) ? "(金額を変えた買い目あり)" : ""}`) +
      kpi(pct(anyP), "どれか当たる確率(予想の上で)") +
      kpi(pc ? `${Math.round(pb).toLocaleString()}円` : "-", "払戻の期待値") +
      kpi(pc ? `<span class="${pb / pc >= 1 ? "hi" : ""}">${fix(pb / pc * 100)}%</span>` : "-", "回収率の期待値(予想の上で)") +
      (actual ? kpi(`${Math.round(actual.back).toLocaleString()}円`, "実際の払戻") + kpi(actual.cost ? `${fix(actual.back / actual.cost * 100)}%` : "-", "実際の回収率") : "") + `</div>` +
      `<div class="scroll" style="max-height:320px;overflow-y:auto"><table><tr><th><input type="checkbox" class="prevAll" title="全部選ぶ"></th>${tSortHead("t", "買い目", state.calcSort?.[rid], "psort", "")}${tSortHead("p", "確率", state.calcSort?.[rid], "psort")}<th class="n">妥当オッズ</th>` +
      `${tSortHead("o", "オッズ" + (lower ? "(下限)" : ""), state.calcSort?.[rid], "psort")}${tSortHead("ev", "期待値", state.calcSort?.[rid], "psort")}<th class="n">金額</th><th class="n">当たったときの払戻</th>${actual ? '<th class="n">結果</th>' : ''}</tr>` +
      prev.map((r, i) => `<tr><td><input type="checkbox" class="prevPick" data-k="${esc(r.t.join("-"))}"></td><td><b>${esc(r.t.join(sep))}</b></td><td class="n">${pct(r.p, 2)}</td><td class="n">${r.p > 0 ? fix(1 / r.p) : ""}</td>` +
        `<td class="n">${r.o ? fix(r.o) : `<span class="dim">オッズなし</span>`}</td><td class="n">${r.o && r.p ? evCell(r.o, 1 / r.p) : ""}</td>` +
        `<td class="n"><input class="odds calcAmt" data-k="${esc(r.t.join("-"))}" type="number" min="0" step="100" value="${r.a}" style="width:90px" title="この買い目の金額(100円単位。0円にすると買い目候補に移さない)"> 円</td>` +
        `<td class="n">${r.o && r.a ? Math.round(r.a * r.o).toLocaleString() + "円" + (lower ? "〜" : "") : "-"}</td>` +
        (actual ? `<td class="n">${!r.a ? '<span class="dim">買わない</span>' : esc(settlementText(actual.rows[i]))}</td>` : "") + `</tr>`).join("") +
      `</table></div>` + (actual ? `<div class="note">結果は払戻CSVに基づく。精算区分付きCSVでは返還・特払を区別する。旧CSVでは返還額は不明。</div>` : "");
  }
  h += `<div class="calc" style="margin-top:8px">` +
    `<button id="calcAdd" ${tickets.length ? "" : "disabled"}>↓ 全部を買い目候補に移す</button>` +
    `<button id="calcAddPick" ${tickets.length ? "" : "disabled"}>↓ 選んだものを買い目候補に移す</button>` +
    `<span class="note" style="margin:0">移すと、下の「買い目候補」の欄に足す(同じ買い目は金額を足し合わせる)。フォーメーションのチェックはそのまま残る。</span></div>`;
  // 買い目候補は「買い目を入れて計算」とは別の欄(自分の見出しでたためる)
  return h + `</div><div class="card basket-card" data-pop="買い目候補">` + renderBasket(rid, tri, places, odds, raceRows) + `</div>`;
}

// ---------- 買い目候補(券種・フォーメーションをまたいで組み合わせる) ----------
function basketOf(rid) {
  if (!state.basket) state.basket = {};
  if (!state.basket[rid]) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(`keiba-viewer:basket:${rid}`) || "null"); } catch (e) {}
    state.basket[rid] = Array.isArray(saved) ? saved : [];
  }
  return state.basket[rid];
}
function saveBasket(rid) {
  try { localStorage.setItem(`keiba-viewer:basket:${rid}`, JSON.stringify(state.basket[rid] || [])); } catch (e) {}
}
function roundYen(v) { return Math.max(0, Math.round((num(String(v).replace(/[,円\s]/g, "")) || 0) / 100) * 100); }
// 「選んでいる馬券」の1点ごとの金額(2026-11-22 ユーザーの指示「ここでも金額を変更できるようにしてほしい」)。変えていなければ「1点」の金額
function calcAmtOf(c, t) { const v = c.amt?.[c.kind + "|" + t.join("-")]; return v != null ? v : roundYen(c.unit); }
function addToBasket(rid, kind, tickets, unit, form, cols) {
  // form: どこから入れたか(フォーメーションの書き方。買い目候補の「フォーメーション」の列に出す)。unit は金額か、買い目ごとの金額を返す関数
  const b = basketOf(rid);
  for (const t of tickets) {
    if (!ticketEligible(state.races.get(rid), {kind, t})) continue;
    const amt = typeof unit === "function" ? unit(t) : unit;
    if (!(amt > 0)) continue;
    // 同じ買い目でも、別のフォーメーションから入れたものはまとめない(フォーメーションの形を崩さない。11/23 ユーザーの指示)
    const hit = b.find(x => x.kind === kind && x.t.join("-") === t.join("-") && (x.forms || []).join(" / ") === (form || ""));
    if (hit) { hit.amount += amt; if (cols) hit.fsets = [...(hit.fsets || []), { label: form, kind, cols }]; if (form && !(hit.forms || []).includes(form)) hit.forms = [...(hit.forms || []), form]; }
    else b.push({ kind, t, amount: amt, ...(cols ? { fsets: [{ label: form, kind, cols }] } : {}), ...(form ? { forms: [form] } : {}) });
  }
  saveBasket(rid);
}
function formationLabel(kind, cols) {
  // 「買い目を入れて計算」のフォーメーションの書き方。例 3連複 2 - 3,6 - 4,7,10 / 馬連 ボックス 1,3,5
  const [n] = CALC_KINDS[kind];
  const c = cols.slice(0, n).map(x => [...x].sort((a, b) => a - b));
  if (n > 1 && c.every(x => x.join(",") === c[0].join(","))) return `${kind} ボックス ${c[0].join(",")}`;
  return `${kind} ${c.map(x => x.join(",")).join(" - ")}`;
}
// ---------- 購入した馬券(買い目候補から「購入した馬券に送る」で送ったもの。日別ページに出す) ----------
// このブラウザの localStorage に日付ごとに覚えておく: [{rid, kind, t, amount, at}]
function boughtOf(date) {
  if (!state.bought) state.bought = {};
  if (!state.bought[date]) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(`keiba-viewer:bought:${date}`) || "null"); } catch (e) {}
    state.bought[date] = Array.isArray(saved) ? saved : [];
  }
  return state.bought[date];
}
function saveBought(date) {
  try { localStorage.setItem(`keiba-viewer:bought:${date}`, JSON.stringify(state.bought?.[date] || [])); } catch (e) {}
}
// 描き直しの前後で、ページと表(.scroll の箱)のスクロール位置を保つ(11/23 ユーザーの指示「金額を変えるとスクロールが戻る」)
// 日別ページ → 個別レースの移動を履歴に積む(12/23 ユーザーの指示「win5 のレースリンクから飛んでブラウザバックしたときに日別ページに戻れるように」)。
// ビューアは URL を変えずに画面を描き分けるので、日別ページの履歴を1つ足し、戻る(popstate)でその日別ページを描き直す。
// 位置は押したリンクを目印に戻す(スマホではレース一覧の開き具合などで上の高さが変わり、スクロール量だけでは戻らないため)
function dayToRace(date, rid, link = null) {
  const main = document.getElementById("main"), links = [...(main?.querySelectorAll("a.dayRace") || [])];
  try {
    history.replaceState({ ...(history.state || {}), kvView: "day", day: date, y: window.scrollY, my: main?.scrollTop || 0,
      rid, idx: link ? links.indexOf(link) : -1, off: link ? link.getBoundingClientRect().top : null }, "");
    history.pushState({ kvView: "race", rid }, "");
  } catch (e) { /* 履歴が使えなくても移動はする */ }
  state.dayPage = null; state.current = rid; state.open.clear(); render(); window.scrollTo(0, 0);
}
function restoreDayScroll(s) {
  const main = document.getElementById("main"), links = [...(main?.querySelectorAll("a.dayRace") || [])];
  const el = links[s.idx]?.dataset.rid === s.rid ? links[s.idx] : links.find(a => a.dataset.rid === s.rid);
  if (el && s.off != null) window.scrollBy(0, el.getBoundingClientRect().top - s.off);
  else { window.scrollTo(0, s.y || 0); if (main) main.scrollTop = s.my || 0; }
}
window.addEventListener("popstate", e => {
  const s = e.state;
  if (!s?.kvView) return;
  if (s.kvView === "day" && [...state.races.keys()].some(id => id.startsWith(s.day))) {
    state.dayPage = s.day; state.open.clear(); render();
    restoreDayScroll(s);
    requestAnimationFrame(() => restoreDayScroll(s)); setTimeout(() => restoreDayScroll(s), 200);   // ブラウザのスクロールの復元や遅れて決まる高さに負けないように
  } else if (s.kvView === "race" && state.races.has(s.rid)) {
    state.dayPage = null; state.current = s.rid; state.open.clear(); render(); window.scrollTo(0, 0);
  }
});
function keepScroll(fn) {
  const main = document.getElementById("main"), y = window.scrollY, my = main?.scrollTop || 0;
  const boxes = [...document.querySelectorAll("#main .scroll")].map(e => [e.scrollTop, e.scrollLeft]);
  fn();
  window.scrollTo(0, y); if (main) main.scrollTop = my;
  document.querySelectorAll("#main .scroll").forEach((e, i) => { if (boxes[i]) { e.scrollTop = boxes[i][0]; e.scrollLeft = boxes[i][1]; } });
}
function sendToBought(rid, tickets) {
  const date = rid.slice(0, 8), b = boughtOf(date);
  for (const x of tickets) {
    if (!(x.amount > 0) || !ticketEligible(state.races.get(rid), x)) continue;
    // フォーメーションの名前も持たせる(日別ページでフォーメーションごとにまとめる。11/23)。同じフォーメーションの同じ買い目だけ金額を足す
    const form = (x.forms || []).join(" / ");
    const hit = b.find(y => y.rid === rid && y.kind === x.kind && y.t.join("-") === x.t.join("-") && (y.form || "") === form);
    if (hit) hit.amount += x.amount; else b.push({ rid, kind: x.kind, t: x.t.map(String), amount: x.amount, at: new Date().toISOString(), ...(form ? { form } : {}) });
  }
  saveBought(date);
}
function ticketValue(rid, kind, t, triCache) {
  // 買い目の確率(補正つきの Harville の式)とオッズ(オッズの CSV。単勝で無ければ予想 CSV の単勝オッズ)。予想を読んでいなければ null
  const rows = state.races.get(rid);
  if (ticketExclusion(rows, {kind, t}) || !probabilityReady(rows)) return { p: null, o: null };
  if (!triCache.has(rid)) triCache.set(rid, harville(rows));
  const tri = triCache.get(rid), places = placeCount(rows);
  const p = tri.reduce((s, y) => s + (hits(kind, t, y, places) ? y[3] : 0), 0);
  let o = state.odds.get(rid)?.get(ticketKey(kind, t));
  if (o == null && kind === "単勝") {
    const r = rows.find(r => String(r.umaban) === String(t[0]));
    o = r ? getOdds(rid, r.umaban, r) : null;
  }
  return { p, o: o ?? null };
}
// 並べ替え(2026-11-23 ユーザーの指示「オッズ・期待値・確率・買い目でソートできるように」)。見出しを押す、もう一度で逆
const TSORT = { p: r => r.p ?? -1, o: r => r.o ?? -1, ev: r => r.o && r.p ? r.o * r.p : -1, t: r => r.t.map(u => String(u).padStart(2, "0")).join("-") };
function tSortCmp(st) {
  if (!st || !TSORT[st.k]) return null;
  const f = TSORT[st.k], d = st.dir || (st.k === "t" ? 1 : -1);
  return (a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * d; };
}
function tSortHead(key, label, st, cls, cls2 = "n") {
  const on = st?.k === key, d = st?.dir || (key === "t" ? 1 : -1);
  return `<th class="${cls2} ${cls}" data-k="${key}" style="cursor:pointer" title="押すとこの順に並べる(もう一度で逆)">${label}${on ? (d > 0 ? " ▲" : " ▼") : ""}</th>`;
}
function renderBasket(rid, tri, places, odds, raceRows) {
  const b = basketOf(rid);
  let h = `<h3>買い目候補</h3>` + (b.length ? `<div class="calc" style="margin:0 0 8px"><button class="nkBetsBtn" title="この買い目を netkeiba の IPAT 連動馬券購入の画面に入れる(購入は押さない)">netkeiba(IPAT)に買い目を送る</button>` +
    `<button class="nkBetsSelBtn" title="✓をつけた買い目だけを netkeiba の IPAT 連動馬券購入の画面に入れる(購入は押さない)">✓の買い目だけ送る</button><button class="help nkBetHelp" title="netkeiba(IPAT)への買い目の転記の使い方">？</button>${nkBetSentTag(rid)}</div>` +
    // 予算の自動配分(2026-11-23 ユーザーの指示。0円=買わない もあり)
    `<div class="calc" style="margin:0 0 8px"><label>このレースの予算 <input id="bAllocBudget" class="odds" type="number" min="0" step="100" style="width:100px" value="${state.bAlloc?.[rid]?.budget ?? ""}"> 円</label>` +
    // 配り方はラジオボタン(選べるものがひと目で分かるように。2026-11-23 ユーザーの指示)
    [["均等", "均等", "どの買い目にも同じだけ"], ["確率比例", "確率に比例", "当たる確率の高い買い目ほど多く"], ["払戻均等化", "払戻均等化", "どれが当たっても払戻がほぼ同じになるように(オッズの低い買い目ほど多く)"],
      ["期待値追求型", "期待値追求", "期待値(確率 × オッズ)が1を超える分に比例。期待値の低い買い目は0円(買わない)"]]
      .map(([v, l, tip]) => `<label title="${tip}"><input type="radio" name="bAllocMode" value="${v}" ${(state.bAlloc?.[rid]?.mode || "均等") === v ? "checked" : ""}> ${l}</label>`).join("") +
    `<button id="bAllocGo" title="予算を、選んだ決め方で買い目に配る(100円単位。買わない=0円になる買い目もある)">自動配分</button></div>` : "");
  // 空のとき(11/28 ユーザーの指示「もっと分かりやすく」): 空であることと、入れ方の手順を枠で見せる
  if (!b.length) return h + `<div class="basket-empty"><b>まだ買い目はありません(0点)</b><ol>` +
    `<li>上の「推奨買い目と資金配分」の「→ 買い目候補に送る」、または「買い目を入れて計算」で買い目を作って送る</li>` +
    `<li>ここで金額を決める(予算の自動配分も使える)。券種やフォーメーションを変えて何回でも足せる</li>` +
    `<li>「→ 購入した馬券に送る」で日別ページの「購入した馬券」へ。netkeiba(IPAT)にも送れる</li></ol></div>`;
  let cost = 0, back = 0, priced = 0;
  const rows = b.map((x, i) => {
    const excluded = ticketExclusion(raceRows, x);
    const p = excluded || !probabilityReady(raceRows) ? null : tri.reduce((s, y) => s + (hits(x.kind, x.t, y, places) ? y[3] : 0), 0);
    let o = odds?.get(ticketKey(x.kind, x.t));
    if (x.kind === "単勝") {
      const row = raceRows.find(r => String(r.umaban) === x.t[0]);
      if (row && manualOdds(rid, row.umaban)) o = getOdds(rid, row.umaban, row);
    }
    if (excluded) o = null;
    const on = x.sel !== false && !excluded;
    if (on) cost += x.amount;
    if (on && p != null && o && x.amount) { back += p * o * x.amount; priced += x.amount; }
    return { ...x, i, p, o, excluded, fk: (x.forms || []).join(" / ") };
  });
  // 同じフォーメーションの行を、最初に出てきた順のかたまりにまとめる(かたまりの中は入れた順)
  const order = [...new Set(rows.map(r => r.fk))];
  const bcmp = tSortCmp(state.basketSort?.[rid]);   // フォーメーションのかたまりは崩さず、かたまりの中で並べ替える
  rows.sort((a, b) => order.indexOf(a.fk) - order.indexOf(b.fk) || (bcmp ? bcmp(a, b) : 0) || a.i - b.i);
  state.basketRows = state.basketRows || {}; state.basketRows[rid] = rows.map(r => ({ i: r.i, p: r.p, o: r.o }));
  const live = rows.filter(x => x.amount > 0 && x.sel !== false && !x.excluded), off = b.filter(x => x.sel === false).length;
  const anyP = probabilityReady(raceRows) ? tri.reduce((s, y) => s + (live.some(x => hits(x.kind, x.t, y, places)) ? y[3] : 0), 0) : null;
  h += `<div class="kpis" style="margin:6px 0 8px">` +
    kpi(`${live.length}点・${cost.toLocaleString()}円`, `有効 ${rows.filter(x => !x.excluded).length}点${rows.some(x => x.excluded) ? `・取消等 ${rows.filter(x => x.excluded).length}点は集計外` : ""}${off ? `・チェックを外した ${off}点` : ""}`) +
    kpi(pct(anyP), "どれか当たる確率(予想の上で)") +
    kpi(priced ? `${Math.round(back).toLocaleString()}円` : "-", `払戻の期待値${priced && priced < cost ? `(オッズと確率のある ${priced.toLocaleString()}円分)` : ""}`) +
    kpi(priced ? `<span class="${back / priced >= 1 ? "hi" : ""}">${fix(back / priced * 100)}%</span>` : "-", "回収率の期待値(予想の上で)") +
    (state.oddsKind?.get(rid) ? kpi(esc(state.oddsKind.get(rid)), "オッズの種類") : "") + `</div>`;
  h += `<div class="scroll" style="max-height:460px;overflow-y:auto"><table class="basket-table"><tr><th><input type="checkbox" class="bselAll" title="全部チェック / 全部外す" ${b.every(x => x.sel !== false) ? "checked" : ""}></th><th>券種</th><th title="どのフォーメーションから入れたか(同じフォーメーションはまとめて1つ)">フォーメーション</th>${tSortHead("t", "買い目", state.basketSort?.[rid], "bsort", "")}${tSortHead("p", "確率", state.basketSort?.[rid], "bsort")}<th class="n">妥当オッズ</th>` +
    `${tSortHead("o", "オッズ", state.basketSort?.[rid], "bsort")}${tSortHead("ev", "期待値", state.basketSort?.[rid], "bsort")}<th class="n">金額(100円単位)</th><th class="n">当たったときの払戻</th>` +
    `<th title="netkeiba(IPAT 連動)の購入画面に送ったか(✔ = 拡張機能で入ったと確かめた、送信 = 送ったが入ったかは分からない、✖ = 入れられなかった)">IPAT</th>` +
    `<th title="日別ページの「購入した馬券」に入っているか(入っている金額)">購入した馬券</th><th></th></tr>`;
  // 買い目ごとの送った記録(2026-11-22 ユーザーの指示「買い目一つ一つIPATに送ったかわかるように」「日別ページにおくったかも」)
  const betLog = nkBetItemsOf(rid), boughtList = boughtOf(rid.slice(0, 8)).filter(x => x.rid === rid);
  rows.forEach((r, k) => {
    const lower = r.kind === "複勝" || r.kind === "ワイド";
    const sep = CALC_KINDS[r.kind][1] && r.t.length > 1 ? "→" : "-";
    // フォーメーションの列: かたまりの最初の行にだけ出し、かたまりの行数だけつなげる
    let formCell = "";
    if (k === 0 || rows[k - 1].fk !== r.fk) {
      let span = 1;
      while (k + span < rows.length && rows[k + span].fk === r.fk) span++;
      const gi = rows.slice(k, k + span).map(y => y.i), gOn = gi.every(i => b[i]?.sel !== false);
      // フォーメーション単位のチェック(11/23 ユーザーの指示)
      const gBox = span > 1 ? `<input type="checkbox" class="bselGrp" data-is="${gi.join(",")}" title="このフォーメーションの買い目を全部チェック / 全部外す" ${gOn ? "checked" : ""}> ` : "";
      const validCount = rows.slice(k, k + span).filter(y => !y.excluded).length;
      formCell = `<td class="bform" rowspan="${span}">${gBox}${r.fk ? (r.forms || []).map(esc).join("<br>") : `<span class="dim">-</span>`}${span > 1 ? `<div class="dim">${validCount}点</div>` : ""}</td>`;
    }
    const hp = r.excluded ? null : hitPayout(rid, r.kind, r.t);
    h += `<tr class="${r.amount && r.sel !== false ? "" : "dim"}${hp != null ? " hit" : ""}"${hp != null ? ` title="的中(100円あたり ${hp.toLocaleString()}円)"` : ""}><td><input type="checkbox" class="bsel" data-i="${r.i}" title="チェックした買い目だけ IPAT・購入した馬券に送る" ${b[r.i]?.sel !== false ? "checked" : ""}></td><td>${esc(r.kind)}</td>${formCell}<td><b>${esc(r.t.join(sep))}</b></td>` +
      `<td class="n">${r.excluded ? esc(r.excluded) : pct(r.p, 2)}</td><td class="n">${r.p > 0 ? fix(1 / r.p) : ""}</td>` +
      `<td class="n">${r.o ? fix(r.o) + (lower ? "〜" : "") : `<span class="dim">オッズなし</span>`}</td><td class="n">${r.o && r.p ? evCell(r.o, 1 / r.p) : ""}</td>` +
      `<td class="n"><input class="odds amt" data-i="${r.i}" type="number" min="0" step="100" value="${r.amount}" style="width:90px"> 円</td>` +
      `<td class="n">${r.o && r.amount ? Math.round(r.amount * r.o).toLocaleString() + "円" + (lower ? "〜" : "") : r.amount ? "-" : "買わない"}</td>` +
      `<td>${nkBetCell(betLog[r.kind + " " + r.t.join(sep)])}</td>` +
      `<td>${(() => { const bt = boughtList.find(y => y.kind === r.kind && y.t.join("-") === r.t.join("-")); if (!bt) return `<span class="dim">-</span>`;
        const t = bt.at ? new Date(bt.at) : null, at = t && !isNaN(t) ? `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}・` : "";
        return `<span class="hi" title="購入した馬券に入っている(時刻は最初に入れた時刻)">✔ ${at}${bt.amount.toLocaleString()}円</span>`; })()}</td>` +
      `<td><button class="del" data-i="${r.i}" title="この買い目を消す">×</button></td></tr>`;
  });
  const sent = boughtOf(rid.slice(0, 8)).filter(x => x.rid === rid && ticketEligible(raceRows, x));
  h += `</table></div><div class="calc" style="margin-top:8px"><button id="basketBuy" class="buy" ${live.length ? "" : "disabled"} title="チェックした、金額が0円より大きい買い目を、日別ページの「購入した馬券」に足す(同じ買い目は金額を足し合わせる)">→ 購入した馬券に送る</button>` +
    `<button id="basketZero">全部0円にする</button><button id="basketDelSel" title="チェックした買い目を買い目候補から消す">チェックした買い目を消す</button><button id="basketClear">買い目を全部消す</button>` +
    `<span class="note" style="margin:0">金額は100円単位(入れた値を丸める)。0円は「買わない」(表には残る)。買い目候補はこのブラウザに覚えておく(レースごと)。</span></div>` +
    (sent.length ? `<div class="note bought-note">このレースで購入した馬券に送った分: <b>${sent.length}点・${sent.reduce((s, x) => s + x.amount, 0).toLocaleString()}円</b>` +
      `(<a href="#" class="toDay" data-day="${rid.slice(0, 8)}">日別ページで見る</a>)。送ったあとも買い目候補は残る。</div>` : "") +
    `<div class="note">確率は予想に使うモデルの平均の勝率から、補正つきの Harville の式(2着・3着は勝率の差を少しなだらかにして決める。人気馬の2・3着を高く見すぎないため)で計算したもの(予想の上の値)。期待値 = オッズ × 確率。` +
    `オッズは オッズ フォルダの CSV(終わったレースは全券種の確定オッズ、当日は取った単勝・複勝だけ)。複勝・ワイドは下限のオッズ。</div>`;
  return h;
}
function comboFor(rid) {
  // 組み合わせの CSV には race_id の列が無いので、ファイル名で探す。今の形は 組み合わせ_年月日_場名_R数2桁R.csv、昔の形は 年月日_場名_R数R.csv
  const jyo = JYO[rid.slice(8, 10)] || rid.slice(8, 10), r = +rid.slice(14, 16);
  const now = `組み合わせ_${rid.slice(0, 8)}_${jyo}_${String(r).padStart(2, "0")}R.csv`, old = `${rid.slice(0, 8)}_${jyo}_${r}R.csv`;
  return state.combos.get(now) ?? state.combos.get(old) ?? [...state.combos].find(([k]) => k.endsWith(old))?.[1];
}
function comboProbs(raceRows) {
  // 全部の組の確率(Harville の式の3着までの並びから一度に集める)。券種 → Map(組 → 確率)
  const tri = harville(raceRows);
  const out = { "馬連": new Map(), "馬単": new Map(), "ワイド": new Map(), "3連複": new Map(), "3連単": new Map() };
  const add = (k, key, v) => out[k].set(key, (out[k].get(key) || 0) + v);
  const two = new Map();                     // 1着-2着 の確率は3着を足し合わせる
  for (const [a, b, c, v] of tri) {
    if (b == null) continue;
    two.set(`${a}-${b}`, (two.get(`${a}-${b}`) || 0) + v);
    if (c == null) continue;
    add("3連単", `${a}-${b}-${c}`, v);
    add("3連複", [a, b, c].sort((x, y) => x - y).join("-"), v);
    for (const [x, y] of [[a, b], [a, c], [b, c]]) add("ワイド", [x, y].sort((p, q) => p - q).join("-"), v);
  }
  for (const [k, v] of two) { add("馬単", k, v); add("馬連", k.split("-").sort((x, y) => x - y).join("-"), v); }
  return out;
}
function renderCombos(rid) {
  const raceRows = state.races.get(rid) || [];
  if (!raceRows.length) return "";
  if (!probabilityReady(raceRows)) return `<div class="card">予想値または補正係数が不一致のため計算できません</div>`;
  const odds = state.odds.get(rid);
  const kinds = ["馬連", "馬単", "ワイド", "3連複", "3連単"];
  const tab = kinds.includes(state.comboTab) ? state.comboTab : kinds[0];
  const sortBy = odds && state.comboSort === "期待値" ? "期待値" : "確率";
  const probs = comboProbs(raceRows)[tab];
  const list = [...probs].map(([k, p]) => {
    const o = odds?.get(ticketKey(tab, k.split("-")));
    return { k, p, o, ev: o ? p * o : null };
  }).sort((x, y) => sortBy === "期待値" ? (y.ev ?? -1) - (x.ev ?? -1) : y.p - x.p).slice(0, 20);
  const max = Math.max(...list.map(r => r.p));
  const sep = tab === "馬単" || tab === "3連単" ? "→" : "-";
  const lower = tab === "ワイド";
  let h = `<div class="card" data-pop="組み合わせ馬券"><h3>組み合わせ馬券(${sortBy === "期待値" ? "期待値の高い順" : "確率の高い順"})${updTag(["組み合わせ", "オッズ"], rid)}</h3><div class="tabs combo">` +
    kinds.map(k => `<button data-t="${esc(k)}" class="${k === tab ? "on" : ""}">${esc(k)}</button>`).join("") + `</div>` +
    `<div class="tabs csort" style="margin-top:6px">` + ["確率", "期待値"].map(x =>
      `<button data-t="${x}" class="${x === sortBy ? "on" : ""}" ${x === "期待値" && !odds ? "disabled title=\"オッズ フォルダの CSV を落とすと使える\"" : ""}>${x}の高い順</button>`).join("") + `</div>` +
    `<div class="scroll"><table><tr><th>組番</th><th>確率</th><th class="n">妥当なオッズ</th><th class="n">オッズ${lower ? "(下限)" : ""}</th><th class="n">期待値</th></tr>`;
  for (const r of list) h += `<tr><td><b>${esc(r.k.split("-").join(sep))}</b>${spikeMark(rid, tab, r.k.split("-"))}</td><td>${bar(r.p, max)}</td><td class="n">${fix(1 / r.p)}</td>` +
    `<td class="n">${r.o ? fix(r.o) : `<span class="dim">オッズなし</span>`}</td><td class="n">${r.o ? evCell(r.o, 1 / r.p) : ""}</td></tr>`;
  return h + `</table></div><div class="note">全部の組から上位20点。確率は予想に使うモデルの平均の勝率から、補正つきの Harville の式(2着・3着は勝率の差を少しなだらかにして決める。人気馬の2・3着を高く見すぎないため)で計算。妥当なオッズ = 1 ÷ 確率(これより高いオッズなら期待値がプラス)。` +
    `期待値 = オッズ × 確率。オッズは オッズ フォルダの CSV(当日は発走まで取り直す。まだ取れていないレースは期待値順を使えない)。</div></div>`;
}

function renderBand(target = document.getElementById("bandBody")) {
  if (!state.band || !target) return;
  const rows = state.band;
  const cols = Object.keys(rows[0]);
  const names = [...new Set(rows.map(r => r["モデル"]))];
  const ms = names.includes("総合") ? ["総合", ...names.filter(m => m !== "総合")] : names;
  const tab = ms.includes(state.bandTab) ? state.bandTab : ms[0];
  const list = rows.filter(r => r["モデル"] === tab);
  let h = `<div class="card"><h2>自信の区分ごとの回収率</h2><div class="muted">検証期間(2019〜2023年)の予想を12区分に分け、予想順位どおりに各1点買ったときの回収率(かっこ内は的中率)。</div></div>` +
    `<div class="card"><div class="tabs">${ms.map(m => `<button data-m="${esc(m)}" class="${m === tab ? "on" : ""}">${esc(m)}</button>`).join("")}</div>` +
    `<div class="scroll"><table><tr><th>自信の区分</th>`;
  const bets = cols.filter(c => c.endsWith("_回収率")).map(c => c.slice(0, -4));
  h += bets.map(b => `<th class="n">${esc(b)}</th>`).join("") + `<th class="n">レース数</th></tr>`;
  for (const r of list) {
    h += `<tr><td><span class="chip ${bandTone(r["自信の区分"])}">${esc(bandShort(r["自信の区分"]))}</span></td>`;
    for (const b of bets) {
      const v = num(r[`${b}_回収率`]), hit = num(r[`${b}_的中率`]);
      h += `<td class="n"><span class="${v >= 100 ? "hi" : ""}">${fix(v)}%</span> <span class="dim">(${fix(hit)}%)</span></td>`;
    }
    h += `<td class="n">${esc(r["レース数"])}</td></tr>`;
  }
  h += `</table></div><div class="note">緑は回収率 100% 以上。</div></div>`;
  if (tab === "総合") h += '<div class="note">総合は各モデルの勝率を平均・補正し、その順位で各券種を1点ずつ購入した成績です。</div>';
  h += strengthCards(tab);
  target.innerHTML = h;
  target.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { state.bandTab = b.dataset.m; renderBand(target); });
}

// モデルの得意・苦手(モデルの得意・苦手.csv): 選んだモデルの、他のモデルより得意・苦手な条件と、全モデルに共通する得意・苦手
// (CSV の列名・「5本共通」は5本のときのまま。本数は「全体」の行の数で数える)
function strengthCards(model) {
  const rows = state.strength;
  if (!rows) return "";
  const of = kind => rows.filter(r => r["モデル"] === model && r["種類"] === kind);
  const all = of("全体")[0];
  const n = rows.filter(r => r["種類"] === "全体").length || 5;   // モデルの本数(CSV の列名は5本のときのまま)
  const sign = v => v === "" || v == null ? "" : (num(v) > 0 ? "+" : "") + fix(num(v));
  const table = (title, list, tone) => !list.length ? "" :
    `<div class="strength-col"><h3><span class="chip ${tone}">${title}</span></h3><div class="scroll"><table>` +
    `<tr><th>条件</th><th class="n">他の${n - 1}本との差</th><th class="n">1番人気との差</th><th class="n">単勝の回収率</th><th class="n">レース数</th></tr>` +
    list.map(r => `<tr><td><b>${esc(r["条件"])}</b></td><td class="n">${sign(r["他の4本との差"])}</td>` +
      `<td class="n">${sign(r["1番人気との差"])}</td><td class="n">${fix(num(r["単勝の回収率"]))}%</td><td class="n">${esc(r["レース数"])}</td></tr>`).join("") +
    `</table></div></div>`;
  let h = "";
  if (all) {
    h += `<div class="card"><h2>${esc(model)} の得意・苦手な条件</h2><div class="muted">検証期間(2019〜2023年)の予想を条件ごとに分け、` +
      `勝ち馬の対数損失(小さいほど良い)を他の${n - 1}本の平均と比べた。全体の対数損失 ${esc(all["対数損失"])}、` +
      `${esc(all["区分の数"])} 区分のうち${n}本の中で1位が ${esc(all["1位の区分"])}、${n}位が ${esc(all["5位の区分"])}。</div>` +
      `<div class="strength-grid">${table("得意", of("得意"), "up")}${table("苦手", of("苦手"), "warn")}</div>` +
      `<div class="note">他の${n - 1}本との差 = 対数損失の差 × 1000(マイナスなら他より良い)。1番人気との差 = 予想1位の勝率 − 1番人気の勝率(ポイント。比べ物としてだけ使う)。` +
      `400レース以上の区分だけ。${n}本の差は小さく、数百レースの区分の差は偶然の幅に入ることがある。</div></div>`;
  }
  const common = kind => rows.filter(r => r["モデル"] === "5本共通" && r["種類"] === kind)
    .map(r => `${esc(r["条件"])}(${sign(r["1番人気との差"])})`).join("、");
  if (common("共通の苦手")) {
    h += `<div class="card"><h2>${n}本に共通する得意・苦手</h2><div class="muted">予想1位の勝率 − 1番人気の勝率(${n}本の平均、ポイント)。</div>` +
      `<p><span class="chip up">得意</span> ${common("共通の得意")}</p><p><span class="chip warn">苦手</span> ${common("共通の苦手")}</p></div>`;
  }
  return h;
}

function updateRaceStatus() {
  const bandOpen = document.getElementById("bandOpen");
  if (bandOpen) bandOpen.hidden = !state.band;
  const status = document.getElementById("status");
  if (!status) return;
  if (state.dayPage) {
    const date = state.dayPage;
    const fullDate = ymdw(date);
    const shortDate = fullDate.replace(/^\d{4}\//, "");
    // 11/28 ユーザーの指示: 日別ページも ◀▶ で日を切り替える(データのある日だけ。◀ = 前の日)
    const days = [...new Set([...state.races.keys()].map(x => x.slice(0, 8)))].sort(), di = days.indexOf(date);
    const dbtn = (to, s, t) => `<button class="rhMove dayMove" data-to="${to || ""}" ${to ? "" : "disabled"} title="${t}">${s}</button>`;
    status.innerHTML = `${dbtn(days[di - 1], "◀", "前の日")}<span class="status-date-full">${fullDate}</span><span class="status-date-short">${shortDate}</span>${dbtn(days[di + 1], "▶", "次の日")}　日別ページ`;
    status.querySelectorAll("button.dayMove").forEach(b => b.onclick = e => { e.stopPropagation(); if (!b.dataset.to) return; state.dayPage = b.dataset.to; state.open.clear(); render(); window.scrollTo(0, 0); });
  } else if (state.races.has(state.current)) {
    const rid = state.current;
    const date = rid.slice(0, 8);
    const fullDate = ymdw(date);
    const shortDate = fullDate.replace(/^\d{4}\//, "");
    status.innerHTML = `<span class="status-date-full">${fullDate}</span><span class="status-date-short">${shortDate}</span>　${raceHead(rid)}`;
    bindRaceHead(rid);
  } else {
    status.textContent = "レースを選択してください";
  }
  status.classList.add("race-context");
}

// 12/20 ユーザーの指示: 日別ページの「本日の予想と結果の傾向」。その日もう終わったレースの予想と結果の差を、場ごとにまとめる。
// 予想 CSV(✓で外す前の今の予想)・結果・回顧の CSV から作る表示だけで、モデルの学習・評価・選択には使わない
function dayTrendCard(date, rids, jyos, jyoName) {
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const sg = (v, d = 1) => v == null ? "-" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`;
  const cols = jyos.map(j => {
    const all = rids.filter(rid => rid.slice(8, 10) === j);
    const done = all.filter(rid => state.results.get(rid)?.some(r => num(r["着順"]) === 1) && state.races.get(rid)?.length);
    const x = { j, all: all.length, done: done.length, surf: {}, q: [], hN: 0, hWin: 0, hTop3: 0, hExpWin: 0, hExpTop3: 0, nWin: 0, nTop3: 0, nN: 0,
      wRank: [], wIn3: 0, t3In3: 0, t3N: 0, pos: [], up: [], pace: [], time: [], shape: [0, 0, 0], lane: [] };
    for (const rid of done) {
      const rows = state.races.get(rid), res = state.results.get(rid), rv = state.review.get(rid);
      const s = state.info.get(rid)?.["芝ダ"] || rows[0]?.["芝ダ"] || "";
      if (s) x.surf[s] = (x.surf[s] || 0) + 1;
      const pred = new Map(rows.map(r => [String(+r.umaban), r]));
      const juni = new Map(res.map(r => [String(+r["馬番"]), num(r["着順"])]));
      const n = res.length;
      const q = rv ? predictionQuality(rows, res, rv) : null;
      if (q) x.q.push(q.score);
      // 本命(予想1位)の結果と、予想で付けていた見込み
      const h = rows.find(r => num(r["平均_順位"]) === 1);
      // 比べられるのは、本命が走って(取消でない)勝率・3着内の見込みがあるレースだけ(Codex Rv)
      const hk = h ? juni.get(String(+h.umaban)) : null, hw = num(h?.["平均_勝率"]), h3 = num(h?.["平均_3着内"]);
      if (h && hk != null && hk >= 1 && hw != null && h3 != null) {
        x.hN++;
        if (hk === 1) x.hWin++; if (hk <= 3) x.hTop3++;
        x.hExpWin += hw; x.hExpTop3 += h3;
      }
      // 比べる用: 1番人気の結果
      const f = res.find(r => num(r["人気"]) === 1);
      if (f) { x.nN++; const k = num(f["着順"]); if (k === 1) x.nWin++; if (k != null && k >= 1 && k <= 3) x.nTop3++; }
      // 勝ち馬と3着内の馬に付けていた予想順位
      const top3 = res.filter(r => { const k = num(r["着順"]); return k != null && k >= 1 && k <= 3; });
      for (const r of top3) {
        const pr = pred.get(String(+r["馬番"])), rank = num(pr?.["平均_順位"]);
        if (rank != null) {   // 予想順位が無い馬も、4角・上がり・馬番は数える(Codex Rv)
          if (num(r["着順"]) === 1) { x.wRank.push(rank); if (rank <= 3) x.wIn3++; }
          x.t3N++; if (rank <= 3) x.t3In3++;
        }
        const pp = num(pr?.["4角の番手"]), ap = lastPos(r);
        if (pp != null && ap != null) x.pos.push(ap - pp);
        const pu = num(pr?.["上がり3Fの予想"]), au = num(r["上がり3F"]);
        if (pu != null && au != null) x.up.push(au - pu);
        x.lane.push(num(r["馬番"]) / n);
      }
      // 決着の形(回顧と同じ: 1〜3着のうち4角で前だった頭数)
      const cs = top3.map(lastPos).filter(v => v != null);
      if (cs.length >= 3) { const fr = cs.filter(v => v <= Math.max(3, Math.round(n * 0.25))).length; x.shape[fr >= 2 ? 0 : fr === 1 ? 1 : 2]++; }
      // ペース(前半1000m)と勝ちタイムのずれ(実際 − 予想)
      const t1 = num(rv?.["前半1000m"]), t1p = num(rows[0]["前半1000mの予想"]);
      if (t1 != null && t1p != null) x.pace.push(t1 - t1p);
      const w = num(rv?.["勝ちタイム"]), wp = num(state.info.get(rid)?.["勝ちタイムの予想"]);
      if (w != null && wp != null) x.time.push(w - wp);
    }
    // 気づいたこと(はっきりした差だけ。レース数が少ないうちは目安)
    const notes = [];
    const qa = mean(x.q);
    if (x.done) {
      if (qa != null) notes.push(qa >= 60 ? "予想はよく当たっている" : qa <= 40 ? "予想は外れ気味" : "");
      if (x.hN >= 3 && x.hTop3 - x.hExpTop3 <= -1) notes.push("本命が見込みより走っていない");
      if (x.hN >= 3 && x.hTop3 - x.hExpTop3 >= 1) notes.push("本命が見込み以上に走っている");
      if (x.wRank.length >= 3 && mean(x.wRank) >= 6) notes.push("下位評価の馬の勝ちが多い");
      const pm = mean(x.pos); if (x.pos.length >= 6 && pm <= -1.5) notes.push("予想より前で運んだ馬が好走"); if (x.pos.length >= 6 && pm >= 1.5) notes.push("予想より後ろからの馬が好走");
      const um = mean(x.up); if (x.up.length >= 6 && um <= -0.5) notes.push("上がりが予想より速い"); if (x.up.length >= 6 && um >= 0.5) notes.push("上がりが予想よりかかっている");
      const pa = mean(x.pace); if (x.pace.length >= 3 && pa <= -0.5) notes.push("ペースが予想より速め"); if (x.pace.length >= 3 && pa >= 0.5) notes.push("ペースが予想より遅め");
      const sh = x.shape[0] + x.shape[1] + x.shape[2]; if (sh >= 3 && x.shape[0] / sh >= 0.6) notes.push("前残りが多い"); if (sh >= 3 && x.shape[2] / sh >= 0.6) notes.push("差し・追込の決着が多い");
      const ln = mean(x.lane); if (x.lane.length >= 6 && ln < 0.42) notes.push("内の馬番が上位に多い"); if (x.lane.length >= 6 && ln > 0.6) notes.push("外の馬番が上位に多い");
    }
    x.notes = notes.filter(Boolean);
    return x;
  });
  const any = cols.some(c => c.done);
  let h = `<div class="card day-fold" data-shut="0" data-sec="trend"><h3>本日の予想と結果の傾向${any ? updTag(["結果", "回顧"], rids.filter(rid => state.results.has(rid))) : ""}</h3>`;
  if (!any) return h + `<div class="muted">まだ終わったレースがありません。レースの結果が出ると、場ごとに予想と結果の差をまとめます。</div></div>`;
  const cell = f => cols.map(c => `<td class="n">${c.done ? f(c) : "-"}</td>`).join("");
  const ratio = (a, b) => b ? `${a}/${b}` : "-";
  const row = (label, tip, f) => `<tr><th style="text-align:left;font-weight:500" title="${esc(tip)}">${label}</th>${cell(f)}</tr>`;
  h += `<div class="scroll"><table><tr><th></th>${cols.map(c => `<th class="n">${esc(jyoName(c.j))}<br><small class="muted">${Object.entries(c.surf).map(([s, k]) => `${esc(s.replace("ダート", "ダ"))}${k}`).join("・")}</small></th>`).join("")}</tr>` +
    row("終わったレース", "結果が出たレース数 / その日のレース数", c => `${c.done}/${c.all}`) +
    row("予想の質(平均)", "レース回顧の予想の質(0〜100。50 がふつう)の平均。かっこは 60 以上・40 以下のレース数", c => { const m = mean(c.q); return m == null ? "-" : `<b>${Math.round(m)}</b> <small class="muted">(良${c.q.filter(v => v >= 60).length}・外${c.q.filter(v => v <= 40).length})</small>`; }) +
    row("本命の勝ち", "予想1位の馬が勝った数。かっこは予想で付けていた勝率の合計(見込みの勝ち数)", c => c.hN ? `${c.hWin}<small class="muted">(見込み ${c.hExpWin.toFixed(1)}${c.hN < c.done ? `・${c.hN}R` : ""})</small>` : "—") +
    row("本命の3着内", "予想1位の馬が3着以内に来た数。かっこは予想の3着内の確率の合計", c => c.hN ? `${c.hTop3}<small class="muted">(見込み ${c.hExpTop3.toFixed(1)}${c.hN < c.done ? `・${c.hN}R` : ""})</small>` : "—") +
    row("1番人気の勝ち・3着内", "比べる用。1番人気の馬の結果", c => c.nN ? `${c.nWin}・${c.nTop3}` : "-") +
    row("勝ち馬の予想順位", "勝ち馬に付けていた予想順位の平均。かっこは予想3位以内から勝った数", c => c.wRank.length ? `${mean(c.wRank).toFixed(1)}位<small class="muted">(3位内 ${ratio(c.wIn3, c.wRank.length)})</small>` : "-") +
    row("3着内の馬を予想3位内に", "1〜3着の馬のうち、予想3位以内に入れていた頭数", c => ratio(c.t3In3, c.t3N)) +
    row("3着内の馬の4角", "1〜3着の馬の4角の番手の、実際 − 予想の平均。マイナスは予想より前で運んだ", c => c.pos.length ? sg(mean(c.pos)) + "番手" : "-") +
    row("3着内の馬の上がり", "1〜3着の馬の上がり3Fの、実際 − 予想の平均(秒)。マイナスは予想より速い", c => c.up.length ? sg(mean(c.up)) + "秒" : "-") +
    row("ペースのずれ", "前半1000m の実際 − 予想の平均(秒)。マイナスは予想より速い。前半1000m が出せる距離のレースだけ", c => c.pace.length ? `${sg(mean(c.pace))}秒<small class="muted">(${c.pace.length}R)</small>` : "-") +
    row("勝ちタイムのずれ", "勝ちタイムの実際 − 予想の平均(秒)。マイナスは予想より速い", c => c.time.length ? `${sg(mean(c.time))}秒<small class="muted">(${c.time.length}R)</small>` : "-") +
    row("決着の形", "1〜3着のうち4角で前にいた頭数から(回顧と同じ)。前残り・混在・差し追込のレース数", c => `${c.shape[0]}・${c.shape[1]}・${c.shape[2]}`) +
    row("3着内の馬番", "1〜3着の馬番 ÷ 頭数の平均(0 に近いほど内、1 に近いほど外。0.5 前後がふつう)", c => c.lane.length ? mean(c.lane).toFixed(2) : "-") +
    `<tr><th style="text-align:left;font-weight:500">気づいたこと</th>${cols.map(c => `<td style="font-size:12px;min-width:120px">${c.notes.length ? c.notes.map(esc).join("<br>") : '<span class="muted">目立った差なし</span>'}</td>`).join("")}</tr>` +
    `</table></div><div class="note">その日に結果が出たレースだけで、予想(✓で外す前の今の予想 CSV)と結果の差を場ごとにまとめたもの。` +
    `「気づいたこと」ははっきりした差だけを出す目安で、レース数が少ないうちはぶれやすい。表示だけで、モデルの学習・評価・選択には使わない。</div></div>`;
  return h;
}
function renderDayPage(date) {
  pauseRacePopouts();
  // 日別ページ: 馬場傾向の予想(場のタブ・芝ダ別)/ 見送り推奨(仮。場のタブ)/ 購入した馬券(集計付き)。
  // 読み込んだ CSV(state)から作るので、days/ の HTML(iframe)ではなく、メインの領域に直接出す
  const label = `${+date.slice(0, 4)}年${+date.slice(4, 6)}月${+date.slice(6, 8)}日`;
  const rids = sortedRaces().filter(rid => rid.slice(0, 8) === date);
  const jyos = [...new Set(rids.map(rid => rid.slice(8, 10)))];
  const jyoName = j => JYO[j] || j;
  const raceNo = rid => `${jyoName(rid.slice(8, 10))} ${+rid.slice(14, 16)}R`;
  const raceLink = rid => `<a href="#" class="dayRace" data-rid="${rid}">${raceNo(rid)}</a>`;
  const jyoTabs = (key, cur) => `<div class="tabs dayTabs" data-k="${key}">` +
    jyos.map(j => `<button data-j="${j}" class="${j === cur ? "on" : ""}">${esc(jyoName(j))}</button>`).join("") + `</div>`;
  const pick = key => jyos.includes(state[key]) ? state[key] : jyos[0];
  const surf = rid => state.info.get(rid)?.["芝ダ"] || state.races.get(rid)?.[0]?.["芝ダ"] || "不明";
  let h = `<div class="card"><h2 style="margin:0">${ymdw(date)} の日別ページ</h2><div class="muted">${label}・${jyos.map(jyoName).join("・") || "レースなし"}・${rids.length}レース</div></div>`;

  // 1. 1日を通した馬場傾向の予想(場ごと・芝ダ別)。予想 CSV の馬場傾向の列は同じ場・芝ダのレースで同じ値なので、芝ダごとにまとめて出す
  const bj = pick("dayBiasJyo");
  h += `<div class="card day-fold" data-shut="1" data-sec="baba"><h3>馬場傾向の予想(1日を通して)（仮）${updTag("予想", rids)}</h3>` + jyoTabs("dayBiasJyo", bj);
  const bRids = rids.filter(rid => rid.slice(8, 10) === bj);
  const surfaces = [...new Set(bRids.map(surf))].sort((a, b) => ["芝", "ダート", "障害"].indexOf(a) - ["芝", "ダート", "障害"].indexOf(b));
  // この場の全レース(最終レースまで)の結果がそろったら、実際の馬場傾向と予想の当否を出す
  const venueDone = bRids.length > 0 && bRids.every(rid => state.results.has(rid));
  const sg = v => `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
  const bias = surfaces.map(s => {
    const rs = bRids.filter(rid => surf(rid) === s).sort();
    const r0 = state.races.get(rs[0])[0], src0 = state.info.get(rs[0]) || {};
    const act = s === "障害" ? null : dayBiasActual(rs);
    const final = venueDone && act && act.done === rs.length;
    let hit = 0, near = 0, judged = 0;
    const cellOf = lab => {
      const g = BIAS.find(x => x[0] === lab);
      if (!g || num(r0[g[1]]) == null) return null;
      const [, c] = g, gcol = g[2];
      const vals = rs.map(rid => num(state.races.get(rid)[0][c])).filter(v => v != null);
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const guide = r0[gcol] || "", i = guide.indexOf("(");
      const word = i > 0 ? guide.slice(0, i) : guide, why = i > 0 ? guide.slice(i + 1, -1) : "";
      const src = r0[`${lab}の確度`] ? r0 : src0;
      const axis = lab.includes("内外") ? "inner" : "front";
      const j = final && act[axis] != null ? biasJudge(axis, word, act[axis], biasNorm(guide)) : null;
      if (j) { judged++; if (j.mark === "○") hit++; if (j.mark === "△") near++; }
      return { v: (lo + hi) / 2, lo, hi, guide, html: `<span title="${esc(why)}${hi - lo >= 0.0005 ? `。レースで違う(目安は${raceNo(rs[0])}のもの)` : ""}"><b>${hi - lo < 0.0005 ? sg(lo) : `${sg(lo)}〜${sg(hi)}`}</b>` +
        (word ? `<br><span class="chip ${biasTone(word)}">${esc(word)}</span>` : "") + confChip(src, lab) +
        (j ? ` <span class="chip ${j.mark === "○" ? "up" : j.mark === "△" ? "gray" : "down"}" title="${esc(j.why)}">${{ "○": "○ 合っていた", "△": "△ 向きは合っていた", "×": "× 外れ" }[j.mark]}</span>` : "") + `</span>` };
    };
    const dItems = BP_ITEMS.map(([n, color]) => ({ name: n, color, inner: cellOf(n + "の内外"), front: cellOf(n + "の前後") })).filter(x => x.inner || x.front);
    const dNorm = { inner: biasNorm(dItems.find(x => x.inner)?.inner.guide || ""), front: biasNorm(dItems.find(x => x.front)?.front.guide || "") };
    const historyTrail = blockTrail(date, bj, s);
    const items = dItems.length ? biasPanel(dItems, dNorm, act?.done && (act.inner != null || act.front != null) ? { inner: act.inner, front: act.front, name: final ? "この日の結果" : "この日の結果(途中)" } : null, stateBiasPts(rs[0]), "馬場傾向マップ",
      blockTrail(date, bj, s)) : "";
    // 実際の馬場傾向(結果)。場の最終レースまで結果がそろうまでは「確定前」(途中の値は薄く出す)
    let res = "";
    if (act) {
      const norm = { inner: biasNorm(r0[BIAS[0][2]] || ""), front: biasNorm(r0[BIAS[1][2]] || "") };
      const show = axis => act[axis] == null ? "-" : `<b>${sg(act[axis])}</b> <span class="chip ${final ? "" : "gray"}">${esc(biasWord(axis, act[axis] - norm[axis]))}</span>`;
      res = `<div class="pace day-bias-result"><div class="pl">結果(この日)</div><div>` +
        (final ? `<span class="chip up">確定</span> ${judged} 項目のうち ○ <b>${hit}</b>${near ? `・△ <b>${near}</b>` : ""}・× <b>${judged - hit - near}</b>` :
          `<span class="chip warn">確定前</span> <span class="muted">結果の出たレース ${act.done} / ${rs.length}${venueDone ? "" : `(場の全 ${bRids.length}レースの結果がそろったら判定)`}</span>`) +
        (act.done ? `<div${final ? "" : ` class="muted"`}>内外 ${show("inner")}・前後 ${show("front")}${final ? "" : "(途中の値)"}</div>` : "") + `</div></div>`;
    }
    // 時計(11/23): レースごとの勝ちタイムの予想・結果の、基準との差(%)。予想は幅、結果は結果の出たレースの平均
    const cks = rs.map(clockPct), cp = cks.map(c => c.pred).filter(v => v != null), ca = cks.map(c => c.act).filter(v => v != null);
    const cAvg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const cavgNo = rid => +rid.slice(14, 16);
    const dayC = clockMean(cks.map((c, i) => ({ no: cavgNo(rs[i]), v: c.act })).filter(x => x.v != null), s);
    const clockItem = !cp.length && !ca.length ? "" : `<div class="pace"><div class="pl">${date === new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "") ? "今日" : "この日"}の${esc(s)}の時計</div><div>${dayClockText(dayC, "結果の出たレース")}` +
      `<div class="note" style="margin:0">${DAY_CLOCK_NOTE}</div></div></div>` + (!cp.length ? "" : `<div class="pace"><div class="pl">勝ちタイムの予想</div><div>${cp.length}レースの平均 <b>${pctFmt(cAvg(cp))}</b> ${clockChip(cAvg(cp), "予想")} <span class="muted">それぞれのコースの過去3年の平均と比べて</span>` +
      clockGraph([Math.min(...cp), Math.max(...cp)], cAvg(ca), [
        ...cks.map((c, i) => c.pred == null ? null : { v: c.pred, label: `${+rs[i].slice(14, 16)}R の予想` }).filter(Boolean),
        ...cks.map((c, i) => c.act == null ? null : { v: c.act, label: `${+rs[i].slice(14, 16)}R の結果`, actual: true }).filter(Boolean),
        { v: cAvg(cp), label: "予想の平均", mean: true }
      ]) +
      `<div class="note" style="margin:0">青い小点は各レースの予想、黄色い小点は各レースの結果、白縁の青い点は予想の平均、黄色い◆は結果の平均。プラスは遅い。予想にはクラスやメンバーの強さも入るので、馬場の速さは上の「時計」を参照</div></div></div>`);
    const measurementRow = rs.map(rid => state.races.get(rid)?.[0]).find(r => r && ["含水率_ゴール前", "含水率_4角", "クッション値"].some(k => num(r[k]) != null)) || r0;
    // 芝の本日のコース(仮柵 A〜E)。12/21 ユーザーの指示「日別の馬場予想の芝に本日のコース設定を表示して」
    const railOf = rid => String(state.races.get(rid)?.[0]?.["仮柵"] ?? "").trim();
    const rails = s === "芝" ? [...new Set(rs.map(railOf).filter(Boolean))] : [];
    // 日数は仮柵が1つのときだけ、その仮柵の行から(仮柵が混ざる日は出さない。12/21 Codex Rv)
    const railDays = rails.length === 1 ? rs.filter(rid => railOf(rid) === rails[0]).map(rid => num(state.races.get(rid)?.[0]?.["仮柵を替えて何日目"])).find(v => v != null) : null;
    const railChip = rails.length ? ` <span class="chip" title="芝のコース区分(仮柵の位置)。A がいちばん内で、B・C… と外へ。${railDays != null ? `今の位置になって ${railDays} 日目の開催日。` : ""}">${esc(rails.map(x => x + "コース").join("・"))}${railDays != null ? `(${railDays}日目)` : ""}</span>` : "";
    return `<div class="day-bias"><h4 style="margin:4px 0">${esc(s)}${railChip}<span class="muted" style="font-weight:400">(${rs.length}レース: ${rs.map(rid => +rid.slice(14, 16) + "R").join("・")})</span></h4>` +
      babaMeasurement(measurementRow) + goingRow(rs[0], s, rs.map(rid => state.races.get(rid)?.[0]?.["予想時の馬場状態"])) + babaCompare(rs[0]) + res + clockItem + clockCompare(rs[0]) + (items ? items + biasEvidence(state.races.get(rs[0])?.[0], state.info.get(rs[0]), blockTrail(date, bj, s)) : `<span class="muted">馬場傾向の列がありません</span>`) + `</div>`;
  }).join("");
  h += (bias ? `<div class="day-bias-list">${bias}</div>`   /* 芝 → ダートの順に縦に並べる(11/23 ユーザーの指示) */ : `<div class="muted">この場のレースがありません。</div>`) +
    `<div class="note">予想 CSV の馬場傾向の列(3着以内の馬の位置の平均 − 全馬の平均。マイナスなら内・前が有利)を、場・芝ダごとにまとめたもの。` +
    `前の開催日までのレースから出す値なので、同じ場・芝ダならふつうはその日のどのレースでも同じ(違うときは幅で出す)。<br>` +
    `<b>結果</b>: 結果 CSV(馬番・通過順)から同じ定義で出したその日の値(内外 = 3着以内の馬の 馬番÷頭数 の平均 − 全馬の平均、` +
    `前後 = 3着以内の馬の 最初のコーナーの順位÷頭数 の平均 − 全馬の平均。レースごとに出して、場・芝ダの全レースで平均。障害は除く)。` +
    `<b>合っていたか</b>: 結果からそのコースのふだんの値(目安の「ふだん」)を引いた差の向きと、予想の向き(いつもより内/外・前/後ろ有利)が同じなら ○` +
    `(向きは同じでも差が ±${BIAS_FLAT} 未満でふだん並みなら △)、違えば ×。予想が「いつも並み」のときは、差が ±${BIAS_FLAT} 未満なら ○。場の最終レースまで結果がそろうまでは「確定前」。結果は表示だけで、モデルには使わない。</div></div>`;

  // 2. 見送り推奨のレース(場ごと)
  // 判定は資金配分案と同じ(この日の予算 ÷ 対象のレース数 の額の区分。推奨買い目がまだ無いレースは同じ自信・混戦の組の別のレースの値で仮に)
  const sj = pick("daySkipJyo");
  const sRids = rids.filter(rid => rid.slice(8, 10) === sj);
  const skipJ = skipJudge(date);
  const judged = sRids.map(rid => [rid, skipJ(rid)]);
  const tierNames = [...new Set(judged.map(([, x]) => x?.tier).filter(Boolean))];
  const tierName = tierNames.join("・") || "〜500円";
  // 優先順位で絞る(2026-11-21 ユーザーの指示): 推奨レースのうち、この日(全場)の順位で選んだ数に入らないレースも見送りにする
  const skSel = prioSel("skipSel", "all");   // 最初は「全部」(今までと同じ)
  const skDiff = diffOn("diffSkip");
  const skRank = prioRank(fundPlan(date, { ...fundOf(date), budget: fundOf(date).budget || 5000, picks: {}, past: true, offJyo: [], diffOnly: skDiff }));
  const skKeep = new Set(skRank.slice(0, prioCount(skSel, skRank.length)).map(x => x.rid));
  const skPos = new Map(skRank.map((x, i) => [x.rid, i + 1]));
  for (const j of judged) if (j[1] && !j[1].skip && skDiff) {
    const same = favSame(j[0]);
    if (same !== false) j[1] = { ...j[1], skip: true, outFav: diffReason(same) };
  }
  for (const j of judged) if (j[1] && !j[1].skip && skPos.has(j[0]) && !skKeep.has(j[0])) j[1] = { ...j[1], skip: true, outRank: skPos.get(j[0]) };
  const sBlocked = sRids.filter(rid => { const r0 = state.races.get(rid)?.[0]; return r0 && !("見送り" in r0) && raceBlocked(rid); });   // A2
  const skips = judged.filter(([, x]) => x?.skip), unknown = judged.filter(([rid, x]) => !x && !sBlocked.includes(rid));
  const fromCsv = judged.some(([, x]) => x?.src === "csv");
  h += `<div class="card day-fold"><h3>見送り推奨のレース（仮）${updTag(["推奨買い目", "予想"], rids)}</h3>` + jyoTabs("daySkipJyo", sj) +
    `<div class="tabs" style="margin-bottom:8px"><span class="muted" style="align-self:center;margin-right:6px">買うレース:</span>` +
    PRIO_SELS.map(([k, l]) => `<button class="simBtn${k === skSel ? " on" : ""}" data-k="skipSel" data-v="${k}">${l}</button>`).join("") +
    `<span class="muted" style="align-self:center;margin-left:6px">この日の推奨 ${skRank.length}レースのうち ${skKeep.size}レースを買い、ほかは見送り</span></div>` +
    `<div class="tabs" style="margin-bottom:8px">${diffBtns("diffSkip")}</div>` +
    `<div class="kpis" style="margin:0 0 8px">${kpi(`${skips.length} / ${sRids.length}`, "見送り推奨（仮） / この場のレース")}` +
    (unknown.length ? kpi(unknown.length, "推奨買い目がまだ無い(判定できない)") : "") +
    (sBlocked.length ? kpi(sBlocked.length, "取消などで判定しない") : "") + `</div>`;
  if (skips.length) {
    h += `<div class="scroll"><table><tr><th>レース</th><th>発走</th><th>コース</th><th>レース名</th><th class="n" title="自信・混戦とも100段階(レース一覧・個別レースと同じ。上にのせると10段階)">自信<small>/100</small></th><th class="n" title="100段階。推奨表の組分けは10段階(上にのせると出る)">混戦<small>/100</small></th>` +
      (fromCsv ? `<th>理由</th>` : `<th>おすすめの買い方(${esc(tierName)})</th><th class="n">過去の回収率</th><th class="n">確かめの回収率</th>`) + `</tr>`;
    for (const [rid, x] of skips) {
      const r0 = state.races.get(rid)[0], inf = state.info.get(rid) || {}, c = confLevel(state.races.get(rid));
      h += `<tr><td>${raceLink(rid)}</td><td>${hhmm(r0.hasso_time)}</td><td>${esc((inf["芝ダ"] || "") + (inf["距離"] || ""))}</td><td>${esc(inf["レース名"] || "")}</td>` +
        `<td class="n" title="10段階で ${c?.lv ?? "-"}">${c?.score ?? "-"}</td>${mixCell(r0)}` +
        (x.outFav ? `<td colspan="${fromCsv ? 1 : 3}">${esc(x.outFav)}</td>` : x.outRank ? `<td colspan="${fromCsv ? 1 : 3}">優先順位の外(この日の ${x.outRank}位)</td>` : fromCsv ? `<td>${esc(x.why || "")}</td>` : `<td>${esc(x.how || "")}${x.pending ? ` <span class="chip gray" title="推奨買い目がまだ無いので、同じ自信・混戦の組の ${esc(raceName(x.borrowed))} の値">仮</span>` : ""}</td>` +
          `<td class="n">${x.past ?? "-"}%</td><td class="n"><span class="down">${x.honest}%</span></td>`) + `</tr>`;
    }
    h += `</table></div>`;
  } else h += `<div class="muted">${sRids.length && unknown.length + sBlocked.length === sRids.length && unknown.length ? "推奨買い目の CSV が無いので判定できません。" : "この場に見送り推奨のレースはありません。"}</div>`;
  h += blockedNote(sBlocked, raceLink, "見送り推奨の判定");   // A2: どのレースを外したか
  h += `<div class="note">${fromCsv ? "予想 CSV の「見送り」の列で決めたもの。" :
    `<b>暫定の決め方</b>: 下の資金配分案と同じ。この日の予算 ÷ 対象のレース数 の額が入る区分(いまは ${esc(tierName)}。予算が空なら 〜500円)の推奨買い目「おすすめ」の、` +
    `4年で選んで残りの1年で確かめた回収率(確かめの回収率)が ${SKIP_ROI}% 未満のレースを見送りにしている。` +
    `その区分が見送り(予想1位の予想の確度が低いレースの 600円以上)のレースも見送り。推奨買い目がまだ無いレースは、同じ自信・混戦の組の別のレースの値で仮に判定する(「仮」)。` +
    `予想 CSV に「見送り」の列(と「見送りの理由」)ができたら、そちらを使う。`}` +
    `「買うレース」で絞ると、残りの推奨レースに見込みの回収率と期待値の平均で順位を付け(この日の全場で)、選んだ数に入らないレースも見送りにする。</div></div>`;

  // 3. 資金配分案（仮）(発走前のレースに予算を配る)
  h += renderFund(date, raceLink);
  h += renderWin5(date);   // WIN5 の買い目の提案(12/23)

  // 4. 購入した馬券(個別レースページの買い目候補から「購入した馬券に送る」で送ったもの)
  const bought = boughtOf(date), tc = new Map();
  let cost = 0, evBack = 0, evCost = 0, setCost = 0, setBack = 0;
  const setRaces = new Set(), allRaces = new Set();
  const rows = bought.map((x, i) => {
    const { p, o } = ticketValue(x.rid, x.kind, x.t, tc);
    const s = ticketSettlement(x.rid, x.kind, x.t, x.amount);
    const excluded = s.status === "返還" ? "" : ticketExclusion(state.races.get(x.rid), x);   // 返還が決まった馬券は、購入額にも払戻にも入れる(12/29 Codex Rv)
    const out = !!excluded && excluded !== "取消扱い";   // 買ったあとの取消は、返還が決まるまで結果待ちとして購入額に数える(12/29 Codex Rv 3)
    const settled = !excluded && s.back != null;
    const back = settled ? s.back : null;
    if (!out) cost += x.amount; if (!out && x.amount > 0) allRaces.add(x.rid);
    if (p != null && o) { evBack += p * o * x.amount; evCost += x.amount; }
    if (settled && x.amount > 0) { setCost += x.amount; setBack += back; setRaces.add(x.rid); }
    return { ...x, i, p, o, settled, back, excluded, out, settlement: s };
  }).sort((a, b) => a.rid.localeCompare(b.rid) || a.i - b.i);
  h += `<div class="card day-fold" data-sec="bought"><h3>購入した馬券</h3>`;
  // 買い目編集モード(11/28 ユーザーの指示): ✓のときだけ金額の変更・×で消すができる
  if (bought.length) h += `<label class="calc" style="display:block;margin:0 0 6px"><input type="checkbox" id="boughtEdit" ${state.boughtEdit ? "checked" : ""}> 買い目編集モード(金額の変更、1点・レースごと・全部の削除)</label>`;
  if (!bought.length) h += `<div class="muted">まだありません。個別レースページの「買い目候補」の欄で「→ 購入した馬券に送る」を押すと、ここに出ます。</div>`;
  else {
    // 並び: 総投資金額 → 期待値(予想の上の見込み。結果ではない)→ 実際の結果(払戻の CSV)。期待値と結果は枠で分けて見出しを付ける
    h += `<div class="bought-kpis">` +
      `<div class="kpis">` + kpi(`${cost.toLocaleString()}円`, `総投資金額(${rows.filter(x => x.amount > 0 && !x.out).length}点・${allRaces.size}レース${rows.some(x => x.out) ? "。出走馬・発売条件を確認できない馬券は集計外" : ""})`) + `</div>` +
      `<div class="kgroup kg-ev"><div class="kg-h">期待値(予想の上の見込み。結果ではない)</div><div class="kpis">` +
      kpi(evCost ? `${Math.round(evBack).toLocaleString()}円` : "-", `払戻の期待値${evCost < cost ? `(オッズのある ${evCost.toLocaleString()}円分)` : ""}`) +
      kpi(evCost ? `<span class="${evBack / evCost >= 1 ? "hi" : ""}">${fix(evBack / evCost * 100)}%</span>` : "-", "回収率の期待値") + `</div></div>` +
      `<div class="kgroup kg-res"><div class="kg-h">実際の結果(結果の出たレース)</div><div class="kpis">` +
      // 総回収額: 結果の出たレースの払戻の合計(当たった馬券の 100円あたりの払戻 × 金額 ÷ 100)と、総投資金額との差(収支)
      kpi(setCost ? `<span class="${setBack >= setCost ? "hi" : ""}">${Math.round(setBack).toLocaleString()}円</span>` : "-",
        setCost ? `総回収額(${setRaces.size}レース。収支 ${setBack - setCost >= 0 ? "+" : "−"}${Math.abs(Math.round(setBack - setCost)).toLocaleString()}円${setCost < cost ? `・結果待ち ${(cost - setCost).toLocaleString()}円分は入れない` : ""})` : "総回収額(結果が出たら出す)") +
      kpi(setCost ? `<span class="${setBack >= setCost ? "hi" : ""}">${fix(setBack / setCost * 100)}%</span>` : "-",
        setCost ? `回収率(${setCost.toLocaleString()}円 → ${Math.round(setBack).toLocaleString()}円)` : "回収率(結果が出たら出す)") + `</div></div></div>`;
    // レースごと・フォーメーションごとにまとめる。レース合計・場合計の列。レース・結果・金額・レース合計で並べ替え(11/23 ユーザーの指示)
    const bs = state.boughtSort || { k: "race", dir: 1 };
    const raceSum = new Map(), raceBack = new Map(), jyoSum = new Map(), jyoOf = rid => rid.slice(0, 8) + rid.slice(8, 10);
    for (const r of rows) {
      raceSum.set(r.rid, (raceSum.get(r.rid) || 0) + (r.out ? 0 : r.amount || 0));
      if (r.settled) raceBack.set(r.rid, (raceBack.get(r.rid) || 0) + (r.back || 0));
      jyoSum.set(jyoOf(r.rid), (jyoSum.get(jyoOf(r.rid)) || 0) + (r.out ? 0 : r.amount || 0));
    }
    const rowVal = r => bs.k === "res" ? (r.settled ? r.back || 0 : -1) : bs.k === "amt" ? r.amount || 0 : 0;
    const raceVal = rid => bs.k === "res" ? (raceBack.has(rid) ? raceBack.get(rid) : -1) : bs.k === "amt" || bs.k === "rsum" ? raceSum.get(rid) || 0 : 0;
    const raceOrder = [...new Set(rows.map(r => r.rid))].sort((a, b) => bs.k === "race" ? bs.dir * a.localeCompare(b) : bs.dir * (raceVal(a) - raceVal(b)) || a.localeCompare(b));
    const formOrder = new Map(); rows.forEach(r => { const k = r.rid + "|" + (r.form || ""); if (!formOrder.has(k)) formOrder.set(k, formOrder.size); });
    rows.sort((a, b) => raceOrder.indexOf(a.rid) - raceOrder.indexOf(b.rid) || formOrder.get(a.rid + "|" + (a.form || "")) - formOrder.get(b.rid + "|" + (b.form || ""))
      || (bs.k === "res" || bs.k === "amt" ? bs.dir * (rowVal(a) - rowVal(b)) : 0) || a.i - b.i);
    const sh = (k, label, cls = "n") => `<th class="${cls} bosort" data-k="${k}" style="cursor:pointer" title="押すとこの順に並べる(もう一度で逆)">${label}${bs.k === k ? (bs.dir > 0 ? " ▲" : " ▼") : ""}</th>`;
    h += `<div class="scroll" style="max-height:520px;overflow-y:auto"><table class="basket-table"><tr>${sh("race", "レース", "")}<th>フォーメーション</th><th>券種</th><th>買い目</th>${sh("amt", "金額")}<th class="n">確率</th>` +
      `<th class="n">オッズ</th><th class="n">期待値</th><th class="n">払戻の期待値</th>${sh("res", "結果")}${sh("rsum", "レース合計")}<th class="n" title="同じ競馬場のこの日の購入金額の合計">場の合計</th><th></th></tr>`;
    // 同じ値が続く行をまとめる(rowspan)
    const span = (k, key) => { let n = 1; while (k + n < rows.length && key(rows[k + n]) === key(rows[k])) n++; return n; };
    const first = (k, key) => k === 0 || key(rows[k - 1]) !== key(rows[k]);
    const kRace = r => r.rid, kForm = r => r.rid + "|" + (r.form || ""), kJyo = r => jyoOf(r.rid);
    rows.forEach((r, k) => {
      const lower = r.kind === "複勝" || r.kind === "ワイド", sep = CALC_KINDS[r.kind]?.[1] && r.t.length > 1 ? "→" : "-";
      const cRace = first(k, kRace) ? `<td class="bform" rowspan="${span(k, kRace)}">${raceLink(r.rid)}${state.boughtEdit ? `<div style="margin-top:4px"><button class="boughtRaceDel" data-rid="${r.rid}" title="このレースの購入した馬券をまとめて一覧から消す">まとめて消す</button></div>` : ""}</td>` : "";
      const cForm = first(k, kForm) ? `<td class="bform" rowspan="${span(k, kForm)}">${r.form ? esc(r.form).replace(/ \/ /g, "<br>") : `<span class="dim">-</span>`}${span(k, kForm) > 1 ? `<div class="dim">${rows.slice(k, k + span(k, kForm)).filter(x => !x.out).length}点</div>` : ""}</td>` : "";
      const rb = raceBack.get(r.rid);
      const cRsum = first(k, kRace) ? `<td class="n bform" rowspan="${span(k, kRace)}"><b>${(raceSum.get(r.rid) || 0).toLocaleString()}円</b>${rb != null ? `<div class="${rb ? "hi" : "dim"}">払戻 ${Math.round(rb).toLocaleString()}円</div>` : ""}</td>` : "";
      const cJyo = first(k, kJyo) ? `<td class="n bform" rowspan="${span(k, kJyo)}">${(jyoSum.get(jyoOf(r.rid)) || 0).toLocaleString()}円<div class="dim">${esc(JYO[r.rid.slice(8, 10)] || "")}</div></td>` : "";
      h += `<tr class="${r.amount ? "" : "dim"}${!r.excluded && r.settlement.status === "的中" ? " hit" : ""}">${cRace}${cForm}<td>${esc(r.kind)}</td><td><b>${esc(r.t.join(sep))}</b></td>` +
        (state.boughtEdit ? `<td class="n"><input class="odds boughtAmt" data-i="${r.i}" type="number" min="0" step="100" value="${r.amount}" style="width:90px"> 円</td>` : `<td class="n">${(r.amount || 0).toLocaleString()}円</td>`) + `<td class="n">${r.p != null ? pct(r.p, 2) : "-"}</td>` +
        `<td class="n">${r.o ? fix(r.o) + (lower ? "〜" : "") : `<span class="dim">オッズなし</span>`}</td><td class="n">${r.o && r.p ? evCell(r.o, 1 / r.p) : ""}</td>` +
        `<td class="n">${r.o && r.p != null ? Math.round(r.p * r.o * r.amount).toLocaleString() + "円" : "-"}</td>` +
        `<td class="n">${r.excluded ? `<span class="dim">${esc(r.excluded)}</span>` : !r.amount ? `<span class="dim">買わない</span>` : esc(settlementText(r.settlement))}</td>` + cRsum + cJyo +
        `<td>${state.boughtEdit ? `<button class="boughtDel" data-i="${r.i}" title="この馬券を一覧から消す">×</button>` : ""}</td></tr>`;
    });
    h += `</table></div>` + (state.boughtEdit ? `<div class="calc" style="margin-top:8px"><button id="boughtClear">この日の購入した馬券を全部消す</button></div>` : "");
  }
  h += `<div class="note">金額は馬券ごとに変えられる(100円単位に丸める。0円は「買わない」で表には残り、集計には入れない)。購入した馬券はこのブラウザに覚えておく(日付ごと)。実際の購入とはつながっていない(送ったものを買ったものとして数える)。` +
    `期待値 = オッズ × 確率(確率は補正つきの Harville の式、オッズは オッズ フォルダの CSV。複勝・ワイドは下限のオッズ)。回収率は結果(払戻の CSV)が出たレースの分だけで出す。</div></div>`;

  h += dayTrendCard(date, rids, jyos, jyoName);   // 置き場所は下で馬場傾向の予想のすぐ下に動かす

  // 5. もし推奨馬券を一日の予算X円で買ったら(2026-11-17 ユーザーの指示)
  h += renderDaySim(date, raceLink);

  const main = document.getElementById("main");
  main.innerHTML = h;
  // 並び(2026-11-22 ユーザーの指示): 馬場傾向の予想のすぐ下に購入した馬券。馬場傾向は最初たたむ(data-shut)、購入した馬券は最初開く
  // 12/20: 馬場傾向の予想のすぐ下に「本日の予想と結果の傾向」、その下に購入した馬券
  { const bb = main.querySelector('[data-sec="baba"]'), tr = main.querySelector('[data-sec="trend"]'), bo = main.querySelector('[data-sec="bought"]');
    if (bb && tr) bb.after(tr); if (bo && (tr || bb)) (tr || bb).after(bo); }
  setupCardFolds(main, ".card.day-fold");     // 見送り推奨・資金配分案は見出しを押すとたためる(このブラウザに覚えておく)
  document.body.classList.add("day-page-active");
  main.querySelectorAll(".dayTabs button").forEach(b => b.onclick = () => { state[b.parentElement.dataset.k] = b.dataset.j; renderDayPage(date); });
  main.querySelectorAll("a.dayRace").forEach(a => a.onclick = e => { e.preventDefault(); dayToRace(date, a.dataset.rid, a); });
  main.querySelectorAll("th.bosort").forEach(th => th.onclick = () => {
    const k = th.dataset.k, cur = state.boughtSort || { k: "race", dir: 1 };
    state.boughtSort = cur.k === k ? { k, dir: -cur.dir } : { k, dir: k === "race" ? 1 : -1 };
    keepScroll(() => renderDayPage(date));
  });
  { const be = document.getElementById("boughtEdit"); if (be) be.onchange = () => { state.boughtEdit = be.checked; keepScroll(() => renderDayPage(date)); }; }
  main.querySelectorAll("input.boughtAmt").forEach(x => x.onchange = () => {
    const b = boughtOf(date)[+x.dataset.i];
    if (!b) return;
    b.amount = roundYen(x.value); saveBought(date);
    keepScroll(() => renderDayPage(date));
  });
  bindFund(date);
  bindWin5(date);
  main.querySelectorAll("th.simSortTh").forEach(th => th.onclick = () => { state.simSort = th.dataset.v; keepScroll(() => renderDayPage(date)); });
  main.querySelectorAll(".simBtn").forEach(b => b.onclick = () => {
    if (b.dataset.k === "simMode") setSimMode(b.dataset.v);
    else if (b.dataset.k.startsWith("diff")) setDiff(b.dataset.k, b.dataset.v === "1");
    else if (b.dataset.k === "simBudget") setSimBudget(+b.dataset.v, false);
    else state[b.dataset.k] = b.dataset.v;
    const y = window.scrollY; renderDayPage(date); window.scrollTo(0, y);
  });
  const simInput = document.getElementById("simBudgetInput");
  const applySimBudget = (defer = false) => {
    const raw = simInput.value.trim(), value = Number(raw);
    if (!raw || !Number.isFinite(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER - 100) {
      simInput.setCustomValidity("100円以上の金額を入力してください"); simInput.reportValidity(); return;
    }
    simInput.setCustomValidity("");
    setSimBudget(Math.max(100, Math.round(value / 100) * 100), true);
    if (defer) setTimeout(() => keepScroll(() => renderDayPage(date)), 0);
    else keepScroll(() => renderDayPage(date));
  };
  if (simInput) {
    simInput.oninput = () => simInput.setCustomValidity("");
    simInput.onchange = () => applySimBudget(true);
    simInput.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); applySimBudget(); } };
  }

  main.querySelectorAll("button.boughtDel").forEach(b => b.onclick = () => { boughtOf(date).splice(+b.dataset.i, 1); saveBought(date); keepScroll(() => renderDayPage(date)); });
  // レースごとに消す(12/27 ユーザーの指示)。買い目編集モードのときだけ、レースの欄に出す
  main.querySelectorAll("button.boughtRaceDel").forEach(b => b.onclick = () => {
    const rid = b.dataset.rid, n = boughtOf(date).filter(x => x.rid === rid).length;
    if (!confirm(`${JYO[rid.slice(8, 10)] || ""}${+rid.slice(-2)}R の購入した馬券 ${n}点を消します。よろしいですか?`)) return;
    state.bought[date] = boughtOf(date).filter(x => x.rid !== rid); saveBought(date); keepScroll(() => renderDayPage(date));
  });
  document.getElementById("boughtClear")?.addEventListener("click", () => {
    if (!confirm("この日の購入した馬券を全部消します。よろしいですか?")) return;
    state.bought[date] = []; saveBought(date); renderDayPage(date);
  });
}
// ---------- 実際の馬場傾向(結果 CSV から。features.py の _race_bias_stats と同じ定義。表示だけで、モデルには使わない) ----------
// 1レース: 内外 = 3着以内の馬の 馬番÷頭数 の平均 − 全馬の平均、前後 = 3着以内の馬の 最初のコーナーの順位÷頭数 の平均 − 全馬の平均。
// 頭数は走った馬(着順か通過順のある馬。取消・除外は入れない)。最初のコーナーは通過順のいちばん前の数字(直線のレースは無い)
function raceBiasActual(rid) {
  const res = state.results.get(rid);
  if (!res) return null;
  const run = res.filter(r => num(r["着順"]) != null || String(r["通過"] || "").trim());
  const n = run.length;
  if (!n) return null;
  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const lane = r => num(r["馬番"]) / n;
  const pos = r => { const v = num(String(r["通過"] || "").split("-")[0]); return v > 0 ? v / n : null; };
  const top = run.filter(r => num(r["着順"]) != null && num(r["着順"]) <= 3);
  const ps = run.map(pos).filter(v => v != null), tps = top.map(pos).filter(v => v != null);
  return { inner: top.length ? mean(top.map(lane)) - mean(run.map(lane)) : null,
           front: tps.length && ps.length ? mean(tps) - mean(ps) : null };
}
function dayBiasActual(rids) {
  // 場・芝ダの、結果の出たレースの平均(値の無いレースは除く)。done = 結果の出たレース数
  const xs = rids.map(raceBiasActual).filter(Boolean);
  const avg = k => { const v = xs.map(x => x[k]).filter(v => v != null); return v.length ? v.reduce((s, y) => s + y, 0) / v.length : null; };
  return { inner: avg("inner"), front: avg("front"), done: xs.length };
}
const BIAS_FLAT = 0.03;   // ふだんとの差がこれ未満なら「ふだん並み」
// 馬場傾向を1枚に(2026-11-23 ユーザーの指示「縦軸 内外・横軸 前後で1枚に」「この開催・過去の同じ週・前の開催日の3項目」)。
// items: [{ name, color, inner: {v, lo, hi, html}, front: {...} }]。norm: ふだん、act: 結果(黄色の◆)、extra: 今日など追加の点
const BP_ITEMS = [["この開催", "#4f8cff"], ["過去の同じ週", "#b06cff"], ["前の開催日", "#2fb37a"]];
// この開催の日ごとの実績(馬場傾向の推移.csv)。day の日の CSV のうち、その場・芝ダの行(開催日目の順)
// 想定の馬場状態(12/20 ユーザーの指示 A・B): 予想に使った馬場状態と、前日までの材料で推した馬場状態(確率)、発表された馬場状態
const GOING = ["良", "稍重", "重", "不良"];
function goingEstRow(rid, surface) {
  const s = surface === "障害" ? "芝" : surface;
  return (state.goingEst?.get(rid.slice(0, 8)) || []).find(r => String(r.jyo_cd).padStart(2, "0") === rid.slice(8, 10) && r["芝ダ"] === s) || null;
}
function goingRow(rid, surface, used) {
  const g = goingEstRow(rid, surface), gr = state.goingRace?.get(rid);
  const usedVals = [...new Set((used || []).map(v => String(v ?? "").trim()).filter(v => v !== "" ))];
  const anyUsedCol = (used || []).some(v => v !== undefined);
  if (!g && !gr && !anyUsedCol) return "";
  let h = `<div class="pace going-row"><div class="pl">想定の馬場状態</div><div>`;
  if (anyUsedCol) {
    h += `<div>予想に使った馬場: ` + (usedVals.length ? usedVals.map(v => `<span class="chip">${esc(v)}</span>`).join(" ") + ` <span class="muted">(発表された値)</span>`
      : `<span class="chip gray">発表前</span> <span class="muted">(馬場状態なしで予想)</span>`) + `</div>`;
  }
  if (g) {
    const p = GOING.map(k => [k, num(g[`確率_${k}`])]).filter(([, v]) => v != null);
    const conf = num(g["確からしさ"]);
    const ann = String(g["発表"] || "").trim();
    h += `<div>前日の想定: <b>${esc(g["想定"] || "")}</b> ` + p.map(([k, v]) => `<span class="${k === g["想定"] ? "" : "muted"}">${esc(k)} ${Math.round(v * 100)}%</span>`).join("・") +
      (conf != null && conf < 0.6 ? ` <span class="chip warn" title="確からしさ 0.6 未満は検証期間で当たり 4 割ほど">確かでない</span>` : "") +
      (ann ? ` / 発表 <b>${esc(ann)}</b> <span class="chip ${ann === g["想定"] ? "up" : "down"}">${ann === g["想定"] ? "○ 想定どおり" : "× 想定と違う"}</span>` : "") + `</div>`;
    const lack = String(g["欠けた材料"] || "").trim();
    h += `<div class="note" style="margin:0">前日までの含水率・雨・気温・前日の馬場状態などから推した、その日の最初のレースの馬場状態(表示だけで予想の勝率には使っていない)。` +
      (g["気象の区切り"] === "前日0時" ? `気象は前日0時まで(前日の昼の雨が入っていない)。2019〜2023年の確かめで当たり 72%(前日の馬場状態のままで 70%)。`
        : `気象は前日17時まで。2019〜2023年の確かめで当たり 76%(1段ずれまで 94%)。`) +
      `当日の夜〜朝の雨は入っていない。${lack ? `欠けた材料: ${esc(lack)}。` : ""}</div>`;
  }
  if (gr) h += goingRaceHTML(gr);
  return h + `</div></div>`;
}
// U106(12/20 ユーザーの指示「今の天気の件」): このレースの発走時の想定(その時点までの発表・雨から)と、予報どおりに降った場合
function goingRaceHTML(gr) {
  const line = (label, key) => {
    const v = String(gr[key] || "").trim();
    if (!v) return "";
    const p = GOING.map(k => [k, num(gr[`${key}_${k}`])]).filter(([, x]) => x != null && x >= 0.05);
    return `<div>${label}: <b>${esc(v)}</b> ` + p.map(([k, x]) => `<span class="${k === v ? "" : "muted"}">${esc(k)} ${Math.round(x * 100)}%</span>`).join("・") + `</div>`;
  };
  const rain = num(gr["予報の雨(mm)"]), src = String(gr["予報の出どころ"] || "").trim(), ann = String(gr["今の発表"] || "").trim();
  return `<div style="margin-top:4px">` + line(`このレースの発走時の想定(${esc(String(gr["時点"] || "").slice(11))}時点${ann ? `・今の発表 ${esc(ann)}` : ""})`, "想定") +
    line(`予報どおりなら(発走までの雨 ${rain == null ? "-" : rain.toFixed(1) + "mm"})`, "予報どおりなら") +
    `<div class="note" style="margin:0">${GOING_RACE_NOTE}${src ? ` 予報: ${esc(src)}。` : ""}${gr["欠けた材料"] ? ` 欠けた材料: ${esc(gr["欠けた材料"])}。` : ""}</div></div>`;
}
const GOING_RACE_NOTE = "その時点までに発走したレースの馬場の発表・当日の雨と気温・含水率から推した、このレースの発走時の馬場状態(表示だけで予想の勝率には使わない)。" +
  "2019〜2023年の確かめで当たり 87%(その時点の最新の発表のままで 83%)。「予報どおりなら」は発走までの雨を予報の値にした場合(実際の雨を入れた確かめでは 88%。予報の当たり外れは確かめていない)。発走したレースは発走前の最後の想定を残す。";
function blockTrail(day, jyo, surface) {
  return (state.blockBias?.get(day) || []).filter(r => String(r.jyo_cd).padStart(2, "0") === jyo && r["芝ダ"] === surface)
    .map(r => ({ inner: num(r["内外"]), front: num(r["前後"]), n: +r["開催日目"], date: String(r["日付"]), races: +r["レース数"] }))
    .filter(r => r.inner != null && r.front != null).sort((a, b) => a.n - b.n);
}
function bpTrailOn() { try { return localStorage.getItem("keiba-viewer:bpTrail") === "1"; } catch (e) { return false; } }
onRaceDocument("change", e => {
  if (!e.target.matches?.("input.bpTrail")) return;
  try { localStorage.setItem("keiba-viewer:bpTrail", e.target.checked ? "1" : "0"); } catch (er) {}
  keepScroll(() => state.dayPage ? renderDayPage(state.dayPage) : renderRace(state.current));
});
// 馬場傾向マップの拡大表示(11/23 ユーザーの指示「拡大表示ボタン・モーダル・＋−でズーム・ドラッグで移動」)
onRaceDocument("click", e => {
  // 「拡大表示」ボタンのほか、図そのものを押したときも開く(11/23 ユーザーの指示)
  const btn = e.target.closest?.("button.bpZoom") || e.target.closest?.(".bp svg");
  if (!btn) return;
  const src = btn.closest(".bp")?.querySelector("svg");
  if (!src) return;
  const base = src.getAttribute("viewBox").split(/\s+/).map(Number);
  let vb = [...base], zoom = 1;
  const wrap = document.createElement("div");
  wrap.className = "bpz-back";
  wrap.innerHTML = `<div class="bpz" role="dialog" aria-label="馬場傾向マップの拡大表示"><div class="bpz-bar"><b>馬場傾向マップ(拡大)</b>` +
    `<span class="muted" style="font-size:12px">＋−・マウスホイールで拡大・縮小、ドラッグで動かす</span><span style="flex:1"></span>` +
    `<button class="bpz-close">閉じる</button></div><div class="bpz-view">` +
    // ＋−・元に戻すは図の右下に重ねて出す(11/23 ユーザーの指示)
    `<div class="bpz-tools"><button class="bpz-in" title="拡大">＋</button><button class="bpz-out" title="縮小">−</button><button class="bpz-reset" title="元の大きさ">元に戻す</button></div></div></div>`;
  const svg = src.cloneNode(true);
  svg.removeAttribute("width"); svg.removeAttribute("height");
  svg.style.width = "100%"; svg.style.height = "100%"; svg.style.cursor = "grab"; svg.style.touchAction = "none";
  wrap.querySelector(".bpz-view").appendChild(svg);
  const apply = () => svg.setAttribute("viewBox", vb.join(" "));
  const zoomBy = f => {
    const nz = Math.max(1, Math.min(8, zoom * f));
    const cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2;
    zoom = nz; vb[2] = base[2] / zoom; vb[3] = base[3] / zoom; vb[0] = cx - vb[2] / 2; vb[1] = cy - vb[3] / 2; clamp(); apply();
  };
  const clamp = () => {
    vb[0] = Math.max(base[0], Math.min(base[0] + base[2] - vb[2], vb[0]));
    vb[1] = Math.max(base[1], Math.min(base[1] + base[3] - vb[3], vb[1]));
  };
  // マウスホイールでも拡大・縮小(11/23)。マウスの下の場所を動かさずに拡大する
  svg.addEventListener("wheel", ev => {
    ev.preventDefault();
    const r = svg.getBoundingClientRect(), s = Math.max(vb[2] / r.width, vb[3] / r.height);
    const ox = (r.width - vb[2] / s) / 2, oy = (r.height - vb[3] / s) / 2;   // 縦横比の余白
    const px = vb[0] + (ev.clientX - r.left - ox) * s, py = vb[1] + (ev.clientY - r.top - oy) * s;
    const nz = Math.max(1, Math.min(8, zoom * (ev.deltaY < 0 ? 1.25 : 1 / 1.25)));
    const k = zoom / nz;
    zoom = nz; vb[0] = px - (px - vb[0]) * k; vb[1] = py - (py - vb[1]) * k; vb[2] = base[2] / zoom; vb[3] = base[3] / zoom; clamp(); apply();
  }, { passive: false });
  // ドラッグで動かす。指2本ならつまんで拡大・縮小(11/28 ユーザーの指示「二本指でも」)。指の間の場所を動かさずに拡大する
  let drag = null, pinch = null;
  const pts = new Map();
  const toSvg = (cx, cy) => {
    const r = svg.getBoundingClientRect(), s = Math.max(vb[2] / r.width, vb[3] / r.height);
    const ox = (r.width - vb[2] / s) / 2, oy = (r.height - vb[3] / s) / 2;
    return [vb[0] + (cx - r.left - ox) * s, vb[1] + (cy - r.top - oy) * s];
  };
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  svg.addEventListener("pointerdown", ev => {
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); try { svg.setPointerCapture(ev.pointerId); } catch (e) {}
    if (pts.size === 2) { const t = two(); pinch = { d: t.d, zoom, p: toSvg(t.x, t.y) }; drag = null; }
    else if (pts.size === 1) { drag = { x: ev.clientX, y: ev.clientY, vx: vb[0], vy: vb[1] }; svg.style.cursor = "grabbing"; }
  });
  svg.addEventListener("pointermove", ev => {
    if (!pts.has(ev.pointerId)) return;
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && pts.size >= 2) {
      const t = two(), nz = Math.max(1, Math.min(8, pinch.zoom * t.d / pinch.d));
      zoom = nz; vb[2] = base[2] / zoom; vb[3] = base[3] / zoom;
      const r = svg.getBoundingClientRect(), s = Math.max(vb[2] / r.width, vb[3] / r.height);
      const ox = (r.width - vb[2] / s) / 2, oy = (r.height - vb[3] / s) / 2;
      vb[0] = pinch.p[0] - (t.x - r.left - ox) * s; vb[1] = pinch.p[1] - (t.y - r.top - oy) * s; clamp(); apply();
      return;
    }
    if (!drag) return;
    const r = svg.getBoundingClientRect(), s = Math.max(vb[2] / r.width, vb[3] / r.height);
    vb[0] = drag.vx - (ev.clientX - drag.x) * s; vb[1] = drag.vy - (ev.clientY - drag.y) * s; clamp(); apply();
  });
  const end = ev => {
    pts.delete(ev.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 1) { const [q] = [...pts.values()]; drag = { x: q.x, y: q.y, vx: vb[0], vy: vb[1] }; }   // 1本に戻ったらそこからドラッグ
    if (!pts.size) { drag = null; svg.style.cursor = "grab"; }
  };
  svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end);
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = ev => { if (ev.key === "Escape") close(); else if (ev.key === "+" || ev.key === "=") zoomBy(1.5); else if (ev.key === "-") zoomBy(1 / 1.5); };
  document.addEventListener("keydown", onKey);
  wrap.querySelector(".bpz-in").onclick = () => zoomBy(1.5);
  wrap.querySelector(".bpz-out").onclick = () => zoomBy(1 / 1.5);
  wrap.querySelector(".bpz-reset").onclick = () => { vb = [...base]; zoom = 1; apply(); };
  wrap.querySelector(".bpz-close").onclick = close;
  wrap.addEventListener("click", ev => { if (ev.target === wrap) close(); });
  document.body.appendChild(wrap);
});
const BP_NORM = "このコースの平均(2019〜23年)";   // 「ふだん」の言い換え(11/23 ユーザーの指示「何を示すのかわかりやすく」)
// V4(11/23 ユーザーの指示): 馬場傾向マップに、馬場状態ごとの過去3年の傾向の点(今の馬場状態は目立たせ、20レース未満は薄く)
function stateBiasPts(rid) {
  const rows = state.stateBias?.get(String(rid).slice(0, 8));
  if (!rows) return [];
  const inf = state.info.get(rid) || {};
  const surf = String(inf["芝ダ"] || "").startsWith("芝") ? "芝" : "ダート";
  const cur = String(inf["馬場"] || inf["馬場状態"] || "");
  const isCur = s => cur.includes(s) && (s !== "重" || !cur.includes("稍"));
  return rows.filter(x => String(x.jyo_cd).padStart(2, "0") === String(rid).slice(8, 10) && x["芝ダ"] === surf).map(x => {
    const s = x["馬場状態"], n = num(x["レース数"]) || 0, i = num(x["内外"]), f = num(x["前後"]), on = isCur(s);
    const cell = v => ({ v, lo: v, hi: v, html: `<b>${v >= 0 ? "+" : ""}${v.toFixed(3)}</b>` });
    return { name: `過去3年の${s}(${n}レース)`, short: `${s}${on ? "(今)" : ""}`, color: on ? "#8b5cf6" : "#9ca3af", op: n < 20 ? 0.35 : on ? 1 : 0.8,
      r: on ? 7 : 4, noLabel: !on && n < 20, inner: cell(i), front: cell(f) };
  }).filter(x => x.inner.v != null && x.front.v != null);
}
function biasEvidence(r, info, trail) {
  const details = [];
  for (const [label, valueCol, guideCol] of BIAS) {
    const value = num(r?.[valueCol]);
    if (value == null) continue;
    const guide = r[guideCol] || "", why = r[`${label}の確度の根拠`] || info?.[`${label}の確度の根拠`] || "";
    details.push(`<li>${esc(label)}: ${value >= 0 ? "+" : ""}${value.toFixed(3)}${guide ? `（${esc(guide)}）` : ""}${why ? `・${esc(why)}` : ""}</li>`);
  }
  const rail = ["仮柵", "連続開催の何日目", "連続開催の何週目", "仮柵を替えて何日目"]
    .filter(k => r?.[k] != null && String(r[k]).trim() !== "")
    .map(k => `${k}: ${esc(r[k])}`).join("・");
  const days = trail.map(t => `${esc(t.date)}（${t.n}日目・${t.races}レース）`).join("、");
  if (!details.length && !rail && !days) return "";
  return `<details class="note"><summary>馬場傾向の元になった情報</summary>` +
    (rail ? `<div>${rail}</div>` : "") + (days ? `<div>この開催の前日までの実績: ${days}</div>` : "") +
    (details.length ? `<ul>${details.join("")}</ul>` : "") +
    `<div>各項目はそれぞれの実績や予想の値です。雨・含水率を内外の予想理由として加えたものではありません。</div></details>`;
}
function biasPanel(items, norm, act, extra = [], title = "馬場傾向マップ", trail = []) {
  // 前の開催日は実績の値そのものなので「（予想）」を付けない(11/23 ユーザーの指示)
  items = items.map(it => ({ ...it, name: it.name === "前の開催日" || it.name === "過去の同じ週" ? it.name : it.name + "（予想）" }));   // 表と図の名前は「この開催（予想）」(11/23 ユーザーの指示)
  const R = 0.3, W = 280, P = 30, sz = W + P * 2;
  const x = f => P + (Math.max(-R, Math.min(R, f)) + R) / (2 * R) * W, y = i => P + (Math.max(-R, Math.min(R, i)) + R) / (2 * R) * W;
  const TT = 20;   // 上にタイトルの行
  let g = `<svg width="${sz}" height="${sz + TT}" viewBox="0 0 ${sz} ${sz + TT}" role="img" aria-label="馬場傾向の図(縦 内外・横 前後)">` +
    `<text x="${sz - 2}" y="13" font-size="12" font-weight="700" fill="var(--text)" text-anchor="end">${esc(title)}</text><text x="2" y="13" font-size="10" fill="var(--muted)">縦 内外・横 前後</text><g transform="translate(0 ${TT})">` +
    `<rect x="${P}" y="${P}" width="${W}" height="${W}" fill="none" stroke="var(--line)"/>`;
  for (const t of [-0.2, -0.1, 0.1, 0.2]) g += `<line x1="${x(t)}" y1="${P}" x2="${x(t)}" y2="${P + W}" stroke="var(--line)" stroke-dasharray="2 3"/><line x1="${P}" y1="${y(t)}" x2="${P + W}" y2="${y(t)}" stroke="var(--line)" stroke-dasharray="2 3"/>`;
  g += `<line x1="${x(0)}" y1="${P}" x2="${x(0)}" y2="${P + W}" stroke="var(--muted)"/><line x1="${P}" y1="${y(0)}" x2="${P + W}" y2="${y(0)}" stroke="var(--muted)"/>`;
  const labels = [];
  // 点の名前(点の右上。右端に近いときは左に出す)
  const lbl = (X, Y, t, c) => `<text x="${X > P + W - 60 ? X - 9 : X + 9}" y="${Y - 7}" font-size="10" font-weight="600" fill="${c}" text-anchor="${X > P + W - 60 ? "end" : "start"}" paint-order="stroke" stroke="var(--panel)" stroke-width="3">${esc(t)}</text>`;
  const tx = (X, Y, t, a = "middle") => `<text x="${X}" y="${Y}" font-size="11" fill="var(--muted)" text-anchor="${a}">${t}</text>`;
  g += tx(P + W / 2, P - 8, "↑ 内有利") + tx(P + W / 2, P + W + 18, "↓ 外有利") + tx(P - 4, P + W / 2 + 4, "前", "end") + tx(P + W + 4, P + W / 2 + 4, "後", "start") +
    tx(P, P + W + 18, "← 前有利", "start") + tx(P + W, P + W + 18, "後ろ有利 →", "end");
  for (const it of [...items, ...extra]) {
    const fi = it.front, ii = it.inner;
    if (fi?.v != null && ii?.v != null && !it.noLabel) labels.push([x(fi.v), y(ii.v), it.short || it.name, it.color]);
    if (fi?.v == null || ii?.v == null) continue;
    const lab = `${it.name}: 内外 ${ii.v >= 0 ? "+" : ""}${ii.v.toFixed(3)}・前後 ${fi.v >= 0 ? "+" : ""}${fi.v.toFixed(3)}`;
    if (fi.hi - fi.lo > 1e-9 || ii.hi - ii.lo > 1e-9)
      g += `<rect x="${x(fi.lo) - 4}" y="${y(ii.lo) - 4}" width="${x(fi.hi) - x(fi.lo) + 8}" height="${y(ii.hi) - y(ii.lo) + 8}" rx="5" fill="${it.color}" fill-opacity=".25" stroke="${it.color}"><title>${esc(lab)}(レースで違う)</title></rect>`;
    g += `<circle cx="${x(fi.v)}" cy="${y(ii.v)}" r="${it.r || 6}" fill="${it.color}" fill-opacity="${it.op ?? 1}" stroke="var(--panel)" stroke-width="1.5"><title>${esc(lab)}</title></circle>`;
  }
  if (act && act.inner != null && act.front != null) labels.push([x(act.front), y(act.inner), act.name || "結果", "#d4a800"]);
  // この開催の日ごとの実績を線でつなぐ(✓のときだけ。初期は出さない)
  const showTrail = trail.length && bpTrailOn();
  if (showTrail) {
    const pts = trail.map(r => [x(r.front), y(r.inner)]);
    g += `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="#2fb37a" stroke-width="1.5" stroke-opacity=".55" stroke-dasharray="4 3"/>`;
    trail.forEach((r, k) => {
      const [px, py] = pts[k], last = k === trail.length - 1;
      g += `<circle cx="${px}" cy="${py}" r="${last ? 4 : 3}" fill="${last ? "#2fb37a" : "var(--panel)"}" stroke="#2fb37a" stroke-width="1.5"><title>${r.n}日目(${+r.date.slice(4, 6)}/${+r.date.slice(6, 8)}・${r.races}レース): 内外 ${r.inner.toFixed(3)}・前後 ${r.front.toFixed(3)}</title></circle>`;
      if (k === 0 || last) labels.push([px, py, `${r.n}日目`, "#2fb37a"]);
    });
  }
  // 名前の置き場所(11/23 ユーザーの指示「点や線となるべく重ならないように」): 点のまわりの 8方向 × 距離の候補から、
  // ほかの点・線・先に置いた名前・図の外と重ならない(重なりが少ない)近い所を選ぶ。離れたときは点と細い線でつなぐ
  if (norm && norm.inner != null && norm.front != null) labels.push([x(norm.front), y(norm.inner), "平均", "var(--muted)"]);
  const obs = [];   // 点 [x, y, 半径]
  for (const it of [...items, ...extra]) if (it.front?.v != null && it.inner?.v != null) obs.push([x(it.front.v), y(it.inner.v), 7]);
  if (norm && norm.inner != null && norm.front != null) obs.push([x(norm.front), y(norm.inner), 7]);
  if (act && act.inner != null && act.front != null) obs.push([x(act.front), y(act.inner), 9]);
  const segs = [];
  if (showTrail) {
    const tp = trail.map(r => [x(r.front), y(r.inner)]);
    tp.forEach(p => obs.push([p[0], p[1], 4]));
    for (let k = 1; k < tp.length; k++) segs.push([tp[k - 1], tp[k]]);
  }
  const boxes = [];
  const textW = t => [...t].reduce((a, ch) => a + (/[ -~]/.test(ch) ? 6 : 10.5), 0);
  const hitPt = (b, [px, py, r]) => px + r > b[0] && px - r < b[0] + b[2] && py + r > b[1] && py - r < b[1] + b[3];
  const hitSeg = (b, [[x1, y1], [x2, y2]]) => { for (let k = 0; k <= 12; k++) { const sx = x1 + (x2 - x1) * k / 12, sy = y1 + (y2 - y1) * k / 12; if (sx > b[0] && sx < b[0] + b[2] && sy > b[1] && sy < b[1] + b[3]) return true; } return false; };
  const over = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  for (const [lx, ly, t, c] of labels) {
    const w = textW(t), h = 12;
    let best = null;
    for (const d of [9, 14, 20, 28, 38, 50]) {
      const e = d * 0.75;
      for (const [bx, by] of [[lx + d, ly - h / 2], [lx - d - w, ly - h / 2], [lx + e, ly - e - h], [lx + e, ly + e], [lx - e - w, ly - e - h], [lx - e - w, ly + e], [lx - w / 2, ly - d - h], [lx - w / 2, ly + d]]) {
        const b = [bx, by, w, h];
        let cost = d * 0.6;
        if (bx < 2 || bx + w > P * 2 + W - 2 || by < 2 || by + h > P * 2 + W - 2) cost += 400;
        for (const o of obs) if (!(Math.abs(o[0] - lx) < 0.5 && Math.abs(o[1] - ly) < 0.5) && hitPt(b, o)) cost += 120;
        for (const sg of segs) if (hitSeg(b, sg)) cost += 60;
        for (const pb of boxes) cost += over(b, pb) * 3;
        if (!best || cost < best.cost) best = { cost, b, d };
      }
      if (best.cost < d * 0.6 + 1) break;   // 何とも重ならない場所が見つかったら、それより遠くは見ない
    }
    const [bx, by] = best.b;
    boxes.push(best.b);
    if (best.d > 14) {   // 離れたときは、点から名前の一番近い所へ細い線
      const cx = Math.max(bx, Math.min(bx + w, lx)), cy = Math.max(by, Math.min(by + h, ly));
      g += `<line x1="${lx}" y1="${ly}" x2="${cx}" y2="${cy}" stroke="${c}" stroke-width="1" opacity=".6"/>`;
    }
    g += `<text x="${bx}" y="${by + h - 2}" font-size="10" font-weight="600" fill="${c}" paint-order="stroke" stroke="var(--panel)" stroke-width="3">${esc(t)}</text>`;
  }
  // 平均の「＋」は、ほかの点の後ろに隠れないよう点のあとに描く(縁取り付き。2026-11-24 ユーザーの指示)
  if (norm && norm.inner != null && norm.front != null) {
    const nx = x(norm.front), ny = y(norm.inner), plus = `<line x1="${nx - 7}" y1="${ny}" x2="${nx + 7}" y2="${ny}"/><line x1="${nx}" y1="${ny - 7}" x2="${nx}" y2="${ny + 7}"/>`;
    g += `<g><g stroke="var(--panel)" stroke-width="3">${plus}</g><g stroke="var(--text)" stroke-width="1.6">${plus}</g><title>${BP_NORM} 内外 ${norm.inner.toFixed(2)}・前後 ${norm.front.toFixed(2)}</title></g>`;
  }
  if (act && act.inner != null && act.front != null)
    g += `<rect x="${x(act.front) - 6}" y="${y(act.inner) - 6}" width="12" height="12" fill="#f5c400" stroke="var(--panel)" transform="rotate(45 ${x(act.front)} ${y(act.inner)})"><title>結果: 内外 ${act.inner.toFixed(3)}・前後 ${act.front.toFixed(3)}</title></rect>`;
  g += `</g></svg>`;
  let t = `<table class="bp-t"><tr><th></th><th>内外</th><th>前後</th></tr>`;
  for (const it of [...items, ...extra]) t += `<tr><th style="white-space:nowrap"><span class="bp-dot" style="background:${it.color}"></span>${esc(it.name)}</th><td>${it.inner?.html || `<span class="dim">-</span>`}</td><td>${it.front?.html || `<span class="dim">-</span>`}</td></tr>`;
  t += `<tr><th style="white-space:nowrap"><span class="bp-dot" style="background:var(--muted);border-radius:0;width:10px;height:2px;vertical-align:3px"></span>${BP_NORM}</th><td>${norm?.inner != null ? (norm.inner >= 0 ? "+" : "") + norm.inner.toFixed(2) : "-"}</td><td>${norm?.front != null ? (norm.front >= 0 ? "+" : "") + norm.front.toFixed(2) : "-"}</td></tr>`;
  if (act) t += `<tr><th style="white-space:nowrap"><span style="color:#f5c400;margin-right:4px">◆</span>${esc(act.name || "結果")}</th><td>${act.inner != null ? `<b>${act.inner >= 0 ? "+" : ""}${act.inner.toFixed(3)}</b>` : "-"}</td><td>${act.front != null ? `<b>${act.front >= 0 ? "+" : ""}${act.front.toFixed(3)}</b>` : "-"}</td></tr>`;
  const opt = trail.length ? `<label class="muted" style="font-size:12px;display:block;margin-bottom:4px" title="この開催(同じ連続開催)の前日までの開催日ごとの実績を、点と線で重ねる。1日目から順に線でつなぎ、塗った点が前日">` +
    `<input type="checkbox" class="bpTrail" ${bpTrailOn() ? "checked" : ""}> この開催の日ごとの実績を線で出す(${trail.length}日)</label>` : "";
  return `<div class="bp"><div>${opt}${g}<div><button class="bpZoom" title="図を大きく表示する(＋−で拡大、ドラッグで動かす)">拡大表示</button></div></div>${t}</table></div>`;
}
// 馬場傾向・時計の横棒グラフ(11/23 ユーザーの指示「数値だとわかりづらいので横のグラフで」「答え合わせを点で重ねて」)。
// pred: 予想(値か [下, 上] の幅。青の点・帯)、norm: ふだん(灰色の縦線)、act: 結果(黄色の◆)。値は min〜max に収める
function biasGraph({ pred, norm, act, points = [], min = -0.3, max = 0.3, left = "内", right = "外", fmt = v => `${v >= 0 ? "+" : ""}${v.toFixed(3)}`, ticks = [-0.2, -0.1, 0, 0.1, 0.2] }) {
  const x = v => Math.max(0, Math.min(100, (v - min) / (max - min) * 100));
  let h = `<div class="bg-wrap"><span class="bg-l">← ${esc(left)}</span><div class="viz-track"><div class="bg-axis"></div>` +
    ticks.map(t => `<div class="viz-grid" style="left:${x(t)}%;${t === 0 ? "opacity:.9" : ""}"></div>`).join("");
  if (norm != null) h += `<div class="bg-norm" style="left:${x(norm)}%" title="ふだん ${fmt(norm)}"></div>`;
  const lo = Array.isArray(pred) ? pred[0] : pred, hi = Array.isArray(pred) ? pred[1] : pred;
  if (lo != null) h += hi - lo > 1e-9 ? `<div class="viz-b" style="left:${x(lo)}%;width:${Math.max(1, x(hi) - x(lo))}%" title="予想 ${fmt(lo)}〜${fmt(hi)}"></div>`
    : `<div class="viz-dot" style="left:${x(lo)}%" title="予想 ${fmt(lo)}"></div>`;
  for (const p of points) if (p.v != null) h += `<div class="viz-dot" style="left:${x(p.v)}%;${p.mean ? "border:2px solid white;z-index:3" : p.actual ? "width:6px;height:6px;margin-left:-3px;top:10px;background:#f5c400;z-index:2" : "width:6px;height:6px;margin-left:-3px;top:2px;z-index:2"}" title="${esc(p.label)} ${fmt(p.v)}"></div>`;
  if (act != null) h += `<div class="viz-res" style="left:${x(act)}%" title="結果 ${fmt(act)}"></div>`;
  return h + `</div><span class="bg-r">${esc(right)} →</span>` +
    `<div class="bg-ticks">${ticks.map(t => `<span class="viz-tick" style="left:${x(t)}%">${fmt(t).replace(/\.?0+$/, "") || "0"}</span>`).join("")}</div></div>`;
}
const BG_AXIS = { inner: { left: "内有利", right: "外有利" }, front: { left: "前有利", right: "後ろ有利" } };
// 勝ちタイム(予想・結果)と基準の差(基準に対する %。プラスは遅い)。基準 = 同じ競馬場・芝ダ・距離の過去3年の勝ちタイムの平均。
// 言葉は「このコースのいつもの時計」と比べたもので、馬場の速さではない(12/29 ユーザーの指示「何と比べて早めなのかはわかるようにしたい」)
function parseRunTime(t) { const m = String(t || "").match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? (+(m[1] || 0)) * 60 + +m[2] : null; }
function clockPct(rid) {
  const i = state.info.get(rid) || {}, base = num(i["勝ちタイムの基準"]), v = num(i["勝ちタイムの予想"]);
  const w = (state.results.get(rid) || []).find(r => num(r["着順"]) === 1), a = parseRunTime(w?.["走破タイム"]);
  return { pred: base && v != null ? (v - base) / base * 100 : null, act: base && a != null ? (a - base) / base * 100 : null, base, sec: v, actSec: a,
    baba: i["馬場状態"] || "", reason: i["勝ちタイムの補正内訳"] || "" };
}
const CLOCK_FLAT = 0.4;   // 基準との差(%)がこれ未満なら「いつもどおり」
function clockWord(p, kind = "") { if (p != null) p = Math.round(p * 10) / 10;   // 表示(小数1桁)・馬場指数と同じ丸めで判定する(12/21 Codex Rv)
  return p == null ? "" : p <= -CLOCK_FLAT * 2 ? "いつもより速い" + kind : p <= -CLOCK_FLAT ? "やや速い" + kind : p >= CLOCK_FLAT * 2 ? "いつもより遅い" + kind : p >= CLOCK_FLAT ? "やや遅い" + kind : "いつもどおり"; }
const clockChip = (p, kind = "") => p == null ? "" : `<span class="chip ${p >= CLOCK_FLAT ? "warn" : p <= -CLOCK_FLAT ? "up" : "gray"}">${esc(clockWord(p, kind))}</span>`;
const pctFmt = v => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
// 基準に使ったレース: 数・馬場状態ごとか・馬場ごとの内訳(内訳の列が無い前の日は数だけ)
function clockBase(rid) {
  const i = state.info.get(rid) || {}, base = num(i["勝ちタイムの基準"]);
  const m = String(i["勝ちタイムの確度の根拠"] || "").match(/基準のレース (\d+)\((馬場状態ごと|馬場状態を問わない)\)/);
  if (!base || !m) return null;
  const mix = String(i["勝ちタイムの基準の内訳"] || "").split(" ").map(x => x.split(":")).filter(x => x.length === 3).map(([name, n, sec]) => ({ name, n: +n, sec: +sec }));
  return { sec: base, n: +m[1], byBaba: m[2] === "馬場状態ごと", mix, baba: i["馬場状態"] || "", surf: i["芝ダ"] || "",
    course: `${JYO[String(rid).slice(8, 10)] || ""}${i["芝ダ"] || ""}${i["距離"] || ""}m` };
}
// 「いつもの中山芝2500m(過去3年30レースの平均 2:32.9)より 2.2秒速い」
function clockVs(rid, sec) {
  const b = clockBase(rid), base = num(state.info.get(rid)?.["勝ちタイムの基準"]);
  if (sec == null || !base) return "";
  const d = Math.round((sec - base) * 10) / 10;
  const who = b ? `いつもの${b.course}(過去3年${b.byBaba ? `の${b.baba}` : ""}${b.n}レースの平均 ${clock(base)})` : `このコースの過去3年の平均 ${clock(base)}`;
  return esc(d ? `${who}より ${Math.abs(d).toFixed(1)}秒${d < 0 ? "速い" : "遅い"}` : `${who}と同じ`);
}
// 基準の馬場の説明。馬場を問わない平均で、今の馬場と違うレースが中心のときは注意を付ける
function clockBaseNote(rid) {
  const b = clockBase(rid);
  if (!b) return "";
  if (b.byBaba) return `<div class="note" style="margin:0">比べた相手は、同じ${esc(b.baba)}の ${b.n}レースだけ。${b.baba && b.baba !== "良" ? `${esc(b.baba)}で時計が変わる分は、もう平均に入っている。` : ""}</div>`;
  const same = b.mix.find(x => x.name === b.baba)?.n || 0, total = b.mix.reduce((s, x) => s + x.n, 0);
  const mix = b.mix.map(x => `${x.name}${x.n}`).join("・"), avg = b.mix.length > 1 ? `。平均は ${b.mix.map(x => `${x.name} ${clock(x.sec)}`).join("・")}` : "";
  const other = total && b.baba && same * 2 < total;
  return `<div class="note" style="margin:0">比べた相手は、馬場を問わない平均${mix ? `(${esc(mix)}${esc(avg)})` : ""}。${b.baba ? `${esc(b.baba)}のレースが少ないため。` : ""}</div>` +
    (other ? `<div class="note" style="margin:0;color:var(--warn)">⚠ 今の馬場(${esc(b.baba)})と違うレースが中心で、${b.baba === "良" ? "良で時計が変わる分" : b.surf === "芝" ? "道悪の分の遅さ" : "道悪で時計が変わる分"}は基準に十分入っていない。</div>` : "");
}
// 速い・遅いの理由(基準からの補正の内訳)
const clockWhy = rid => { const r = clockPct(rid).reason; return r ? `<div class="note" style="margin:0">速い・遅いの理由(基準に足した秒。マイナスは速くする側): ${esc(r)}。各項目は検証期間の平均との差で、丸めにより合計が少しずれることがある。</div>` : ""; };
// 同じ日・同じ競馬場・同じ芝ダの、結果の出たほかのレースの時計。before = true ならそのレースより前のレースだけ(後の結果を混ぜない)
function dayClock(rid, before) {
  const surf = state.info.get(rid)?.["芝ダ"] || "", no = r => +String(r).slice(14, 16);
  // 発走順が番号と入れ替わる日があるので、発走時刻で比べる。時刻が分からないときは番号
  const post = r => { const t = String(state.races.get(r)?.[0]?.hasso_time ?? "").replace(/\D/g, ""); return t ? +t : null; }, me = post(rid);
  const earlier = r => { const t = post(r); return t != null && me != null && t !== me ? t < me : no(r) < no(rid); };
  const list = sortedRaces().filter(r => r !== rid && r.slice(0, 10) === rid.slice(0, 10) && (state.info.get(r)?.["芝ダ"] || "") === surf && (!before || earlier(r)))
    .map(r => ({ no: no(r), v: clockPct(r).act })).filter(x => x.v != null).sort((a, b) => a.no - b.no);
  return clockMean(list, surf);
}
const clockMean = (list, surf) => ({ surf, n: list.length, list, v: list.length ? list.reduce((s, x) => s + x.v, 0) / list.length : null });
// 馬場の速さの欄。馬場指数 = 基準との差(%)の −10 倍(0 がふつう、プラスほど時計が出やすい)。12/29 から、終わったレースの時計だけで出す
// (勝ちタイムの予想は、クラスやメンバーの分が入っていて馬場の速さではないため)
const babaIndexFmt = p => { const v = Math.round(-p * 10); return `${v > 0 ? "+" : ""}${v}`; };
function dayClockText(d, which) {
  if (!d.n) return `<span class="muted">まだなし(${esc(which)}がまだ無い)</span>`;
  const p = Math.round(d.v * 10) / 10;
  return `<b>${p ? `いつもより ${Math.abs(p).toFixed(1)}% ${p < 0 ? "速い" : "遅い"}` : "いつもどおり"}</b> <span class="muted">(${d.n}レース: ${d.list.map(x => `${x.no}R ${pctFmt(x.v)}`).join("・")})</span>` +
    (d.n < 3 ? ` <span class="chip gray" title="3レースより少ないので参考">参考</span>` : "") +
    ` <span class="muted" title="基準との差 % の −10 倍。0 がふつう、プラスほど時計が出やすい、マイナスほど出にくい">馬場指数 <b>${babaIndexFmt(d.v)}</b>(+ は時計が出やすい)</span>`;
}
const DAY_CLOCK_NOTE = "それぞれのレースの勝ちタイムを、同じコースの過去3年の平均と比べた平均。クラスやメンバーの影響も含む(強いメンバーの日は速く出る)。";
function dayClockRow(rid) {
  const d = dayClock(rid, true);
  return !d.surf || d.surf.startsWith("障") ? "" : `<div class="pace"><div class="pl">この日の${esc(d.surf)}の時計</div><div>${dayClockText(d, "このレースより前に終わったレース")}` +
    `<div class="note" style="margin:0">このレースより前に終わった${esc(d.surf)}のレースだけ。${DAY_CLOCK_NOTE}</div></div></div>`;
}
// レース回顧の、ラップの右の時計の欄(12/21 ユーザーの指示: レースレベルの「タイム」がなぜその値かを分かるように)
function reviewClockHTML(rid) {
  const ck = clockPct(rid);
  if (ck.pred == null && ck.act == null) return "";
  const day = dayClock(rid, false), surf = day.surf;
  const lv = state.level?.get(rid), t = num(lv?.["タイム"]);
  // 目安の言葉(12/21 Codex Rv: クラス・ペースの影響は分けていないので断定しない。ほかのレースが3つ以上のときだけ)
  const why = ck.act == null || day.n < 3 ? "" : Math.abs(day.v) >= CLOCK_FLAT && Math.sign(day.v) === Math.sign(ck.act)
    ? `この日の${esc(surf)}はほかのレースも${day.v > 0 ? "時計がかかって" : "時計が速く"}いて(平均 ${pctFmt(day.v)})、馬場${day.v > 0 ? "が遅かった" : "が速かった"}ことが、タイムが${day.v > 0 ? "低め" : "高め"}に出た理由の一つかもしれない。`
    : Math.abs(ck.act - day.v) >= CLOCK_FLAT ? `この日のほかのレース(平均 ${pctFmt(day.v)})と比べて、このレースは${ck.act > day.v ? "時計がかかった(ペース・クラスなどレースの中身の影響かもしれない)" : "時計が速かった(ペース・メンバーなどの影響かもしれない)"}。` : "";
  return `<div class="lapsec"><h4>時計(勝ちタイム)</h4><div><div>` +
    (ck.act != null ? `<div>結果 <b>${clock(ck.actSec)}</b> ${clockChip(ck.act)} <span class="muted">${clockVs(rid, ck.actSec)}(${pctFmt(ck.act)})</span></div>` : "") +
    (ck.pred != null ? `<div>予想 <b>${clock(ck.sec)}</b> ${clockChip(ck.pred, "予想")} <span class="muted">${ck.act != null ? `同じ平均との差 ${pctFmt(ck.pred)}` : `${clockVs(rid, ck.sec)}(${pctFmt(ck.pred)})`}</span></div>` : "") +
    clockGraph(ck.pred, ck.act, day.n ? [{ v: day.v, label: "この日のほかのレースの平均" }] : []) +
    clockBaseNote(rid) + `<div style="margin:2px 0"><span class="muted">この日の${esc(surf)}のほかのレース</span> ${dayClockText(day, "ほかのレースの結果")}</div>` +
    `<div class="note" style="margin:0">${DAY_CLOCK_NOTE}レースレベルの「タイム」${t != null ? `(${t})` : ""}は、1〜3着の走破タイム指数(同じ競馬場・芝ダ・距離・馬場状態の前の3年の平均タイムとの差)の平均を、2019〜2023年の同じ芝ダのレースの中の位置(0〜100)にしたもの。` +
    `勝ちタイムの基準とは別の計算だが、どちらも時計がかかる日は低く(タイム)・プラスに(時計)、速い日は高く・マイナスに出やすい。${why}</div></div></div></div>`;
}
function clockGraph(pred, act, points = []) {
  return biasGraph({ pred, act, points, norm: 0, min: -3, max: 3, left: "速い", right: "遅い", fmt: pctFmt, ticks: [-2, -1, 0, 1, 2] });
}
function biasNorm(guide) {
  // 目安の文言の「芝のふだん -0.01」の値(無い古い CSV は 0 = 全馬の平均と同じ)
  const m = String(guide).match(/のふだん\s*([+-]?\d+(?:\.\d+)?)/);
  return m ? +m[1] : 0;
}
function biasWord(axis, d) {
  const [a, b] = axis === "inner" ? ["内", "外"] : ["前", "後ろ"];
  return Math.abs(d) < BIAS_FLAT ? `ふだん並み(わずかに${d < 0 ? a : b})` : `ふだんより${d < 0 ? a : b}有利`;
}
function biasJudge(axis, word, actual, norm) {
  // 予想の向き(目安の言葉)と、実際の値 − ふだん の向きを比べる
  const d = actual - norm;
  const pred = /並み/.test(word) ? 0 : axis === "inner" ? (/内/.test(word) ? -1 : /外/.test(word) ? 1 : null) : (/前/.test(word) ? -1 : /後/.test(word) ? 1 : null);
  if (pred == null) return null;
  const ok = pred === 0 ? Math.abs(d) < BIAS_FLAT : Math.sign(d) === pred;
  // 向きは合っていても、差が小さい(ふだん並み)ときは △
  const mark = !ok ? "×" : pred !== 0 && Math.abs(d) < BIAS_FLAT ? "△" : "○";
  return { ok, mark, why: `結果 ${actual >= 0 ? "+" : ""}${actual.toFixed(3)}(ふだん ${norm >= 0 ? "+" : ""}${norm.toFixed(2)} との差 ${d >= 0 ? "+" : ""}${d.toFixed(3)}: ${biasWord(axis, d)})` };
}
// 見送り推奨(仮): 予想 CSV に「見送り」の列があればそれを使う。無ければ暫定で、推奨買い目の「おすすめ」(今の予算の区分)の
// 確かめの回収率(4年で選んで残りの1年で確かめた回収率)が SKIP_ROI% 未満のレースを見送りにする。推奨買い目が無ければ null(判定できない)
const SKIP_ROI = 80;
// 日別ページの見送り推奨の判定。資金配分案(fundPlan)と同じ額の区分・同じ借り方で、発走済みのレースや対象外の場のレースも判定する
function skipJudge(date) {
  const P = fundPlan(date);
  const first = P.ok.length ? P.budget / P.ok.length : 0;   // 資金配分案の判定に使う額(予算 ÷ 対象のレース数)
  return rid => {
    const r0 = state.races.get(rid)?.[0];
    if (!r0) return null;
    if ("見送り" in r0) return { skip: ["1", "true", "見送り", "○"].includes(String(r0["見送り"]).trim()), why: r0["見送りの理由"] || "", src: "csv" };
    if (raceBlocked(rid)) return null;
    const own = fundOptions(rid), opts = own.length ? own : fundCellOptions(date, rid);
    if (u98Skip(own, first)) return { skip: true, outFav: U98_WHY, src: "plan" };
    const o = opts.length ? fundChoose(opts, first) : null;
    if (o?.honest == null) return null;
    return { skip: o.honest < SKIP_ROI, honest: o.honest, past: num(o.parts?.[0]?.["過去の回収率"]) ?? (o.borrowed ? num((state.plans.get(o.borrowed) || [])
        .find(x => (x["種類"] || "おすすめ") === "おすすめ" && x["予算"] === o.name)?.["過去の回収率"]) : null),
      how: o.how, tier: o.name, pending: !own.length, borrowed: o.borrowed, src: "plan" };
  };
}
window.addEventListener("message", event => {
  if (event.origin !== location.origin || event.data?.type !== "day-page-height") return;
  const frame = document.querySelector("#main .day-page-frame");
  if (frame && event.source === frame.contentWindow && Number.isFinite(event.data.height)) {
    frame.style.height = Math.max(160, Math.min(event.data.height, 12000)) + "px";
  }
});
// ---------- 資金配分案（仮）(日別ページ) ----------
// 入れた予算を、その時点で発走前のレースに配る。レースごとに使うのは、配分額が入る予算の区分の推奨買い目「おすすめ」。
// 見込みの回収率 = その「確かめの回収率」(4年で選んで残りの1年で確かめた回収率)。決め方は検証期間(2019〜2023年)の
// 保存済みの予測と払戻だけで ml/fund_plan.py で確かめたもの(docs/fund-plan.md)。当日の予想・結果・払戻はこの決め方の調整に使わない。
//   1. 予算 ÷ 対象のレース数 の額の区分で、各レースの見込みの回収率を出す
//   2. 見込みの回収率が FUND_RULE.skip% 未満なら見送り推奨(✔ なし)、それ以外は購入推奨(✔)。予想 CSV に「見送り」の列があればそちら
//   3. ✔ のレースに 100円単位で配る。power = 0 なら均等(採用)。power > 0 なら重み (見込みの回収率/100 − base)^power、
//      1レースの上限は予算の cap(検証期間では重みを付けても良くならなかったので使っていない。docs/fund-plan.md)
//   4. 配分額の区分のおすすめ(点数 × 100円 が配分額を超えるなら、収まる下の区分)を出す
const FUND_RULE = { skip: SKIP_ROI, power: 0, base: 0.5, cap: null };
function fundOf(date) {
  if (!state.fund) state.fund = {};
  if (!state.fund[date]) {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(`keiba-viewer:fund:${date}`) || "null"); } catch (e) {}
    s = s && typeof s === "object" ? s : {};
    state.fund[date] = { budget: num(s.budget), picks: s.picks && typeof s.picks === "object" ? s.picks : {}, past: !!s.past,
      prio: PRIO_SELS.some(([k]) => k === s.prio) ? s.prio : null,
      byJyo: !!s.byJyo, jyo: s.jyo || null,     // byJyo = 一覧を場別のタブで見る、jyo = 選んでいる場
      offJyo: Array.isArray(s.offJyo) ? s.offJyo : [] };   // 資金配分の対象から外した場(場コード。初めは全場が対象)
  }
  return state.fund[date];
}
function saveFund(date) {
  try { localStorage.setItem(`keiba-viewer:fund:${date}`, JSON.stringify(state.fund?.[date] || {})); } catch (e) {}
}
function raceStarted(rid) {
  // 結果・払戻が出た、または発走時刻を過ぎたレース(前の日付は全部、先の日付はどれも発走前)
  if (state.results.has(rid) || state.pays.has(rid)) return true;
  const now = new Date(), d = rid.slice(0, 8);
  const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  if (d !== today) return d < today;
  const t = String(state.races.get(rid)?.[0]?.hasso_time || "").replace(/\D/g, "");
  return !!t && now.getHours() * 100 + now.getMinutes() >= +t;
}
function fundTierIndex(amount) { return BUDGET_TIERS.findIndex(([lim]) => amount <= lim); }
// 資金配分案のモード(このブラウザに覚えておく)。roi = 回収率重視(区分のおすすめ)、hit = 的中重視(区分の候補のうち過去の的中率が一番高い買い方)
// 的中重視は 2026-11-16 ユーザーの指示「資金配分案に的中重視モードをつけることはできる？」。検証期間での1日ごとの確かめはまだ(docs/fund-plan.md)
let FUND_MODE_OVERRIDE = null;   // 「もし推奨馬券を〜」の計算のあいだだけ、その欄のモードにする(2026-11-21 ユーザーの指示: 資金配分案と別々に動く)
// 2026-11-21 ユーザーの指示: 前の「的中重視」(hit)は「超的中重視」に名前を変え、「的中重視」(hit2)は 馬連・馬単・3連複・ワイド・枠連 の券種別の中で選ぶ
const FUND_MODES = [["roi", "回収率重視", "配分額の区分の推奨買い目「おすすめ」を買う"],
  ["hit2", "的中重視(ワイド抜き)", "配分額の区分の券種別の候補のうち、馬連・馬単・3連複・枠連 で点数が収まり過去の的中率が一番高い買い方を買う(無ければおすすめ)"],
  ["wide", "ワイド", "配分額の区分の券種別のワイドを買う(無ければおすすめ)"],
  ["hit", "超的中重視", "配分額の区分の候補(おすすめ・組み合わせ・券種別)のうち、点数が収まり過去の的中率が一番高い買い方を買う(複勝・ワイドが多くなる)"],
  ["joint", "1点以上の的中確率（試用）", "既存の買い方を、100円単位の配分後にこのレースで少なくとも1点当たる推定確率で選ぶ。予想や買い目が未着なら過去的中率で仮選択"]];
// ワイドは「ワイド」で切り出し、「的中重視」はワイド抜きにした(2026-11-21 ユーザーの指示「ワイドはワイドで切り出して、ワイド抜きのボタンも」)
const MODE_KINDS = { hit2: new Set(["馬連", "馬単", "3連複", "枠連"]), wide: new Set(["ワイド"]) };
const modeOk = m => FUND_MODES.some(([k]) => k === m) ? m : "roi";
const modeName = m => (FUND_MODES.find(([k]) => k === m) || FUND_MODES[0])[1];
function fundMode() {
  if (FUND_MODE_OVERRIDE) return FUND_MODE_OVERRIDE;
  try { return modeOk(localStorage.getItem("keiba-viewer:fundMode")); } catch (e) { return modeOk(state.fundMode); }
}
function simMode() {
  try { return modeOk(localStorage.getItem("keiba-viewer:simMode")); } catch (e) { return modeOk(state.simMode); }
}
function setSimMode(m) {
  try { localStorage.setItem("keiba-viewer:simMode", m); } catch (e) { state.simMode = m; }
}
// 推奨レースの優先順位(2026-11-21 ユーザーの指示): 見送りでないレースを、見込みの回収率と期待値の平均で並べる(期待値はオッズのあるレースだけ)
const PRIO_SELS = [["n3", "上位3"], ["n5", "上位5"], ["n8", "上位8"], ["p30", "上位30%"], ["p50", "上位50%"], ["all", "全部"]];
function prioSel(k, d = "n5") { return PRIO_SELS.some(([x]) => x === state[k]) ? state[k] : d; }
function prioCount(sel, n) { return sel === "all" ? n : sel[0] === "n" ? Math.min(n, +sel.slice(1)) : Math.max(1, Math.round(n * +sel.slice(1) / 100)); }
function prioRank(P0) {
  const cand = P0.ok.filter(x => x.autoBuy && !x.wait && x.est0 != null);
  for (const x of cand) x.score = x.ev != null ? (x.est0 + x.ev) / 2 : x.est0;
  return cand.sort((a, b) => b.score - a.score);
}
// 「1位≠1番人気だけ」(2026-11-22 ユーザーの指示、docs/model-todo.md P2): モデルの1位(平均の勝率が一番高い馬)が単勝の1番人気と同じレースは買わない。
// 一つの速報発表で全頭を比較する。予想1位が同率1番人気に含まれるときも「一致」。
function favSame(rid) {
  const all = state.races.get(rid) || [];
  if (all.some(r => num(r["平均_順位"]) === 1 && num(r["オッズで取消"]) === 1)) return null;
  const rows = activeRows(all);
  if (rows.length < 2) return null;
  let top = rows.findIndex(r => num(r["平均_順位"]) === 1);
  if (top < 0) {
    const ps = rows.map(r => num(r["平均_勝率"]));
    if (ps.some(p => !Number.isFinite(p))) return null;
    top = ps.indexOf(Math.max(...ps));
  }
  const stamp = rows[0]["オッズの時刻"];
  const live = s => /\d{1,2}:\d{2}/.test(s || "") && !String(s).includes("確定");
  let odds = rows.map(r => num(r["単勝オッズ"]));
  if (!live(stamp) || !rows.every(r => r["オッズの時刻"] === stamp) || !odds.every(x => Number.isFinite(x) && x > 0)) {
    if (!live(state.oddsKind.get(rid))) return null;
    odds = rows.map(r => state.odds.get(rid)?.get(ticketKey("単勝", [String(+r.umaban)])));
  }
  return odds.every(x => Number.isFinite(x) && x > 0) ? odds[top] === Math.min(...odds) : null;
}
function diffReason(same) {
  return same ? "モデルの1位が1番人気と同じ" : "全頭分の速報単勝オッズがそろわず人気を判定できない";
}
function diffOn(k) {
  try { return localStorage.getItem("keiba-viewer:" + k) === "1"; } catch (e) { return !!state[k]; }
}
function setDiff(k, v) {
  try { localStorage.setItem("keiba-viewer:" + k, v ? "1" : "0"); } catch (e) { state[k] = v; }
}
function diffBtns(k, cls = "simBtn") {
  const on = diffOn(k);
  return `<span class="muted" style="align-self:center;margin-right:6px">レース:</span>` +
    `<button class="${cls}${on ? "" : " on"}" data-k="${k}" data-v="0">全部</button>` +
    `<button class="${cls}${on ? " on" : ""}" data-k="${k}" data-v="1" title="モデルの1位が単勝の1番人気と違うレースだけ買う(検証 2019〜2023年で回収率 +0.03〜+0.07。1番人気は確定オッズで決めたので少し甘い)">1位≠1番人気だけ</button>`;
}
function setFundMode(m) {
  try { localStorage.setItem("keiba-viewer:fundMode", m); } catch (e) { state.fundMode = m; }
}
function fundLabel(o) { return o?.label || "おすすめ"; }
function fundOptions(rid) {
  const current = state.races.get(rid) || [];
  if (activeRows(current).length !== current.length || !probabilityReady(current) || placeCount(current) == null) return [];
  // 予算の区分ごとの候補: [{tier, name, label, how, n(このレースで買える点数), honest, hit(過去の的中率), parts}]。推奨買い目が無ければ空。
  // 回収率重視は区分ごとにおすすめの1つ。的中重視は、おすすめ・組み合わせ(合わせて1つ)・券種別(1行ずつ)を全部候補にする
  // U98 の見送りの行(券種=見送り・点数 0)は、買い目を絞らずにそのまま残す。消すと u98Skip が区分の見送りに気づかず、下の区分で買ってしまう(12/23)
  const all = (state.plans.get(rid) || []).map(x => {
    if (x["券種"] === "見送り") return {...x, "点数": 0};
    const odds = (x["買い目のオッズ"] || "").split(" / ");
    const kept = (x["買い目"] || "").split(" / ").map((v, i) => ({v, o: odds[i] || ""})).filter(({v}) => /\d/.test(v) && ticketEligible(current, {kind: x["券種"], t: v.split(/[-→]/)}));
    return {...x, "買い目": kept.map(y => y.v).join(" / "), "買い目のオッズ": kept.map(y => y.o).join(" / "), "点数": kept.length};
  }).filter(x => x["点数"] > 0 || x["券種"] === "見送り");
  const kindOf = x => x["種類"] || "おすすめ";
  const hitMode = fundMode() !== "roi";
  const field = state.races.get(rid);
  const make = (tier, name, label, parts) => ({ rid, tier, name, label, how: parts.map(x => x["買い方"]).join(" + "),
    n: field ? planTickets(parts, field).length : parts.reduce((s, x) => s + (num(x["点数"]) || 0), 0),
    honest: num(parts[0]["確かめの回収率"]), hit: num(parts[0]["過去の的中率"]), parts });
  return BUDGET_TIERS.flatMap(([, name], tier) => {
    const rows = all.filter(x => x["予算"] === name);
    const out = [];
    const rec = rows.filter(x => kindOf(x) === "おすすめ");
    if (rec.length) out.push(make(tier, name, "おすすめ", rec));
    if (hitMode) {
      const mix = rows.filter(x => kindOf(x) === "組み合わせ");
      if (mix.length) out.push(make(tier, name, "組み合わせ", mix));
      rows.filter(x => kindOf(x) === "券種別").forEach(x => out.push(make(tier, name, x["分け"] || x["券種"], [x])));
    }
    return out;
  });
}
// 同じ日の判定・再配分で馬券ごとの該当着順を再利用する。候補配列が不要になればキャッシュも解放される。
const jointCache = new WeakMap();
function chooseByJoint(opts, candidates, amount, mode) {
  const rid = candidates[0]?.rid, rows = state.races.get(rid);
  if (!rows?.length || candidates.some(o => o.borrowed)) return null;
  const probs = activeRows(rows).map(r => num(r["平均_勝率"]));
  if (!probs.every(p => Number.isFinite(p) && p >= 0 && p <= 1) || !probs.some(p => p > 0)) return null;
  let cache = jointCache.get(opts);
  if (!cache) {
    cache = { tri: harville(rows), matches: new Map() };
    jointCache.set(opts, cache);
  }
  const places = placeCount(rows);
  let best = null, bestP = -1;
  for (const opt of candidates) {
    const ts = planTickets(opt.parts, rows);
    if (!ts.length) continue;
    const matches = ts.map(x => {
      const key = ticketKey(x.kind, x.t);
      if (!cache.matches.has(key)) {
        const ix = [];
        let p = 0;
        cache.tri.forEach((y, i) => { if (hits(x.kind, x.t, y, places)) { ix.push(i); p += y[3]; } });
        cache.matches.set(key, { ix, p });
      }
      return cache.matches.get(key);
    });
    const odds = ts.map(x => x.csvOdds);
    const stakes = allocate(amount, matches.map(m => m.p), mode, odds);
    const covered = new Set();
    matches.forEach((m, i) => { if (stakes[i]) for (const j of m.ix) covered.add(j); });
    let p = 0;
    for (const j of covered) p += cache.tri[j][3];
    if (p > bestP + 1e-12 || (Math.abs(p - bestP) <= 1e-12 && (opt.honest ?? -1) > (best.honest ?? -1))) {
      best = opt; bestP = p;
    }
  }
  return best;
}
// U98(12/22): 額の区分が「見送り」(予想1位の予想の確度が低いレースの600円以上)なら true。下の区分の買い目で代えない(Codex Rv 12/23)。
// 借りた候補(推奨買い目がまだ無いレースの見込み)は parts が空なので対象にしない
function u98Skip(opts, amount) {
  if (!opts.length || opts[0].borrowed) return false;
  const at = opts.filter(x => x.tier === fundTierIndex(amount));
  return at.length > 0 && at.every(x => x.parts.length && x.parts.every(p => p["券種"] === "見送り"));
}
const U98_WHY = "見送り(予想1位の予想の確度が低いレース。600円以上の予算では買わない)";
function fundChoose(opts, amount, allocation = "均等") {
  if (u98Skip(opts, amount)) return null;
  // 配分額の区分の買い方。点数 × 100円 が配分額を超えるなら、収まる下の区分(どれも収まらなければ一番下)。
  // 回収率重視はおすすめ。的中重視は、収まる候補のうち過去の的中率が一番高いもの(同じなら確かめの回収率が高いもの)
  const byHit = xs => [...xs].sort((a, b) => (b.hit ?? -1) - (a.hit ?? -1) || (b.honest ?? -1) - (a.honest ?? -1))[0];
  const kinds2 = MODE_KINDS[fundMode()];
  if (kinds2) {
    // 的中重視(ワイド抜き)・ワイド: 券種別のうち、その券種だけ。収まる区分に無ければ下の区分、どこにも無ければおすすめ
    const ok2 = x => x.label !== "おすすめ" && x.label !== "組み合わせ" && x.parts.every(p => kinds2.has(p["券種"]));
    const t2 = fundTierIndex(amount);
    for (let k = t2; k >= 0; k--) {
      const fit = opts.filter(x => x.tier === k && x.n > 0 && x.n * 100 <= amount && ok2(x));
      if (fit.length) return byHit(fit);
    }
    const low2 = opts.filter(x => x.tier === 0 && ok2(x));
    if (low2.length) return byHit(low2);
  }
  const best = xs => fundMode() === "joint" ? (chooseByJoint(opts, xs, amount, allocation) || byHit(xs)) :
    fundMode() === "hit" ? byHit(xs) :
    (xs.find(x => fundLabel(x) === "おすすめ") || xs[0]);
  const t = fundTierIndex(amount);
  for (let k = t; k >= 0; k--) {
    const fit = opts.filter(x => x.tier === k && x.n > 0 && x.n * 100 <= amount);
    if (fit.length) return best(fit);
  }
  const low = opts.filter(x => x.tier === 0);
  return (low.length ? best(low) : opts[0]) || null;
}
function fundDistribute(budget, weights, cap) {
  // 重みに比例して 100円単位に配る(重み 0 は配らない)。cap は1レースの上限(予算に対する割合)。合計は予算を超えない(ml/fund_plan.py の distribute と同じ)
  const n = weights.length, units = Math.floor(budget / 100);
  const out = new Array(n).fill(0);
  if (units <= 0 || !weights.some(w => w > 0)) return out;
  const capU = cap ? Math.max(1, Math.floor(cap * units)) : units;
  let active = weights.map(w => w > 0);
  if (active.filter(Boolean).length > units) {
    const keep = new Set(weights.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]).slice(0, units).map(([, i]) => i));
    active = active.map((_, i) => keep.has(i));
  }
  const alloc = new Array(n).fill(0);
  let free = active.slice(), left = units;
  while (left > 1e-9 && free.some(Boolean)) {
    const ws = weights.reduce((s, w, i) => s + (free[i] ? w : 0), 0);
    const share = weights.map((w, i) => free[i] ? left * w / ws : 0);
    const over = share.map((s, i) => free[i] && alloc[i] + s > capU);
    if (over.some(Boolean)) {
      over.forEach((o, i) => { if (o) { alloc[i] = capU; free[i] = false; } });
      left = units - alloc.reduce((a, b) => a + b, 0);
      continue;
    }
    share.forEach((s, i) => alloc[i] += s);
    left = 0;
  }
  const base = alloc.map(a => Math.floor(a + 1e-9));
  let rest = units - base.reduce((a, b) => a + b, 0);
  const frac = alloc.map((a, i) => active[i] && base[i] < capU ? a - base[i] : -1);
  frac.map((f, i) => [f, i]).sort((a, b) => b[0] - a[0]).forEach(([f, i]) => { if (rest > 0 && f >= 0) { base[i]++; rest--; } });
  return base.map(u => u * 100);
}
function fundGroup(lv) { return lv == null ? null : lv <= 3 ? "低" : lv <= 7 ? "中" : "高"; }   // bet_plan.group と同じ
function fundCell(rid) {
  // 推奨表の組(自信の組 × 混戦の組)。予想 CSV の「自信の段階」「混戦の段階」から
  const rows = state.races.get(rid);
  if (!rows) return null;
  const c = fundGroup(confLevel(rows)?.lv), m = fundGroup(num(rows[0]["混戦の段階"]));
  return c && m ? c + m : null;
}
function fundCellOptions(date, rid) {
  if (raceBlocked(rid)) return [];
  // 推奨買い目がまだ無いレース(発走55分前ごろに出る)の見込み: 同じ日・同じ組の別のレースの推奨買い目の区分ごとの値を借りる
  // (推奨表は組 × 予算の区分ごとに1つなので、買い方と確かめの回収率は同じ。点数は頭数で少し変わる)
  const cell = fundCell(rid);
  if (!cell) return [];
  const compatible = r => fundOptions(r).filter(o => placeCount(state.races.get(rid) || []) !== 0 || o.parts.every(p => p["券種"] !== "複勝"));
  const src = sortedRaces().find(r => r !== rid && r.slice(0, 8) === date && state.plans.has(r) && fundCell(r) === cell && compatible(r).length);
  return src ? compatible(src).map(o => ({ ...o, parts: [], borrowed: src })) : [];
}
function fundPlan(date, fOver = null) {
  // その日の資金配分案。open = 対象のレース(発走前。振り返りなら全部)。ok = 対象のうち予想 CSV のあるレース(配分する)
  const f = fOver || fundOf(date);   // fOver: 日別ページの「もし推奨馬券を買ったら」用の仮の設定(覚えておく設定は変えない)
  // まず通常の自動選定で順位を算出し、表示・配分用には選択された上位だけを使う。
  const ranking = !fOver && f.prio ? prioRank(fundPlan(date, { ...f, prio: null, picks: {} })) : null;
  const ranked = ranking ? new Set(ranking.slice(0, prioCount(f.prio, ranking.length)).map(x => x.rid)) : null;
  const rids = sortedRaces().filter(rid => rid.slice(0, 8) === date);
  const jyos = [...new Set(rids.map(rid => rid.slice(8, 10)))];
  const inJyo = rids.filter(rid => !f.offJyo.includes(rid.slice(8, 10)));     // 対象の場のレース
  const open = inJyo.filter(rid => (f.past || !raceStarted(rid)) && !raceBlocked(rid));
  const budget = f.budget || 0;
  const ok = open.map(rid => {
    const own = fundOptions(rid);
    return own.length ? { rid, opts: own, pending: false } : state.plans.has(rid) ? null : { rid, opts: fundCellOptions(date, rid), pending: true };
  }).filter(Boolean);
  const items = ok;
  const first = ok.length ? budget / ok.length : 0;
  for (const x of ok) {
    const o0 = x.opts.length ? fundChoose(x.opts, first) : null;
    x.est0 = o0?.honest ?? null;
    x.tier0 = o0?.name || "";        // 判定に使った区分(予算 ÷ 対象のレース数 の額)
    const csv = state.races.get(x.rid)?.[0];
    if (csv && "見送り" in csv) {
      x.autoBuy = !["1", "true", "見送り", "○"].includes(String(csv["見送り"]).trim());
      x.autoWhy = csv["見送りの理由"] || "予想 CSV の「見送り」の列";
    } else if (u98Skip(x.opts, first)) {
      x.autoBuy = false;
      x.autoWhy = U98_WHY;
    } else if (x.est0 == null) {
      // 推奨買い目が無く、同じ組の別のレースからも借りられない: 判定待ち(✔ を付けて配分額だけ取っておく)
      x.autoBuy = true;
      x.wait = true;
      x.autoWhy = "推奨買い目がまだ無い(発走55分前ごろに出る)。出たら判定し直す";
    } else {
      x.autoBuy = x.est0 >= FUND_RULE.skip;
      x.autoWhy = `見込みの回収率 ${fix(x.est0)}%(${o0.name}の${fundLabel(o0)}${x.pending ? "。推奨買い目がまだ無いので、同じ自信・混戦の組の " +
        raceName(o0.borrowed) + " の値" : ""})${x.autoBuy ? "" : ` < ${FUND_RULE.skip}%`}`;
    }
    if ((f.diffOnly ?? diffOn("diffFund")) && x.autoBuy) {
      const same = favSame(x.rid);
      if (same !== false) {
        x.autoBuy = false; x.wait = false; x.diffOut = true; x.autoWhy = diffReason(same);
      }
    }
    x.pick = f.only ? f.only.has(x.rid) : x.rid in f.picks ? !!f.picks[x.rid] : ranked ? ranked.has(x.rid) : x.autoBuy;
  }
  // 重み(power > 0 のとき)は、✔ のレースの数で均等に割ったときの額の区分の見込みの回収率から
  const picked = ok.filter(x => x.pick);
  const share = picked.length ? budget / picked.length : 0;
  for (const x of ok) {
    const o = x.opts.length ? fundChoose(x.opts, share || first) : null;
    x.est = o?.honest ?? x.est0;
    x.w = !x.pick ? 0 : f.weightOf ? f.weightOf(x) : FUND_RULE.power ? Math.pow(Math.max((x.est ?? 0) / 100 - FUND_RULE.base, 1e-6), FUND_RULE.power) : 1;
  }
  const amt = fundDistribute(budget, ok.map(x => x.w), picked.length > 1 ? FUND_RULE.cap : null);
  const tc = new Map();
  ok.forEach((x, i) => {
    x.amount = amt[i];
    if (!x.amount) return;
    x.opt = x.opts.length ? fundChoose(x.opts, x.amount) : null;
    // 配分額の区分が見送り(U98)なら買い目なし(下の区分で代えない)。推奨買い目がまだのレースは opt が無くても額を取っておく
    if (!x.opt && !x.pending) { x.spent = 0; x.tickets = []; x.u98Out = u98Skip(x.opts, x.amount); return; }
    x.honestUsed = x.opt?.honest;
    x.spent = x.amount;          // 買い目がまだ無いレースは配分額をそのまま取っておく
    if (x.pending) return;
    // 買い目(推奨買い目 CSV の並び)と、配分額を1点100円から均等に(余りは確率の高い順)
    x.tickets = [];
    for (const ticket of planTickets(x.opt.parts, state.races.get(x.rid) || [])) {
      const v = ticketValue(x.rid, ticket.kind, ticket.t, tc);
      if (ticketEligible(state.races.get(x.rid), ticket)) x.tickets.push({ kind: ticket.kind, t: ticket.t, p: v.p ?? 0, o: v.o ?? ticket.csvOdds });
    }
    const ta = allocate(x.amount, x.tickets.map(y => y.p), "均等");
    x.tickets.forEach((y, j) => y.amount = ta[j]);
    x.spent = ta.reduce((a, b) => a + b, 0);
    const priced = x.tickets.filter(y => y.o && y.amount);
    const pc = priced.reduce((s, y) => s + y.amount, 0);
    x.ev = pc ? priced.reduce((s, y) => s + y.p * y.o * y.amount, 0) / pc * 100 : null;
    x.evPart = pc < x.spent;
    // 期待値に使ったオッズの日時(オッズ CSV があればその「オッズの種類」、無ければ推奨買い目 CSV の「オッズの種類」)と、推奨買い目の予想の段階
    const p0 = x.opt.parts[0] || {};
    x.oddsNote = (state.odds.has(x.rid) && state.oddsKind.get(x.rid)) || p0["オッズの種類"] || "";
    x.stage = p0["予想の段階"] || "";
  });
  const blocked = inJyo.filter(rid => (f.past || !raceStarted(rid)) && raceBlocked(rid));   // 取消などで外したレース(表の下に出す。A2)
  return { f, rids, jyos, inJyo, open, blocked, items, ok, picked, budget, spent: ok.reduce((s, x) => s + (x.spent || 0), 0) };
}
const SIM_BUDGETS = [1000, 5000, 10000];
function simBudgetSetting() {
  let saved = state.simBudgetSetting;
  try { saved = JSON.parse(localStorage.getItem("keiba-viewer:simBudget") || "null") || saved; } catch (e) {}
  const value = Number(saved?.value);
  return Number.isSafeInteger(value) && value >= 100 && value % 100 === 0 ? { value, custom: !!saved.custom } : { value: 5000, custom: false };
}
function setSimBudget(value, custom) {
  const setting = { value, custom };
  state.simBudgetSetting = setting;
  try { localStorage.setItem("keiba-viewer:simBudget", JSON.stringify(setting)); } catch (e) {}
}
function renderDaySim(date, raceLink) {
  const rids = sortedRaces().filter(rid => rid.slice(0, 8) === date);
  const jyos = [...new Set(rids.map(rid => rid.slice(8, 10)))];
  const setting = simBudgetSetting(), budget = setting.value;   // 11/28: 自由入力も(手入力)
  const jyo = state.simJyo === "all" || jyos.includes(state.simJyo) ? state.simJyo : "all";
  const base = { budget, picks: {}, past: true, byJyo: false, jyo: null, offJyo: jyo === "all" ? [] : jyos.filter(j => j !== jyo), diffOnly: diffOn("diffSim") };
  // 優先順位(2026-11-21 ユーザーの指示): 推奨(見送りでない)レースを、見込みの回収率と期待値で並べ、上から選ぶ。
  // 点数 = 見込みの回収率と期待値の平均(期待値はオッズのあるレースだけ。無ければ見込みの回収率だけ)
  const mode = simMode();
  FUND_MODE_OVERRIDE = mode;
  const P0 = fundPlan(date, base);
  const cand = prioRank(P0);
  const SELS = PRIO_SELS, sel = prioSel("simSel");
  const chosen = cand.slice(0, prioCount(sel, cand.length));
  const rank = new Map(cand.map((x, i) => [x.rid, { i: i + 1, score: x.score, ev: x.ev, est: x.est0 }]));
  // 配分: 見込みの回収率が高いほど多く(80% を超えた分に比例)
  const P = fundPlan(date, { ...base, only: new Set(chosen.map(x => x.rid)), weightOf: x => Math.max((x.est0 ?? 0) - 80, 5) });
  FUND_MODE_OVERRIDE = null;
  // 並び(2026-11-22 ユーザーの指示): 順位順(既定)か、レース順(発走の順。同じ時刻なら場の順)
  const simSort = state.simSort === "race" ? "race" : "rank";
  const order = new Map(rids.map((r, i) => [r, i]));
  const hs = rid => String(state.races.get(rid)?.[0]?.hasso_time ?? "").padStart(4, "0");
  P.ok.sort(simSort === "race" ? (a, b) => hs(a.rid).localeCompare(hs(b.rid)) || order.get(a.rid) - order.get(b.rid) :
    (a, b) => (rank.get(a.rid)?.i ?? 999) - (rank.get(b.rid)?.i ?? 999));
  const btn = (k, v, label, on) => `<button class="simBtn${on ? " on" : ""}" data-k="${k}" data-v="${v}">${label}</button>`;
  let h = `<div class="card day-fold"><h3>もし推奨馬券を一日の予算 ${budget.toLocaleString()}円で買ったら${updTag(["推奨買い目", "払戻"], rids)}</h3>` +
    `<div class="tabs" style="margin-bottom:6px"><span class="muted" style="align-self:center;margin-right:6px">予算:</span>` +
    SIM_BUDGETS.map(b => btn("simBudget", b, b.toLocaleString() + "円", !setting.custom && b === budget)).join("") +
    `<label>手入力 <input id="simBudgetInput" class="odds" type="number" min="100" step="100" inputmode="numeric" style="width:110px" value="${setting.custom ? budget : ""}" placeholder="金額"> 円</label><span class="muted">100円単位</span></div>` +
    `<div class="tabs" style="margin-bottom:8px"><span class="muted" style="align-self:center;margin-right:6px">場:</span>` +
    btn("simJyo", "all", "全場", jyo === "all") + jyos.map(j => btn("simJyo", j, esc(JYO[j] || j), j === jyo)).join("") + `</div>` +
    `<div class="tabs" style="margin-bottom:8px"><span class="muted" style="align-self:center;margin-right:6px">買うレース:</span>` +
    SELS.map(([k, l]) => btn("simSel", k, l, k === sel)).join("") +
    `<span class="muted" style="align-self:center;margin-left:6px">推奨 ${cand.length}レースのうち ${chosen.length}レース</span></div>` +
    `<div class="tabs" style="margin-bottom:8px">${diffBtns("diffSim")}</div>` +
    `<div class="tabs" style="margin-bottom:8px"><span class="muted" style="align-self:center;margin-right:6px">買い方:</span>` +
    FUND_MODES.map(([k, l]) => btn("simMode", k, l, mode === k)).join("") +
    `<span class="muted" style="align-self:center;margin-left:6px">(資金配分案のモードとは別)</span></div>` +
    "";   // 並びは表の列名(レース・順位)を押して変える(11/28 ユーザーの指示)
  const rows = [];
  let cost = 0, back = 0, setCost = 0, hitRaces = 0, setRaces = 0, waitRaces = 0;
  for (const x of P.ok) {
    if (!x.pick) { rows.push({ x, skip: true, out: rank.has(x.rid) }); continue; }
    if (!x.tickets?.length) { rows.push({ x, none: true }); continue; }
    const { tickets: ts, cost: rc, back: rb, settled, hit } = fundSettlement(x.rid, x.tickets);
    if (!rc) { rows.push({ x, none: true }); continue; }
    cost += rc;
    if (settled) { setCost += rc; back += rb; setRaces++; if (hit) hitRaces++; } else waitRaces++;
    rows.push({ x, ts, rc, rb, settled });
  }
  const sign = v => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v)).toLocaleString()}円`;
  h += `<div class="kpis" style="margin:0 0 8px">` +
    kpi(`${cost.toLocaleString()}円`, `使った額(${rows.filter(r => r.ts).length}レース。選外 ${rows.filter(r => r.out).length}・見送り ${rows.filter(r => r.skip && !r.out).length}レース)`) +
    kpi(setCost ? `<span class="${back >= setCost ? "hi" : ""}">${Math.round(back).toLocaleString()}円</span>` : "-", `払戻(結果の出た ${setRaces}レース)`) +
    kpi(setCost ? `<span class="${back >= setCost ? "hi" : ""}">${sign(back - setCost)}</span>` : "-", "収支(結果の出たレースだけ)") +
    kpi(setCost ? `<span class="${back >= setCost ? "hi" : ""}">${fix(back / setCost * 100)}%</span>` : "-", "回収率") +
    kpi(setRaces ? `${hitRaces} / ${setRaces}` : "-", "当たったレース") +
    (waitRaces ? kpi(`${waitRaces}レース`, "結果待ち(収支に入れない)") : "") + `</div>`;
  if (!P.ok.length) h += `<div class="muted">この場のレースの予想がありません。</div>`;
  else {
    h += `<div class="scroll" style="max-height:560px;overflow-y:auto"><table><tr><th class="simSortTh" data-v="race" style="cursor:pointer" title="押すとレース順(発走順)に並べる">レース${simSort === "race" ? " ▲" : ""}</th><th class="n simSortTh" data-v="rank" style="cursor:pointer" title="見込みの回収率と期待値の平均の順。押すと順位順に並べる">順位${simSort === "rank" ? " ▲" : ""}</th><th class="n">見込み</th><th class="n">期待値</th><th>買い方</th><th>券種</th><th>買い目</th><th class="n">金額</th><th class="n">払戻</th><th class="n">レースの収支</th></tr>`;
    for (const r of rows) {
      if (r.skip || r.none) {
        const rk = rank.get(r.x.rid);
        h += `<tr class="dim"><td>${raceLink(r.x.rid)}</td><td class="n">${rk ? rk.i : "-"}</td><td class="n">${rk ? fix(rk.est) + "%" : "-"}</td><td class="n">${rk?.ev != null ? fix(rk.ev) + "%" : "-"}</td>` +
          `<td colspan="6">${r.out ? "優先順位の外(選んだ数に入らない)" : r.skip ? "見送り(" + esc(r.x.autoWhy || "") + ")" : r.x.u98Out ? "配分額の区分が見送り(予想1位の予想の確度が低いレースの 600円以上)なので買い目なし" : "推奨買い目が無い(買えない)"}</td></tr>`;
        continue;
      }
      r.ts.forEach((t, i) => {
        const sep = (t.kind === "馬単" || t.kind === "3連単") ? "→" : "-";
        h += `<tr class="${t.back ? "hit" : ""}">` +
          (i ? "" : `<td rowspan="${r.ts.length}">${raceLink(r.x.rid)}</td>` +
            [rank.get(r.x.rid)?.i ?? "-", rank.get(r.x.rid) ? fix(rank.get(r.x.rid).est) + "%" : "-", rank.get(r.x.rid)?.ev != null ? fix(rank.get(r.x.rid).ev) + "%" : "-"]
              .map(v => `<td class="n" rowspan="${r.ts.length}">${v}</td>`).join("") +
            `<td rowspan="${r.ts.length}">${esc(r.x.opt?.how || "")}<div class="dim" style="font-size:11px">${r.rc.toLocaleString()}円</div></td>`) +
          `<td>${esc(t.kind)}</td><td><b>${esc(t.t.join(sep))}</b></td><td class="n">${t.amount.toLocaleString()}円</td>` +
          `<td class="n">${esc(settlementText(t))}</td>` +
          (i ? "" : `<td class="n" rowspan="${r.ts.length}">${r.settled ? `<b class="${r.rb >= r.rc ? "hi" : ""}">${sign(r.rb - r.rc)}</b>` : `<span class="dim">${r.rc.toLocaleString()}円 結果待ち</span>`}</td>`) + `</tr>`;
      });
    }
    h += `</table></div>`;
  }
  return h + `<div class="note">発走の前後を問わずこの日の全レース(選んだ場)で: 見込みの回収率が ${FUND_RULE.skip}% 未満のレースは見送り、` +
    `残りの推奨レースに、見込みの回収率と期待値(期待値はオッズのあるレースだけ。無ければ見込みの回収率だけ)の平均で順位を付け、「買うレース」で選んだ数だけ上から買う。` +
    `予算は選んだレースに、見込みの回収率が 80% を超えた分に比例して100円単位で配り(見込みの高いレースほど多い)、配分額の区分の推奨買い目(この欄の${modeName(mode)}のモード)を1点ずつ均等に買う。` +
    `資金配分案の ✔ の付け外し・予算とは別で、ここでの選択は覚えておくだけ。推奨買い目は発走55分前ごろの版なので、実際に買えたものとは違うことがある。結果は表示だけで、モデルには使わない。</div></div>`;
}

function periodFundDay(date, cfg) {
  const rids = sortedRaces().filter(rid => rid.slice(0, 8) === date);
  const jyos = [...new Set(rids.map(rid => rid.slice(8, 10)))];
  const selected = Array.isArray(cfg.jyos) ? cfg.jyos : [];
  const base = { budget: Math.max(0, Math.floor((+cfg.budget || 0) / 100) * 100), picks: {}, past: true,
    offJyo: selected.length ? jyos.filter(j => !selected.includes(j)) : [], diffOnly: !!cfg.diffOnly };
  FUND_MODE_OVERRIDE = FUND_MODES.some(([k]) => k === cfg.mode) ? cfg.mode : "roi";
  try {
    const initial = fundPlan(date, base);
    const sel = PRIO_SELS.some(([k]) => k === cfg.sel) ? cfg.sel : null;
    const ranked = sel ? prioRank(initial) : null;
    const P = ranked ? fundPlan(date, { ...base, only: new Set(ranked.slice(0, prioCount(sel, ranked.length)).map(x => x.rid)) }) : initial;
    let cost = 0, back = 0, settledCost = 0, hitRaces = 0, settledRaces = 0, pendingRaces = 0;
    const races = P.ok.filter(x => x.pick).map(x => {
      const tk = (x.tickets || []).filter(t => t.amount > 0);
      const result = tk.length ? fundSettlement(x.rid, tk) : null;
      const spent = result ? result.cost : (x.pending ? (x.spent || 0) : 0);
      const rows = state.races.get(x.rid) || [];
      const hitProb = tk.length && probabilityReady(rows) ? anyHitProb(harville(rows), tk, placeCount(rows)) : null;   // 個別ページの「どれか当たる確率」と同じ
      cost += spent;
      if (result?.settled) { settledCost += result.cost; back += result.back; settledRaces++; if (result.hit) hitRaces++; }
      else if (spent) pendingRaces++;
      return { rid: x.rid, race: raceName(x.rid), time: hhmm(state.races.get(x.rid)?.[0]?.hasso_time),
        estimate: x.est0, ev: x.ev, hitProb, how: x.opt?.how || "", amount: x.amount || 0, cost: spent,
        pending: !!x.pending, settled: !!result?.settled, back: result?.settled ? result.back : null,
        tickets: result?.tickets || [] };
    });
    return { date, budget: base.budget, cost, back, settledCost, hitRaces, settledRaces, pendingRaces,
      selected: P.picked.length, recommended: initial.ok.filter(x => x.autoBuy).length, races };
  } finally { FUND_MODE_OVERRIDE = null; }
}

function raceName(rid) { return rid ? `${JYO[rid.slice(8, 10)] || rid.slice(8, 10)} ${+rid.slice(14, 16)}R` : ""; }
// ---------- WIN5 の買い目の提案(2026-12-23 ユーザーの指示「日別ページに WIN5 の買い目の提案の欄を入れる」) ----------
// 対象の5レースは 日付フォルダの WIN5.csv(raceday が JRA-VAN の速報重勝式 0B51 から書く)。対象は決まっているので選ばせない(12/23 ユーザーの指示)。
// 1点100円。各レースで選ぶ馬の数の積が点数。予算の点数の中で、5レースとも当たる確率(各レースの選んだ馬の勝率の和の積)が
// 一番高い選び方を出す。同じ頭数なら勝率の上位から選ぶのが一番なので、レースごとの頭数の組を全部調べる(同じ確率なら点数の少ない方)。
// 勝率は予想 CSV の 平均_勝率(取消の馬を外して和を1に直す)。オッズ・人気は使わない。払戻の見込みは出さない。
// 結果が出たら、JRA-VAN の確定の払戻(的中の組・100円あたりの払戻金・的中票数)と、提案の買い目での払戻・収支を出す(12/23 ユーザーの指示)。
// プリセットの金額の決め方は docs/win5-plan.md(2023 年の WIN5 56日を cv の勝率で選んだときの当たる確率)。
const WIN5_PRESETS = [
  [1000, "少なめ", "10点。2023年の WIN5(56日)で、この選び方の当たる確率の平均 1.6%。試しに買う額"],
  [5000, "ふつう", "50点。平均 4.5%(1,000円の約3倍)。日別ページの「もし推奨馬券を買ったら」の既定の予算と同じ額"],
  [20000, "多め", "200点。平均 9.8%(ほぼ10回に1回)。100円あたりの確率は1,000円のときの約3割まで下がる"]];
const WIN5_KEY = "keiba-viewer:win5";            // {budget, preset}(すべての日で共通)
const WIN5_MAX_POINTS = 100000;                   // 手入力の上限(1,000万円)
function win5Saved() { try { return JSON.parse(localStorage.getItem(WIN5_KEY) || "{}") || {}; } catch { return {}; } }
function win5Budget() {
  const s = win5Saved(), b = num(s.budget);
  return b != null && b >= 100 ? Math.min(Math.floor(b / 100) * 100, WIN5_MAX_POINTS * 100) : WIN5_PRESETS[1][0];
}
function setWin5Budget(budget) {
  const b = Math.min(Math.max(100, Math.floor((+budget || 0) / 100) * 100), WIN5_MAX_POINTS * 100);
  try { localStorage.setItem(WIN5_KEY, JSON.stringify({ budget: b })); } catch {}
  return b;
}
// レースの馬: 取消(オッズで取消・作り直しで勝率が空)を外し、勝率の和を1に直して、勝率の高い順
// snap: 締切時の予想(WIN5_締切時の予想.csv)の行。あればこちらの勝率で(締切のあとに作り直した予想は使わない)
// 単勝オッズ・人気(odds・ninki)は表示だけ(12/24 ユーザーの指示「買い目候補の馬にその時点の単勝オッズと人気」)。選び方には使わない。
// 人気は取消を外した馬の単勝オッズの低い順(ninkiOf。同じオッズは同じ人気)
function win5Horses(rid, snap = null) {
  const rows = snap || state.races.get(rid);
  if (!rows?.length) return null;
  const act = snap ? rows.filter(r => num(r["オッズで取消"]) !== 1) : activeRows(rows), nk = ninkiOf(rid, act);
  const hs = act.map(r => ({ umaban: num(r.umaban), name: r.horse_name || r["馬名"] || "", p: num(r["平均_勝率"]),
    odds: num(r["単勝オッズ"]), ninki: nk.get(String(r.umaban)) ?? null }))
    .filter(x => x.umaban != null && x.p != null && x.p >= 0);
  const tot = hs.reduce((s, x) => s + x.p, 0);
  if (!hs.length || !(tot > 0)) return null;
  const out = hs.map(x => ({ ...x, p: x.p / tot })).sort((a, b) => b.p - a.p || a.umaban - b.umaban);
  out.oddsAt = String(rows.find(r => r["オッズの時刻"])?.["オッズの時刻"] || "");   // そのオッズの時刻(発表時刻)
  return out;
}
// このモデルの選び方で、最低いくらの予算なら取れたか(12/24 ユーザーの指示「win5 の結果の下に、最低いくらの予算にしたら取れたかの金額とその買い目の点数」)。
// legs: レースごとの馬(勝率の高い順)、wins: レースごとの1着の馬番(同着は複数)。
// 点数ちょうど p の組の中で一番高い確率を、全部の組(all)と当たる組(各レースの頭数 ≧ 勝ち馬の予想順位。hit)に分けて求める(レースごとに積を広げる)。
// 予算 n の提案は「p ≦ n の中で確率が一番高い組(同じなら点数の少ない方)」なので、確率の最高が更新される点数 p を小さい順に見て、
// その最高が当たる組なら、その p が取れる最低の点数(それより小さい予算の提案はどれも外れ)。
// {points, plan, ranks} / limit 点までで取れなければ points が null(upTo = limit) / 勝ち馬が予想に無いレースがあれば null
function win5MinBudget(legs, wins, limit = WIN5_MAX_POINTS) {
  if (!legs?.length || legs.some(h => !h?.length) || wins.some(w => !w?.length)) return null;
  const ranks = legs.map((hs, i) => { const k = hs.findIndex(x => wins[i].includes(x.umaban)); return k < 0 ? null : k + 1; });
  if (ranks.some(r => r == null)) return null;
  const EPS = 1e-12;
  let all = new Float64Array(limit + 1), hit = new Float64Array(limit + 1);
  all[1] = 1; hit[1] = 1;
  legs.forEach((hs, i) => {
    const S = []; let t = 0; hs.forEach(x => S.push(t += x.p));
    const na = new Float64Array(limit + 1), nh = new Float64Array(limit + 1);
    for (let p = 1; p <= limit; p++) {
      if (!(all[p] > 0)) continue;
      for (let k = 1; k <= hs.length && p * k <= limit; k++) {
        const q = p * k, s = Math.min(1, S[k - 1]);
        if (all[p] * s > na[q]) na[q] = all[p] * s;
        if (k >= ranks[i] && hit[p] > 0 && hit[p] * s > nh[q]) nh[q] = hit[p] * s;
      }
    }
    all = na; hit = nh;
  });
  let best = -1;
  for (let p = 1; p <= limit; p++) {
    if (!(all[p] > best + EPS)) continue;
    best = all[p];
    if (hit[p] >= all[p] - EPS) {
      const plan = win5Plan(legs, p);
      if (plan && plan.picks.every((ps, i) => ps.some(x => wins[i].includes(x.umaban)))) return { points: plan.points, plan, ranks };
    }
  }
  return { points: null, plan: null, ranks, upTo: limit };
}
// legs: レースごとの馬(勝率の高い順)。points: 点数の上限。{prob, points, ks(各レースの頭数), picks, legProb} か null
function win5Plan(legs, points) {
  if (!legs.length || legs.some(h => !h?.length) || !(points >= 1)) return null;
  const S = legs.map(h => { let s = 0; return h.map(x => (s += x.p)); });
  const EPS = 1e-12, ks = [];
  let best = null;
  const rec = (i, prod, pts) => {
    if (best && prod < best.prob - EPS) return;            // 勝率の和は1以下なので、これより先で上回れない
    if (i === S.length) {
      if (!best || prod > best.prob + EPS || (prod >= best.prob - EPS && pts < best.points)) best = { prob: prod, points: pts, ks: ks.slice() };
      return;
    }
    for (let k = S[i].length; k >= 1; k--) {              // 頭数の多い方から(よい組を早く見つけて、残りを打ち切る)
      if (pts * k > points) continue;
      ks.push(k); rec(i + 1, prod * Math.min(1, S[i][k - 1]), pts * k); ks.pop();
    }
  };
  rec(0, 1, 1);
  if (!best) return null;
  return { ...best, picks: legs.map((h, i) => h.slice(0, best.ks[i])), legProb: best.ks.map((k, i) => Math.min(1, S[i][k - 1])) };
}
// 発売の締切(1レース目の発走の5分前。JRA の WIN5 の案内)を過ぎたか。発走時刻が分からなければ、前の日までなら過ぎたとみる
function win5Closed(date, rid) {
  const t = String(state.races.get(rid)?.[0]?.hasso_time ?? "").padStart(4, "0");
  const today = (() => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; })();
  if (!/^\d{4}$/.test(t) || t === "0000") return date < today;
  const at = new Date(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4)).getTime() - 5 * 60000;
  return Date.now() >= at;
}
// 締切時の予想(5レースそろっているときだけ)。{at: 時刻, rows: race_id → 行} か null
function win5Snap(date, races) {
  const m = state.win5snap?.get(date);
  if (!m || !races.length || !races.every(r => m.get(r)?.length)) return null;
  return { at: m.get(races[0])[0]["締切前の時刻"] || "", rows: m };
}
// 取れた最低の予算の過去の値(12/24 ユーザーの指示「取れた最低の予算の平均」)。2019〜2023 年の実際の WIN5 280日に、
// 本番の勝率(検証期間の値)で同じ求め方をした最低の予算。平均は大きな日に引っぱられるので中央値も添える(work/win5/win5_minbudget.py)
const WIN5_MIN_PAST = { days: 280, mean: 3424800, median: 647400 };
// 5レースとも当たる確率の目安の基準(12/24 ユーザーの指示「標準より高いか低いかの目安のアイコン」)。2023年の実際の WIN5(56日)の対象レースに
// 本番の6本の検証期間の勝率を当日と同じく組み立てて当て、点数ごとに最適な選び方をしたときの確率の 10・25・50・75・90% 点(work/win5/win5_baseline.py)
const WIN5_BASE = {"days":56,"grid":[1,2,3,4,6,8,10,15,20,30,40,50,75,100,150,200,300,500,750,1000,2000,5000,10000,100000],"p":[[0.000746,0.001182,0.001773,0.002802,0.004716],[0.001473,0.002167,0.003358,0.005263,0.00903],[0.002066,0.003026,0.004645,0.007073,0.011751],[0.002848,0.003905,0.005776,0.009646,0.015373],[0.00405,0.005525,0.008013,0.013242,0.020382],[0.005147,0.006773,0.009945,0.016404,0.024701],[0.005542,0.007456,0.011375,0.018906,0.0271],[0.007647,0.010017,0.015874,0.025147,0.033825],[0.010356,0.012592,0.019636,0.032294,0.045447],[0.01393,0.017135,0.027527,0.040681,0.057406],[0.017298,0.020976,0.032511,0.049615,0.06543],[0.020497,0.024883,0.03819,0.055968,0.073961],[0.027196,0.032348,0.049137,0.068414,0.090416],[0.031851,0.038372,0.057342,0.081659,0.101907],[0.041486,0.051748,0.074346,0.103329,0.126],[0.049592,0.062361,0.085085,0.119947,0.145679],[0.064303,0.079723,0.109695,0.141063,0.174446],[0.085765,0.108555,0.137554,0.176184,0.219743],[0.109094,0.135542,0.169017,0.209552,0.26601],[0.13008,0.155488,0.19197,0.235377,0.300514],[0.182891,0.215361,0.261744,0.305038,0.391621],[0.268446,0.329788,0.370864,0.421502,0.512119],[0.351965,0.428641,0.461436,0.525545,0.601754],[0.760177,0.7906,0.847517,0.884068,0.925395]]};
// 点数 n の基準(分位点5つ)。格子のあいだは点数・確率とも対数で直線に結ぶ
function win5Base(n) {
  const g = WIN5_BASE.grid, P = WIN5_BASE.p;
  if (n <= g[0]) return P[0];
  if (n >= g[g.length - 1]) return P[g.length - 1];
  const i = g.findIndex(x => x >= n);
  if (g[i] === n) return P[i];
  const t = Math.log(n / g[i - 1]) / Math.log(g[i] / g[i - 1]);
  return P[i].map((v, j) => Math.exp(Math.log(P[i - 1][j]) * (1 - t) + Math.log(v) * t));
}
// ふだんより高いか低いかの印。真ん中の半分(25〜75%点)より上は高め、下は低め。
// n は予算の点数(予算÷100)。基準も「n 点までで最適に選んだとき」なので、実際に使った点数(n より少ないことがある)ではなく予算の点数で比べる
function win5Mark(prob, n) {
  const q = win5Base(n), f = v => `${(v * 100).toFixed(v < 0.01 ? 2 : 1)}%`;
  const [cls, icon, word] = prob >= q[3] ? ["up", "▲", "高め"] : prob <= q[1] ? ["down", "▼", "低め"] : ["", "●", "ふつう"];
  const tip = `ふだんの WIN5 と比べた目安。同じ予算(${n.toLocaleString()}点まで)で、2023年の WIN5(${WIN5_BASE.days}日)の中央値 ${f(q[2])}、真ん中の半分の日は ${f(q[1])}〜${f(q[3])}(この幅より上が高め・下が低め)`;
  // ふだん(中央値)との差を小さな字で添える(12/24 ユーザーの指示「標準とどのくらい差があるかを小さな文字で補足」)。差はポイント、比は倍
  const d = (prob - q[2]) * 100, r = prob / q[2], dp = Math.abs(d) < 0.1 ? d.toFixed(2) : d.toFixed(1);
  return `<span class="chip ${cls} w5-mark" title="${esc(tip)}">${icon} ${word}</span>` +
    `<small class="w5-vs" title="${esc(tip)}">ふだん ${f(q[2])}(${d >= 0 ? "+" : ""}${dp}ポイント・${r.toFixed(r < 10 ? 1 : 0)}倍)</small>`;
}
// その日の対象の5レース(WIN5.csv の順)。届いていなければ races は空。払戻発表・成績なら settled と払戻
function win5Info(date) {
  const csv = state.win5?.get(date) || null, r0 = csv?.[0] || {};
  const split = k => String(r0[k] ?? "").split("/").filter(x => x.trim() !== "");
  const yens = split("払戻金").map(Number), votes = split("的中票数").map(Number);
  const payouts = split("的中").map((c, i) => ({ combo: c.split("-").map(Number), yen: yens[i], votes: votes[i] }))
    .filter(x => x.combo.length === 5 && x.combo.every(u => u > 0) && x.yen > 0);
  const kubun = r0["データ区分"] || "";
  return { races: csv ? csv.map(r => String(r.race_id)) : [], cancel: num(r0["中止"]) === 1,
    carry: num(r0["キャリーオーバー"]), kubun, settled: kubun === "払戻発表" || kubun === "成績", payouts,
    noHit: num(r0["的中無"]) === 1, refund: num(r0["返還"]) === 1, fail: num(r0["不成立"]) === 1, carryLeft: num(r0["キャリーオーバー残高"]) };
}
function win5Winners(rid) {
  const res = state.results.get(rid);
  if (!res?.length || !res.some(r => num(r["着順"]) != null)) return null;
  return res.filter(r => num(r["着順"]) === 1).map(r => num(r["馬番"]));
}
function renderWin5(date) {
  const info = win5Info(date), budget = win5Budget();
  const label = rid => `${JYO[rid.slice(8, 10)] || rid.slice(8, 10)} ${+rid.slice(14, 16)}R`;
  let h = `<div class="card day-fold win5-card" data-sec="win5"><h3>WIN5 の買い目の提案（仮）<button class="help" id="win5Help" title="WIN5 の買い目の決め方と確率の出し方">？</button>${updTag("予想", info.races)}</h3>`;
  if (!info.races.length) return h + `<div class="muted">この日の WIN5 の対象レースはまだ届いていません(WIN5 の発売が始まると JRA-VAN から届き、ここに出ます。WIN5 の無い日は出ません)。</div></div>`;
  if (info.races.length !== 5) return h + `<div class="muted">WIN5 の対象の5レースがそろっていません(${info.races.length}レース分だけ届いています)。そろったら、ここに買い目を出します。</div></div>`;
  h += `<div class="calc win5-src" style="margin-bottom:6px"><span class="chip up" title="JRA-VAN の速報重勝式(WIN5)から(${esc(info.kubun)})">WIN5 の対象レース(JRA-VAN)</span>` +
    (info.cancel ? ` <span class="chip down">この日の WIN5 は中止</span>` : "") +
    (info.carry > 0 ? ` <span class="chip" title="開催日の始めのキャリーオーバー(JRA-VAN)">キャリーオーバー ${info.carry.toLocaleString()}円</span>` : "") + `</div>`;
  if (info.cancel) return h + `<div class="muted">この日の WIN5 は中止のため、買い目は出しません。</div></div>`;
  // 予算: プリセット3つか手入力
  h += `<div class="calc win5-budget" style="margin-bottom:8px"><span class="tabs" style="margin:0">` +
    WIN5_PRESETS.map(([v, n, tip]) => `<button class="win5Preset${v === budget ? " on" : ""}" data-v="${v}" title="${esc(tip)}">${n} ${v.toLocaleString()}円</button>`).join("") + `</span>` +
    `<label>手入力 <input id="win5Budget" class="odds" inputmode="numeric" style="width:100px" value="${WIN5_PRESETS.some(p => p[0] === budget) ? "" : budget}" placeholder="例 3000"> 円</label></div>`;
  // 締切を過ぎたら、締切時の予想で選ぶ(結果の当たり外れを買えた時点の買い目で見るため。12/23 Rv)。残っていなければ今の予想で選び直す
  const closed = win5Closed(date, info.races[0]), snap = closed ? win5Snap(date, info.races) : null;
  const legs = info.races.map(rid => win5Horses(rid, snap?.rows.get(rid)));
  const plan = legs.every(Boolean) ? win5Plan(legs, Math.floor(budget / 100)) : null;
  // 5レースの表。1着は結果 CSV から(無ければ WIN5 の払戻の組から)
  const fromPay = i => info.settled && info.payouts.length ? [...new Set(info.payouts.map(p => p.combo[i]))] : null;
  const wins = info.races.map((rid, i) => win5Winners(rid) || fromPay(i));
  // 払戻が出ていればその的中の組で(提案の買い目に入っている組の払戻の合計が払戻額。1点100円)、無ければ結果 CSV で当否
  const myPays = plan && info.settled ? info.payouts.filter(p => p.combo.every((u, i) => plan.picks[i].some(x => x.umaban === u))) : [];
  const back = myPays.reduce((t, p) => t + p.yen, 0);
  // 返還: 締切のあとに取消・除外になった馬の入った組は、買った額が戻る。どの馬か分からないときは収支を出さない(12/29 Codex Rv)
  const gone = info.races.map(rid => new Set([...(state.races.get(rid) || []).filter(r => num(r["オッズで取消"]) === 1).map(r => num(r.umaban)),
    ...(state.pays.get(rid) || []).flatMap(r => String(r["返還馬番"] || "").split(",").filter(Boolean).map(Number))]));
  const refundPts = plan && info.settled && info.refund ? plan.points - plan.picks.reduce((n, ps, i) => n * ps.filter(x => !gone[i].has(x.umaban)).length, 1) : 0;
  // 返還の対象は、5レースとも払戻の CSV(返還馬番)が届いてはじめて全部分かる。1レース分だけで収支を決めない(12/29 Codex Rv 3)
  const goneKnown = info.races.every(rid => (state.pays.get(rid) || []).some(r => "返還馬番" in r && r["精算区分"] !== "未確認" && r["券種"] !== "枠連"));
  const noNet = info.fail || (info.refund && !(goneKnown && gone.some(g => g.size))), got = back + refundPts * 100;
  const allDone = plan && (info.settled || wins.every(Boolean));
  const hit = !allDone ? null : info.settled ? myPays.length > 0 : plan.picks.every((ps, i) => ps.some(x => wins[i].includes(x.umaban)));
  if (plan) h += `<div class="kpis" style="margin:0 0 8px">` +
    kpi(`${(plan.prob * 100).toFixed(plan.prob < 0.01 ? 2 : 1)}% ${win5Mark(plan.prob, Math.min(WIN5_MAX_POINTS, Math.floor(budget / 100)))}`, "5レースとも当たる確率(モデル)") +
    kpi(`${plan.points.toLocaleString()}点`, `${(plan.points * 100).toLocaleString()}円(予算 ${budget.toLocaleString()}円${budget - plan.points * 100 >= 100 ? `・残り ${(budget - plan.points * 100).toLocaleString()}円` : ""})`) +
    (allDone ? kpi(hit ? "的中" : info.settled && info.fail ? "不成立" : info.settled && noNet ? "未確定" : refundPts && refundPts === plan.points ? "返還" : "外れ", info.settled ? "提案の買い目の結果" : "結果(5レースとも結果が出た)") : "") +
    (allDone && info.settled ? (noNet ? kpi("-", info.fail ? "払戻・収支(WIN5 が不成立のため出さない)" : "払戻・収支(返還の対象の馬が分からないため出さない)") :
      kpi(`${got.toLocaleString()}円`, `払戻(提案の買い目${refundPts ? `。返還 ${refundPts.toLocaleString()}点 ${(refundPts * 100).toLocaleString()}円を含む` : ""})`) +
      kpi(`${got - plan.points * 100 >= 0 ? "+" : ""}${(got - plan.points * 100).toLocaleString()}円`, "収支(払戻 − 購入額)")) : "") + `</div>`;
  else h += `<div class="muted" style="margin-bottom:6px">${info.races.filter((r, i) => !legs[i]).map(label).join("・")} の予想がまだ無いので、買い目を出せません。</div>`;
  if (plan && closed) h += `<div class="note" style="margin:0 0 6px">${snap ? `発売の締切(1レース目の発走の5分前)の時点の予想(${esc(snap.at)} に残した勝率)で選んだ買い目です。締切のあとの作り直しは使っていません。` :
    `締切の時点の予想が残っていない日なので、今の予想で選び直した買い目です(締切のあとの作り直しが入っていることがあり、当時この欄に出ていた買い目と違うことがあります)。`}</div>`;
  h += `<div class="scroll"><table class="win5-table"><tr class="w5-head"><th>レース</th><th class="n">頭数</th><th>選んだ馬(馬番 馬名 勝率 単勝オッズ・人気)</th><th class="n">勝率の和</th>${wins.some(Boolean) ? "<th>結果</th>" : ""}</tr>`;
  info.races.forEach((rid, i) => {
    const ps = plan?.picks[i] || [], w = wins[i], rows = state.races.get(rid), r0 = rows?.[0], name = state.info.get(rid)?.["レース名"] || "";
    // 自信・混戦(100段階。レース一覧・個別レースと同じ。12/23 ユーザーの指示)
    const c = rows?.length ? confLevel(rows) : null, mlv = num(r0?.["混戦の段階"]);
    const cm = [c ? `自信 <b>${c.score}</b><small>(${CONF_WORDS[c.lv] || ""})</small>` : "", mlv ? `混戦 <b>${mixScore(r0, mlv)}</b><small>(${MIX_WORDS[mlv] || ""})</small>` : ""].filter(Boolean).join("・");
    // 勝った馬: 馬名・モデルの勝率(取消を外して和を1にした値)・予想の順位・単勝オッズと人気
    const hs = legs[i] || [], winTxt = (w || []).map(u => { const k = hs.findIndex(x => x.umaban === u), x = hs[k];
      const nm = x?.name || (rows || []).find(r => num(r.umaban) === u)?.horse_name || "";
      // 単勝オッズ・人気も添える(12/24 ユーザーの指示。候補の馬と同じ時点の値。表示だけ)
      return `<b>${u}</b> ${esc(nm)}${x ? ` <span class="muted">勝率 ${pct(x.p)}・${k + 1}位</span>` : ""}` +
        `${x?.odds != null ? ` <span class="w5-o">${fix(x.odds)}倍・${x.ninki}人気</span>` : ""}`; }).join("<br>");
    const ok = w && plan ? ps.some(x => w.includes(x.umaban)) : null;
    h += `<tr><td class="w5-race"><b>${i + 1}</b> <a href="#" class="dayRace" data-rid="${rid}" title="個別ページを開く">${esc(label(rid))}</a>` +
      `${r0?.hasso_time ? ` <span class="muted">${hhmm(r0.hasso_time)}</span>` : ""}${name ? ` <span class="w5-name">${esc(name)}</span>` : ""}` +
      `${cm ? `<div class="w5-cm">${cm}</div>` : ""}</td>` +
      `<td class="n w5-k" data-l="頭数">${plan ? `${ps.length}<small>/${legs[i].length}</small>` : ""}</td>` +
      `<td class="w5-picks">${ps.map(x => `<span class="w5-h${w?.includes(x.umaban) ? " win" : ""}"><b>${x.umaban}</b> ${esc(x.name)} <span class="muted">${pct(x.p)}</span>${x.odds != null ? ` <span class="w5-o">${fix(x.odds)}倍・${x.ninki}人気</span>` : ""}</span>`).join("")}</td>` +
      `<td class="n w5-sum" data-l="勝率の和">${plan ? pct(plan.legProb[i]) : ""}</td>` +
      (wins.some(Boolean) ? `<td class="w5-res">${w ? `${ok == null ? "" : ok ? `<span class="chip up">○</span> ` : `<span class="chip down">×</span> `}1着 ${winTxt}` : ""}</td>` : "") + `</tr>`;
  });
  h += `</table></div>`;
  // 単勝オッズ・人気の時点(締切の前は今の値、締切のあとは締切時に残した値、残っていない日は各レースの最後の値)
  if (plan && legs.some(h => h.some(x => x.odds != null))) {
    const at = [...new Set(legs.map(h => h.oddsAt).filter(Boolean))];
    const when = !closed ? "今の値" : snap ? "締切の時点に残した値" : "各レースの最後に取った値";
    h += `<div class="note" style="margin:4px 0 0">単勝オッズ・人気は${when}${at.length ? `(オッズの時刻 ${esc(at.length > 2 ? `${at[0]}〜${at[at.length - 1]}` : at.join("・"))})` : ""}。` +
      `${closed && !snap ? "締切の時点の値は残っていない日です。" : ""}表示だけで、買い目の選び方には使っていない。</div>`;
  }
  // WIN5 の結果(JRA-VAN の確定の払戻)
  if (info.settled) h += `<div class="pace win5-result"><div class="pl">WIN5 の結果</div><div>` +
    (info.payouts.length ? info.payouts.map(p => `<b>${p.combo.join("-")}</b> 払戻 <b>${p.yen.toLocaleString()}円</b> <span class="muted">(100円あたり・的中 ${(p.votes ?? 0).toLocaleString()}票)</span>`).join("<br>") :
      info.noHit ? `<b>的中なし</b>` : `<span class="muted">払戻の値がありません</span>`) +
    (info.refund ? ` <span class="chip warn">返還あり</span>` : "") + (info.fail ? ` <span class="chip warn">不成立</span>` : "") +
    (info.carryLeft > 0 ? `<div class="muted">次回へのキャリーオーバー ${info.carryLeft.toLocaleString()}円</div>` : "") + `</div></div>`;
  // このモデルで取れた最低の予算(5レースとも1着が分かったとき。勝率は買い目と同じ = 締切のあとは締切時の予想)
  if (plan && wins.every(w => w?.length)) {
    // 予算を変えるたびの描き直しで計算し直さないよう、勝率と1着が同じなら前の結果を使う
    const key = date + "|" + JSON.stringify(legs.map(h => h.map(x => [x.umaban, +x.p.toFixed(6)]))) + "|" + JSON.stringify(wins);
    if (win5MinBudget.key !== key) { win5MinBudget.key = key; win5MinBudget.last = win5MinBudget(legs, wins); }
    const mb = win5MinBudget.last, rk = mb?.ranks ? `勝ち馬の予想順位 ${mb.ranks.map(r => `${r}位`).join("・")}` : "";
    const past = `<div class="pace win5-min-past"><div class="pl">取れた最低の予算の平均</div><div><b>${WIN5_MIN_PAST.mean.toLocaleString()}円</b>` +
      ` <span class="muted">(中央値 ${WIN5_MIN_PAST.median.toLocaleString()}円)</span>` +
      `<div class="muted">2019〜2023年の WIN5 ${WIN5_MIN_PAST.days}日に、このモデルの勝率で同じく求めた値。大きく荒れた日に平均が引っぱられるので、ふつうの日の目安は中央値。</div></div></div>`;
    h += `<div class="pace win5-min"><div class="pl">取れた最低の予算</div><div>` +
      (!mb ? `<span class="muted">勝ち馬が予想に入っていないレースがあるため出せません</span>` :
        mb.points == null ? `<b>${(mb.upTo * 100).toLocaleString()}円(${mb.upTo.toLocaleString()}点)まで</b>の予算では、この選び方では取れなかった <span class="muted">(${rk})</span>` :
        `<b>${(mb.points * 100).toLocaleString()}円</b>(${mb.points.toLocaleString()}点。各レース ${mb.plan.ks.join("・")}頭) <span class="muted">${rk}</span>` +
        `<div class="muted">このモデルの勝率で、予算をこの額にしたときの提案の買い目なら5レースとも当たっていた(これより少ない予算の提案では外れ)。</div>`) + `</div></div>` + past;
  }
  if (plan) h += `<div class="calc" style="margin-top:6px"><button id="win5Copy" title="買い目を文字で写す">買い目を写す</button> <span class="muted win5-line">${esc(plan.picks.map((ps, i) => `${i + 1}レース目 ${ps.map(x => x.umaban).sort((a, b) => a - b).join(",")}`).join(" / "))}</span></div>`;
  h += `<div class="note">モデルの勝率から出した確率で、払戻の見込みは出していない(オッズ・人気は使っていない)。払戻は結果が出てからの JRA-VAN の確定の値。決め方は ？ を押す。</div></div>`;
  return h;
}
function win5HelpHTML() {
  return `<p>WIN5 は指定の5レースの1着をすべて当てる馬券で、1点100円。各レースで選ぶ馬の数を掛けたものが点数になる(例: 2頭×1頭×3頭×1頭×2頭 = 12点 = 1,200円)。</p>` +
    `<h3>確率の出し方</h3><p>各馬の勝率は予想 CSV の「平均_勝率」(本番のモデルの単勝の確率)。取消の馬を外して、レースごとに和が1になるよう直す。` +
    `レースで選んだ馬の勝率の和が、そのレースで当たる確率。5レースは別のレースなので、5つを掛けたものを「5レースとも当たる確率」とする。</p>` +
    `<h3>買い目の決め方</h3><p>予算 ÷ 100円 を点数の上限として、5レースとも当たる確率が一番高くなる選び方を出す。` +
    `同じ頭数なら勝率の高い順に選ぶのが一番なので、各レースの頭数の組み合わせを全部調べて決める(同じ確率なら点数の少ない方)。` +
    `点数が予算より少なくなることがある(頭数を1頭増やすと点数が何倍にもなるため)。</p>` +
    `<h3>予算のプリセット</h3><ul>` + WIN5_PRESETS.map(([v, n, tip]) => `<li><b>${n} ${v.toLocaleString()}円</b>: ${esc(tip)}</li>`).join("") + `</ul>` +
    `<p>確かめ(2019〜2023年の交差検証の勝率だけ。2024年以降は使っていない): 上位 k 頭の勝率の和と、その中から勝ち馬が出た割合はよく合う` +
    `(例: 上位2頭 予想 50.8% / 実際 51.4%、上位4頭 73.2% / 73.8%)。2023年の WIN5 の対象レース 280 では、実際のほうが少し多く当たった` +
    `(上位3頭 60.1% / 66.1%。1年分なので幅は大きい)。この確率は控えめな見込みとして見る。</p>` +
    `<h3>対象レース</h3><p>JRA-VAN の速報重勝式(WIN5)が届くと自動で入る(WIN5 の発売が始まってから。開催日の処理が1時間おきに取りに行く)。` +
    `払戻の見込み・期待値は出していない。</p>` +
    `<h3>締切のあと</h3><p>WIN5 の発売は1レース目の発走の5分前に締め切られる。締切のあとは、その時点の予想(当日の処理が残した勝率)で買い目を出し、当たり外れ・払戻もその買い目で見る。` +
    `残っていない日は今の予想で選び直す(欄にそう書く)。勝率は取消の馬を外して和を1に直した値なので、個別ページの勝率より少し大きいことがある。</p>` +
    `<h3>高め・ふつう・低め</h3><p>確率の横の印は、ふだんの WIN5 と比べた目安。2023年の実際の WIN5(${WIN5_BASE.days}日)の対象レースに、同じ作り方の勝率(検証期間の値)で` +
    `同じ点数の買い目を選んだときの確率と比べる。真ん中の半分の日(25〜75%)より上なら「高め」、下なら「低め」。印にマウスを重ねると中央値と幅を出す。` +
    `堅いレースが多い日は高め、混戦のレースが多い日は低めになる。</p>` +
    `<h3>取れた最低の予算</h3><p>5レースとも1着が分かると、このモデルの勝率で予算を変えたとき、提案の買い目が5レースとも当たる最低の予算と点数を出す。` +
    `各レースで勝ち馬の予想順位までは選ぶ必要がある。点数ごとに一番確率の高い選び方を求め、それが勝ち馬を全部含む最小の点数を答えにする。` +
    `「取れた最低の予算の平均」は、2019〜2023年の WIN5 ${WIN5_MIN_PAST.days}日に、このモデルの勝率(その年を学習に使っていない値)で同じく求めた最低の予算の平均と中央値。</p>` +
    `<h3>結果と払戻</h3><p>レースの結果が出ると、選んだ馬が1着だったか(○×)を出す。WIN5 の払戻が発表されると、的中の組・100円あたりの払戻金・的中票数` +
    `(的中なしなら次回へのキャリーオーバー)と、提案の買い目での払戻・収支(払戻 − 点数×100円)を出す。払戻は JRA-VAN の速報重勝式(当日)か成績(月曜)の値。</p>`;
}
function bindWin5(date) {
  const main = document.getElementById("main");
  const again = () => keepScroll(() => renderDayPage(date));
  main.querySelectorAll("button.win5Preset").forEach(b => b.onclick = () => { setWin5Budget(+b.dataset.v); again(); });
  const inp = document.getElementById("win5Budget");
  if (inp) {
    const apply = () => {
      const raw = inp.value.trim(), v = Number(raw.replace(/[,，円]/g, ""));
      if (!raw) return;
      if (!Number.isFinite(v) || v < 100) { inp.setCustomValidity("100円以上の金額を入力してください"); inp.reportValidity(); return; }
      inp.setCustomValidity(""); setWin5Budget(v); again();
    };
    inp.oninput = () => inp.setCustomValidity("");
    inp.onchange = apply;
    inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); apply(); } };
  }
  const copy = document.getElementById("win5Copy");
  if (copy) copy.onclick = async () => {
    const text = main.querySelector(".win5-line")?.textContent || "";
    try { await navigator.clipboard.writeText(text); copy.textContent = "写しました"; } catch { copy.textContent = "写せませんでした"; }
  };
  const help = document.getElementById("win5Help");
  if (help) help.onclick = e => { e.stopPropagation(); openHelp("keiba-viewer-win5", "WIN5 の買い目の説明", "WIN5 の買い目の提案（仮）の決め方", win5HelpHTML()); };
}
function renderFund(date, raceLink) {
  const P = fundPlan(date), f = P.f;
  const started = P.inJyo.length - P.open.length;
  let h = `<div class="card fund-card day-fold"><h3>資金配分案（仮）<button class="help" id="fundHelp" title="資金配分案の使い方と決め方">？</button>${updTag(["推奨買い目", "予想"], sortedRaces().filter(r => r.slice(0, 8) === date))}</h3>` +
    // 対象の場(✔ の無い場は資金配分の対象から外す)
    `<div class="calc fund-jyos" style="margin-bottom:6px"><span class="muted">対象の場:</span>` +
    P.jyos.map(j => `<label><input type="checkbox" class="fundJyoOn" data-j="${j}" ${f.offJyo.includes(j) ? "" : "checked"}> ${esc(JYO[j] || j)}</label>`).join("") +
    `<button id="fundJyoAll" title="全部の場を資金配分の対象にする" ${f.offJyo.some(j => P.jyos.includes(j)) ? "" : "disabled"}>全場選択</button></div>` +
    `<div class="calc" style="margin-bottom:8px"><label>この日の予算 <input id="fundBudget" class="odds" inputmode="numeric" style="width:110px" value="${f.budget ?? ""}" placeholder="例 10000"> 円</label>` +
    `<button id="fundAuto" title="✔ を最初の自動の選定(購入推奨に ✔、見送り推奨は ✔ なし)に戻す">✔ を自動の選定に戻す</button>` +
    `<span class="tabs fundMode" style="margin:0" title="レースごとに買う買い方の選び方(このブラウザに覚えておく)">` +
    FUND_MODES
      .map(([m, t, tip]) => `<button data-m="${m}" class="${fundMode() === m ? "on" : ""}" title="${tip}">${t}</button>`).join("") + `</span>` +
    `<span class="tabs fundDiff" style="margin:0">${diffBtns("diffFund", "")}</span>` +
    `<label title="前の日付の振り返りや、発走済みのレースも入れて見たいとき"><input type="checkbox" id="fundPast" ${f.past ? "checked" : ""}> 発走済み・結果の出たレースも入れる</label></div>`;
  h += `<div class="calc" style="margin-bottom:8px"><span class="muted">買うレース:</span><span class="tabs fundPrio">` +
    [["auto", "自動"], ...PRIO_SELS].map(([k, label]) => `<button data-v="${k}" class="${(f.prio || "auto") === k ? "on" : ""}">${label}</button>`).join("") +
    `</span><span class="muted">上位は見込みの回収率と期待値で選択（判定待ちは除く）</span></div>`;
  if (!P.inJyo.length) return h + `<div class="muted">${P.rids.length ? "対象の場が選ばれていません。上の「対象の場」に ✔ を入れるか「全場選択」を押す。" : "この日のレースがありません。"}</div></div>`;
  if (!P.open.length) return h + blockedNote(P.blocked, raceLink, "資金配分") + `<div class="muted">${P.rids.length ? `発走前のレースがありません(この日の ${P.rids.length}レースはどれも発走済み・結果あり)。振り返るときは「発走済み・結果の出たレースも入れる」に ✔ を入れる。` : "この日のレースがありません。"}</div></div>`;
  const pending = P.ok.filter(x => x.pending).length;
  if (!P.budget) h += `<div class="muted" style="margin-bottom:6px">予算を入れると、✔ のレースに配分します(下の表は ✔ と見込みの回収率だけ)。</div>`;
  else {
    const left = P.budget - P.spent;
    h += `<div class="kpis" style="margin:0 0 8px">` +
      kpi(`${P.picked.length} / ${P.ok.length}`, `✔ のレース / 対象のレース(${P.inJyo.length < P.rids.length ? `${P.jyos.filter(j => !f.offJyo.includes(j)).map(j => JYO[j] || j).join("・")}の` : ""}発走前${started && !f.past ? `。発走済み ${started}レースは除く` : ""})`) +
      kpi(`${P.spent.toLocaleString()}円`, `配分の合計(予算 ${P.budget.toLocaleString()}円${left > 0 ? `・残り ${left.toLocaleString()}円` : ""})`) +
      fundResultKpis(P) +
      kpi(P.ok.filter(x => x.autoBuy).length, `購入推奨（仮）(見込みの回収率 ${FUND_RULE.skip}%以上)`) +
      (pending ? kpi(pending, "推奨買い目がまだのレース(配分額は取っておく)") : "") + `</div>`;
  }
  if (P.budget && P.spent) h += `<div class="calc" style="margin:0 0 8px"><button id="fundCopyAll" title="✔ のレースの配分額を、各レースの個別ページの推奨買い目の「手入力」に入れる(そのレースだけの金額。✔ の無いレースと、対象から外した場のレースは、前に送った金額を消す)">→ ✔ のレースの配分額を全部、各レースの手入力に送る</button>` +
    (P.ok.some(x => raceBudgetOf(x.rid)) ? `<button id="fundCopyClear" title="この日の各レースの「このレースだけの手入力」を消して、共通の手入力に戻す">送った手入力を消す</button>` : "") + `</div>`;
  // 一覧: 「場別に表示」なら場のタブで切り替える(上のサマリと配分はその日の全部の場のまま)
  const jyos = [...new Set(P.ok.map(x => x.rid.slice(8, 10)))];
  const cur = jyos.includes(f.jyo) ? f.jyo : jyos[0];
  const shown = f.byJyo ? P.ok.filter(x => x.rid.slice(8, 10) === cur) : P.ok;
  h += `<div class="fund-view"><label title="一覧を競馬場ごとのタブで見る(配分はその日の全部の場で計算したまま)"><input type="checkbox" id="fundByJyo" ${f.byJyo ? "checked" : ""}> 場別に表示</label>` +
    (f.byJyo ? `<div class="tabs fundJyo">` + jyos.map(j => {
      const xs = P.ok.filter(x => x.rid.slice(8, 10) === j), amt = xs.reduce((a, x) => a + (x.spent || 0), 0);
      return `<button data-j="${j}" class="${j === cur ? "on" : ""}" title="${esc(JYO[j] || j)}: ✔ ${xs.filter(x => x.pick).length} / ${xs.length}レース・配分 ${amt.toLocaleString()}円">` +
        `${esc(JYO[j] || j)} <span class="muted">✔${xs.filter(x => x.pick).length}/${xs.length}${P.budget ? `・${amt.toLocaleString()}円` : ""}</span></button>`;
    }).join("") + `</div>` : "") + `</div>`;
  h += `<div class="scroll"><table class="fund-table"><tr class="f-head"><th title="買う(✔)/見送り">✔</th><th>レース</th><th>発走</th><th class="n" title="自信・混戦とも100段階(レース一覧・個別レースと同じ。上にのせると10段階)">自信<small>/100</small></th><th class="n" title="100段階。推奨表の組分けは10段階(上にのせると出る)">混戦<small>/100</small></th>` +
    `<th>自動の判定</th><th class="n" title="購入推奨・見送り推奨の判定に使った値(予算 ÷ 対象のレース数 の額が入る区分のおすすめの確かめの回収率)。配分額の区分の値が違えば下に小さく出す">見込みの回収率</th><th class="n">期待値</th><th class="n">配分額</th><th class="n" title="結果(払戻の CSV)が出たレースの、配分案の買い目の払戻(当たった買い目の 100円あたりの払戻 × 金額 ÷ 100)">払戻</th><th>${fundMode() === "roi" ? "おすすめの買い目" : modeName(fundMode()) + "の買い目"}</th></tr>`;
  for (const x of shown) {
    const r0 = state.races.get(x.rid)[0], c = confLevel(state.races.get(x.rid));
    const changed = x.pick !== x.autoBuy;
    // 見込みの回収率は判定に使った値(判定と同じ数字)。配分額で区分が変わって値が違えば、その値も小さく出す
    const est = x.est0 ?? (x.amount ? x.honestUsed : x.est);
    const after = x.amount && x.honestUsed != null && est != null && Math.abs(x.honestUsed - est) >= 0.05 ?
      `<div class="dim" title="配分額 ${x.amount.toLocaleString()}円 の区分(${esc(x.opt?.name || "")})のおすすめの確かめの回収率。判定には使わない">配分後 ${fix(x.honestUsed)}%</div>` : "";
    const tk = x.tickets?.filter(y => y.amount) || [];
    const sep = y => y.kind === "馬単" || y.kind === "3連単" ? "→" : "-";
    const list = tk.length ? `<div><b>${esc(x.opt.how)}</b> <span class="muted">(${esc(rankBasis(x.rid, x.opt.name))}で・${esc(x.opt.name)}・${fundMode() !== "roi" ? `${esc(fundLabel(x.opt))}・的中 ${x.opt.hit != null ? fix(x.opt.hit) + "%" : "-"}・` : ""}${tk.length}点)</span></div>` +
      `<div class="fund-tickets">${tk.map(y => `${esc(y.kind)} <b>${esc(y.t.join(sep(y)))}</b> ${y.amount.toLocaleString()}円`).join("<br>")}</div>` +
      (x.oddsNote || /枠順/.test(x.stage) ? `<div class="fund-odds">${x.oddsNote ? `<span class="chip gray" title="期待値に使ったオッズの発表・取得の日時">オッズ: ${esc(x.oddsNote)}</span>` : ""}` +
        (/枠順/.test(x.stage) ? ` <span class="chip warn" title="馬体重が出る前(枠順確定の版)の予想で作った推奨買い目。馬体重が入ると作り直す">${esc(x.stage)}</span>` : "") + `</div>` : "") :
      x.pending && x.amount ? `<div class="muted">${x.opt ? `<b>${esc(x.opt.how)}</b>(${esc(x.opt.name)})の予定。` : ""}推奨買い目は発走55分前ごろに出る</div>` :
      x.u98Out ? `<div class="muted" title="${esc(U98_WHY)}">配分額 ${x.amount.toLocaleString()}円 の区分は、予想1位の予想の確度が低いレースでは見送り。買い目なし(下の区分では買わない。予算を使い切るなら ✔ を外す)</div>` : "";
    h += `<tr class="${x.pick ? "" : "dim"}"><td class="f-ck"><input type="checkbox" class="fundPick" data-rid="${x.rid}" ${x.pick ? "checked" : ""}></td>` +
      `<td class="f-race">${raceLink(x.rid)}</td><td class="f-i" data-l="発走">${hhmm(r0.hasso_time)}</td><td class="n f-i" data-l="自信" title="10段階で ${c?.lv ?? "-"}">${c?.score ?? "-"}</td>${mixCell(r0, "n f-i")}` +
      `<td class="f-auto"><span class="chip ${x.wait ? "warn" : x.autoBuy ? "up" : "gray"}" title="${esc(x.autoWhy)}">${x.wait ? "判定待ち" : x.autoBuy ? "購入推奨" : "見送り推奨"}</span>${x.pending && !x.wait ? ` <span class="chip gray" title="${esc(x.autoWhy)}">仮</span>` : ""}${changed ? ` <span class="chip warn">手で${x.pick ? "✔" : "外した"}</span>` : ""}</td>` +
      `<td class="n f-i" data-l="見込み"><span class="${est >= 100 ? "hi" : est < FUND_RULE.skip ? "down" : ""}" title="${esc(x.tier0 ? `判定に使った値(${x.tier0}のおすすめ)` : "")}">${est != null ? fix(est) + "%" : x.autoWhy === U98_WHY ? `<span class="dim" title="${esc(U98_WHY)}">1位の確度が低い</span>` : "-"}</span>${after}</td>` +
      `<td class="n f-i" data-l="期待値">${x.ev != null ? `<span class="${x.ev >= 100 ? "hi" : ""}">${fix(x.ev)}%</span>${x.evPart ? `<span class="dim" title="オッズのある買い目だけ">*</span>` : ""}` : `<span class="dim">-</span>`}</td>` +
      `<td class="n f-amt">${x.amount ? `<b>${x.spent.toLocaleString()}円</b>${x.pending ? `<div class="dim">取っておく</div>` : ""}${x.spent < x.amount ? `<div class="dim" title="${x.u98Out ? "配分額の区分が見送り(予想1位の予想の確度が低い)なので使わない" : "100円単位・点数に合わせた余り"}">配分 ${x.amount.toLocaleString()}円</div>` : ""}` : x.pick && P.budget ? `<span class="dim">0円</span>` : `<span class="dim">-</span>`}` +
        fundCopyCell(x) + `</td>` +
      `<td class="n f-i" data-l="払戻">${fundPayCell(x, tk)}</td>` +
      `<td class="f-tk">${list}</td></tr>`;
  }
  h += `</table></div>`;
  h += blockedNote(P.blocked, raceLink, "資金配分");
  if (P.budget && P.spent) h += `<div class="calc" style="margin-top:8px"><button id="fundSend" title="配分案の買い目を、下の「購入した馬券」に送る(実際の購入とはつながっていない)">↓ 配分案の買い目を購入した馬券に送る</button></div>`;
  h += `<div class="note"><b>決め方(暫定)</b>: 対象は発走前のレース(発走時刻を過ぎた・結果の出たレースは除く。発走時刻はこのパソコン・スマホの時計で見る)。` +
    `①予算 ÷ レース数 の額が入る予算の区分の推奨買い目「おすすめ」の、4年で選んで残りの1年で確かめた回収率(確かめの回収率)を<b>見込みの回収率</b>とする` +
    `(自信の段階・混戦の段階の組ごとに検証期間 2019〜2023年で出したもの。自信・混戦はこの値を通して効く)。` +
    `表の「見込みの回収率」はこの判定に使った値。見送りを除いて配り直すと1レースの額が上がって区分が変わることがあり、そのときは配分額の区分の値を「配分後」として小さく出す(判定には使わない)。` +
    `②見込みの回収率が ${FUND_RULE.skip}% 未満なら見送り推奨(✔ なし)、それ以外は購入推奨(✔)。予想 CSV に「見送り」の列があればそれを使う。` +
    `①の額の区分が見送り(予想1位の予想の確度が低いレースの 600円以上)なら、そのレースは見送り推奨。` +
    `推奨買い目は各レースの発走55分前ごろに出るので、まだのレースは同じ日・同じ自信と混戦の組の別のレースの値で仮に判定し(「仮」)、それも無ければ「判定待ち」で ✔ を付けて配分額を取っておく(推奨買い目が出たら判定し直す)。` +
    (FUND_RULE.power ? `③ ✔ のレースに、重み(見込みの回収率 − ${FUND_RULE.base * 100}%)${FUND_RULE.power === 1 ? "" : `の${FUND_RULE.power}乗`}に比例して100円単位で配る${FUND_RULE.cap ? `(1レースの上限は予算の ${FUND_RULE.cap * 100}%)` : ""}。` :
      `③ ✔ のレースに均等に100円単位で配る(割り切れない分は発走の早いレースから100円ずつ。予算がレース数 × 100円 に足りなければ、発走の早いレースから100円ずつ)。` +
      `検証期間では、見込みの回収率(自信・混戦の組ごとの値)で重みを付けても均等より良くならなかった(見込みの回収率の高いレースが、別の年で実際に良いとは限らなかった)ので均等にしている。`) +
    `④レースごとに、配分額が入る区分のおすすめを買う(点数 × 100円 が配分額より多ければ、収まる下の区分)。` +
    `配分額の区分が見送りなら、そのレースは買い目なし(下の区分では代えない。予算を使い切るなら ✔ を外す)。` +
    `<b>的中重視(ワイド抜き)</b>にすると、①④で使う買い方を、その区分の券種別のうち 馬連・馬単・3連複・枠連 で点数が収まり過去の的中率が一番高いものにする(無ければおすすめ)。` +
    `<b>ワイド</b>にすると、その区分の券種別のワイドにする(無ければおすすめ)。` +
    `<b>超的中重視</b>にすると、その区分の候補(おすすめ・組み合わせ・券種別)のうち点数が収まり過去の的中率が一番高いものにする(複勝・ワイドが多くなる。見込みの回収率もその買い方の確かめの回収率。検証期間での1日ごとの確かめはまだ)。` +
    `1点の金額は均等で、余りは確率の高い買い目から100円ずつ。` +
    `✔ は手で付け外しでき、そのときは ✔ のレースだけで配り直す(✔ と予算はこのブラウザに日付ごとに覚えておく)。` +
    `<b>期待値</b>は、オッズのある買い目の 確率 × オッズ の配分額での平均(参考。配分には使わない)。オッズは変わるので、使ったオッズの日時を買い目の下に出す(「オッズ: … 時点・… 取得」)。` +
    `検証期間での確かめ(1日ずつ配ったときの回収率・最大の連敗など)は docs/fund-plan.md。過去の回収率は100%を下回るものが多く、儲かることを約束するものではない。</div></div>`;
  return h;
}
function fundSettlement(rid, items) {
  const tickets = items.filter(t => t.amount > 0).map(t => ({ ...t, ...ticketSettlement(rid, t.kind, t.t, t.amount) }));
  const settled = tickets.length > 0 && tickets.every(t => t.back != null);
  return { tickets, settled, hit: tickets.some(t => t.status === "的中"), cost: tickets.reduce((s, t) => s + t.amount, 0),
    back: tickets.reduce((s, t) => s + (t.back || 0), 0) };
}
// 配分のとおりに買ったときの回収金額と回収率(配分の合計の右に出す。12/27 ユーザーの指示)。
// 数えるのは、買い目のある ✔ のレースのうち結果(払戻の CSV)が出て精算できたものだけ。下の表の「払戻」の列の合計と同じ
function fundResult(P) {
  const res = { n: 0, wait: 0, cost: 0, back: 0 };
  for (const x of P.ok) {
    const tk = x.tickets?.filter(y => y.amount) || [];
    if (!tk.length) { if (x.pending && x.spent) res.wait++; continue; }
    const r = state.pays.has(x.rid) ? fundSettlement(x.rid, tk) : null;
    if (!r?.settled) { res.wait++; continue; }
    res.n++; res.cost += r.cost; res.back += r.back;
  }
  return res;
}
function fundResultKpis(P) {
  const { n, wait, cost, back } = fundResult(P);
  if (!cost) return kpi("-", `回収金額(結果が出たら出す${P.f.past ? "" : "。発走済みのレースは「発走済み・結果の出たレースも入れる」に ✔ で入る"})`) + kpi("-", "回収率(結果が出たら出す)");
  const cls = back >= cost ? "hi" : "", diff = Math.round(back - cost);
  return kpi(`<span class="${cls}">${Math.round(back).toLocaleString()}円</span>`,
      `回収金額(結果の出た ${n}レース。収支 ${diff >= 0 ? "+" : "−"}${Math.abs(diff).toLocaleString()}円${wait ? `・結果待ち ${wait}レースは入れない` : ""})`) +
    kpi(`<span class="${cls}">${fix(back / cost * 100)}%</span>`, `回収率(${cost.toLocaleString()}円 → ${Math.round(back).toLocaleString()}円)`);
}
function fundPayCell(x, tk) {
  // 払戻の列(2026-11-22 ユーザーの指示)。結果(払戻の CSV)が出たレースだけ
  if (!state.pays.has(x.rid)) return `<span class="dim">${tk.length ? "結果待ち" : "-"}</span>`;
  if (!tk.length) return `<span class="dim">-</span>`;
  const cost = tk.reduce((a, y) => a + y.amount, 0);
  const { back, settled } = fundSettlement(x.rid, tk);
  if (!settled) return '<span class="dim">精算待ち</span>';
  return back ? `<b class="${back >= cost ? "hi" : ""}">${Math.round(back).toLocaleString()}円</b><div class="dim">収支 ${back - cost >= 0 ? "+" : "−"}${Math.abs(Math.round(back - cost)).toLocaleString()}円</div>` :
    `<span class="dim">はずれ</span>`;
}
function fundCopyCell(x) {
  // 個別レースページの推奨買い目の「手入力」へ送るボタンと、送ってある金額
  const sent = raceBudgetOf(x.rid);
  const chip = sent ? `<div><span class="chip ${sent === x.amount ? "up" : "warn"}" title="個別レースページの推奨買い目の「手入力」に入っている、このレースだけの金額${sent === x.amount ? "" : "(今の配分額と違う)"}">手入力 ${sent.toLocaleString()}円</span></div>` : "";
  const btn = x.amount && sent !== x.amount ? `<div><button class="fundCopy" data-rid="${x.rid}" data-a="${x.amount}" title="この配分額を、個別レースページの推奨買い目の「手入力」に入れる(このレースだけ)">→ 手入力へ</button></div>` : "";
  return chip + btn;
}
function fundHelpHTML() {
  return `<h3>使い方</h3><ol>` +
    `<li>日別ページの「この日の予算」に、その日に使う金額を入れる(Enter か欄の外を押すと計算する)。</li>` +
    `<li>その時点で発走前のレースだけを対象に、購入推奨のレースに ✔ が付き、✔ のレースに予算が配られる。見送り推奨のレースは ✔ なし。</li>` +
    `<li>「買うレース」の上位ボタンは、購入推奨を見込みの回収率と期待値の平均順に選ぶ。期待値がない場合は見込みの回収率のみ。判定待ちは除く。予算は選んだレースに均等に配る。</li>` +
    `<li>✔ を手で付け外しすると、✔ のレースだけで配り直す(選ぶのは手で、配分額の計算は自動)。「✔ を自動の選定に戻す」で最初の状態に戻る。</li>` +
    `<li>レースが発走したり結果が出たりすると、そのレースは外れ、残りのレースで配り直す(予算はそのまま。使った分を引きたいときは予算を入れ直す)。</li>` +
    `<li>推奨買い目は各レースの発走55分前ごろに出る。まだのレースは、同じ日の同じ自信・混戦の組の別のレースの値で仮に判定し(「仮」)、` +
    `それも無ければ「判定待ち」で ✔ を付けて配分額だけ取っておく。推奨買い目が出ると判定し直すので、✔ と配分額が変わることがある。</li>` +
    `<li>各レースの「おすすめの買い目」は、配分額が入る予算の区分の推奨買い目「おすすめ」を、1点の金額をそろえて配ったもの。レース名を押すと個別レースページへ。</li>` +
    `<li>「対象の場」で ✔ を外した場は、資金配分の対象から外す(その場のレースには配らず、残りの場で予算を配り直す)。「全場選択」で全部の場に戻る。</li>` +
    `<li>「場別に表示」に ✔ を入れると、一覧を競馬場ごとのタブで見られる(タブに場ごとの ✔ の数と配分額)。上のサマリと配分はその日の全部の場のまま。</li>` +
    `<li>「→ 手入力へ」(レースごと)か「→ ✔ のレースの配分額を全部、各レースの手入力に送る」で、配分額を個別レースページの推奨買い目の「手入力」に入れられる。` +
    `そのレースだけの金額で、共通の手入力より先に使い、配分(均等・確率に比例 など)は個別レースページの選び方で計算する。個別レースページの「共通に戻す」か、ここの「送った手入力を消す」で消せる。</li>` +
    `<li>「↓ 配分案の買い目を購入した馬券に送る」で、配分案の買い目を下の「購入した馬券」に入れられる(実際の購入とはつながっていない)。</li></ol>` +
    `<p>✔ と予算はこのブラウザに日付ごとに覚えておく。前の日付を振り返るときは「発走済み・結果の出たレースも入れる」に ✔。</p>` +
    `<h3>決め方と、検証期間での確かめ</h3>` +
    `<p>見込みの回収率は、推奨買い目の「確かめの回収率」(自信の段階・混戦の段階の組ごとに、4年で選んで残りの1年で確かめた回収率)。` +
    `これが ${FUND_RULE.skip}% 未満のレースを見送り推奨にし、✔ のレースには均等に配る。` +
    `600円以上の区分は、予想1位の予想の確度が低いレースなら見送り(12/22〜)。配分額がその区分に入るレースは買い目なしで、下の区分では代えない。</p>` +
    `<p>検証期間(2019〜2023年の540日)で、1日ずつ朝に配ったとして確かめた(配分の決め方そのものも、その年を抜いた4年だけで作った表で)。` +
    `1日の予算 1万円で、均等に配る 86.1%・今の見送り推奨+均等 86.4%・見込みの回収率で重みを付ける 86.7%。3千円では 84.7%・87.3%・85.0%、3万円では 88.3%・86.2%・85.3%。` +
    `差は年ごとのぶれ(±4ポイントほど)より小さく、重みを強くしたり見送りの基準を 85%・90% に上げたりすると悪くなった。` +
    `見込みの回収率の高いレースが別の年で実際に良いとは限らなかったので、重みは付けず均等にしている。</p>` +
    `<p><b>どの決め方でも回収率は100%を下回る</b>(今の決め方で1万円/日なら、5年で約74万円の負け・最大の連敗は15日で約6.3万円)。` +
    `儲かることを約束するものではなく、使う金額を決めて広く薄く買うための目安。くわしくは docs/fund-plan.md。</p>` +
    `<p class="muted">期待値の列は、オッズのある買い目の 確率 × オッズ の平均(参考。配分には使わない。検証期間の当時のオッズでは確かめていない)。</p>`;
}
function bindFund(date) {
  const f = fundOf(date), y = () => window.scrollY;
  const again = () => { const s = y(); renderDayPage(date); window.scrollTo(0, s); };
  const inp = document.getElementById("fundBudget");
  if (inp) inp.onchange = () => { const v = roundYen(inp.value); f.budget = v || null; saveFund(date); again(); };
  const past = document.getElementById("fundPast");
  if (past) past.onchange = () => { f.past = past.checked; saveFund(date); again(); };
  document.querySelectorAll("input.fundJyoOn").forEach(c => c.onchange = () => {
    const j = c.dataset.j;
    f.offJyo = c.checked ? f.offJyo.filter(x => x !== j) : [...new Set([...f.offJyo, j])];
    saveFund(date); again();
  });
  const jyoAll = document.getElementById("fundJyoAll");
  if (jyoAll) jyoAll.onclick = () => { f.offJyo = []; saveFund(date); again(); };
  const byJyo = document.getElementById("fundByJyo");
  if (byJyo) byJyo.onchange = () => { f.byJyo = byJyo.checked; saveFund(date); again(); };
  document.querySelectorAll(".fundMode button").forEach(b => b.onclick = () => { setFundMode(b.dataset.m); again(); });
  document.querySelectorAll(".fundDiff button").forEach(b => b.onclick = () => { setDiff("diffFund", b.dataset.v === "1"); again(); });
  document.querySelectorAll(".fundJyo button").forEach(b => b.onclick = () => { f.jyo = b.dataset.j; saveFund(date); again(); });
  const help = document.getElementById("fundHelp");
  if (help) help.onclick = e => { e.stopPropagation(); openHelp("keiba-viewer-fund", "資金配分案の説明", "資金配分案（仮）の使い方と決め方", fundHelpHTML()); };
  const auto = document.getElementById("fundAuto");
  if (auto) auto.onclick = () => { f.prio = null; f.picks = {}; saveFund(date); again(); };
  document.querySelectorAll(".fundPrio button").forEach(b => b.onclick = () => {
    f.prio = b.dataset.v === "auto" ? null : b.dataset.v; f.picks = {}; saveFund(date); again();
  });
  document.querySelectorAll("input.fundPick").forEach(c => c.onchange = () => { f.picks[c.dataset.rid] = c.checked; saveFund(date); again(); });
  document.querySelectorAll("button.fundCopy").forEach(b => b.onclick = () => { saveRaceBudget(b.dataset.rid, +b.dataset.a); again(); });
  const copyAll = document.getElementById("fundCopyAll");
  if (copyAll) copyAll.onclick = () => {
    const P = fundPlan(date);
    let n = 0;
    for (const x of P.ok) {
      if (x.pick && x.amount) { saveRaceBudget(x.rid, x.amount); n++; }
      else if (raceBudgetOf(x.rid)) saveRaceBudget(x.rid, null);
    }
    // 対象から外した場のレースに前に送った金額も消す(発走前のものだけ)
    P.rids.filter(r => P.f.offJyo.includes(r.slice(8, 10)) && (P.f.past || !raceStarted(r)) && raceBudgetOf(r)).forEach(r => saveRaceBudget(r, null));
    alert(`${n}レースの配分額を、各レースの手入力に送りました。`);
    again();
  };
  const copyClear = document.getElementById("fundCopyClear");
  if (copyClear) copyClear.onclick = () => {
    if (!confirm("この日の各レースの「このレースだけの手入力」を消します。よろしいですか?")) return;
    sortedRaces().filter(r => r.slice(0, 8) === date).forEach(r => saveRaceBudget(r, null));
    again();
  };
  const send = document.getElementById("fundSend");
  if (send) send.onclick = () => {
    const P = fundPlan(date);
    let n = 0;
    for (const x of P.ok) if (x.tickets?.length) {
      const valid = x.tickets.filter(t => t.amount > 0 && ticketEligible(state.races.get(x.rid), t));
      sendToBought(x.rid, valid); n += valid.length;
    }
    alert(`${n}点を「購入した馬券」に送りました。`);
    again();
  };
}

function render(toTop = true, refreshing = false) {
  const y = window.scrollY;
  renderNav();
  document.body.classList.toggle("day-page-active", !!state.dayPage);
  if (state.dayPage) renderDayPage(state.dayPage);
  else if (state.races.has(state.current)) renderRace(state.current, refreshing);
  renderResult(state.dayPage ? null : state.current);
  updateRaceStatus();
  window.scrollTo(0, toTop ? 0 : y);
  try {
    sessionStorage.setItem("keiba-viewer:current", state.current ?? "");
    sessionStorage.setItem("keiba-viewer:dayPage", state.dayPage ?? "");
    localStorage.setItem("keiba-viewer:current", state.current ?? "");   // 携帯で開き直したとき用の控え(savedView)
    localStorage.setItem("keiba-viewer:dayPage", state.dayPage ?? "");
  } catch (e) {}
}

// ---------- フォルダを見張る(File System Access API。Chrome・Edge) ----------
async function readDir(dir, path = "", depth = 0) {
  const out = [];
  for await (const [name, h] of dir.entries()) {
    if (h.kind === "file" && name.toLowerCase().endsWith(".csv")) out.push([await h.getFile(), path + name]);
    else if (h.kind === "directory" && depth < 2 && wantDir(name)) out.push(...await readDir(h, path + name + "/", depth + 1));
  }
  return out;
}
function startWatch(dir) {
  state.dir = dir;
  const tick = async () => {
    try {
      await loadFiles(await readDir(dir, dir.name + "/"), true);
      document.getElementById("status").textContent += `・${new Date().toTimeString().slice(0, 5)} に読み直し`;
    } catch (e) { document.getElementById("status").textContent = "フォルダを読めませんでした: " + e.message; }
  };
  clearInterval(state.watchTimer);
  state.watchTimer = setInterval(tick, 60000);
  document.getElementById("watch").textContent = "見張り中(1分ごと)";
  return tick();
}
async function watchDir() {
  let dir;
  try { dir = await window.showDirectoryPicker(); } catch (e) { return; }   // 選ぶのをやめた
  state.dir = dir; save();
  await startWatch(dir);
}

// ---------- 読み込んだファイル・フォルダを覚えておき、再読み込みのあとに読み直す(IndexedDB) ----------
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const o = indexedDB.open("keiba-viewer", 1);
    o.onupgradeneeded = () => o.result.createObjectStore("kv");
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction("kv", mode), r = fn(tx.objectStore("kv"));
      tx.oncomplete = () => { o.result.close(); res(r.result); };
      tx.onerror = () => rej(tx.error);
    };
  });
}
// 落とした・選んだものは今までの分に足す(読み込みが足していくのに合わせる)。見張るフォルダ(state.dir)は別に覚える
function save() {
  idb("readwrite", st => st.put({ list: state.sources || [], watch: state.dir || null }, "sources")).catch(() => {});
}
function remember(handles) { state.sources = [...(state.sources || []), ...handles]; save(); }
function forget() {
  state.sources = []; state.dir = null; clearInterval(state.watchTimer);
  if (window.showDirectoryPicker) document.getElementById("watch").textContent = "フォルダを見張る";
  idb("readwrite", st => st.delete("sources")).catch(() => {});
}
async function readHandles(list) {
  const out = [];
  for (const h of list) {
    if (h.kind === "file") out.push([await h.getFile(), h.name]);
    else out.push(...await readDir(h, h.name + "/"));
  }
  return out;
}
async function reopen() {
  if (state.sources.length) await loadFiles(await readHandles(state.sources));
  if (state.dir) await startWatch(state.dir);
}
async function restore() {
  if (!window.showDirectoryPicker || !window.indexedDB) return;
  let saved = null;
  try { saved = await idb("readonly", st => st.get("sources")); } catch (e) { return; }
  if (!saved || (!saved.list?.length && !saved.watch)) return;
  state.sources = saved.list || []; state.dir = saved.watch || null;
  const all = [...state.sources, ...(state.dir ? [state.dir] : [])];
  const perm = await Promise.all(all.map(h => h.queryPermission({ mode: "read" }).catch(() => "denied")));
  if (perm.every(x => x === "granted")) {
    try { await reopen(); return; } catch (e) {}
  }
  // 許可がいる(ブラウザはボタンを押したときにしか聞けない)
  const names = all.map(h => h.name).join("・");
  const box = document.getElementById("restore");
  box.hidden = false;
  box.querySelector("button").textContent = `前回の CSV を読み直す(${names}${state.dir ? "、見張りも続ける" : ""})`;
  box.querySelector("button").onclick = async () => {
    for (const h of all) {
      if (await h.requestPermission({ mode: "read" }).catch(() => "denied") !== "granted") {
        document.getElementById("status").textContent = "読む許可がもらえませんでした。もう一度 CSV を選んでください";
        return;
      }
    }
    box.hidden = true;
    try { await reopen(); } catch (e) { document.getElementById("status").textContent = "前回の CSV を読めませんでした: " + e.message; }
  };
}

// ---------- 指標の説明(分類ごとの項目は explain.CATEGORY と同じ。tests/test_ml_explain.py で確かめる) ----------
const CAT_ABOUT = {
  "能力": "その馬の地力。タイム指数・近走の着順やタイム差・相手のレベル・賞金など、これまでの走りの強さ",
  "適性": "今回の条件(距離・芝ダ・競馬場・コース・馬場状態・天候)に合うか。過去の同じ条件の成績と血統から見る。馬場適性(道悪・洋芝・クッション値など)もここ",
  "調子": "今の状態。休み明けの日数・叩き2戦目・調教の内容・馬体重とその増減・斤量の変化",
  "人": "騎手・調教師・馬主や生産者の成績と、その組み合わせ(騎手×調教師、騎手×その馬)、乗り替わり・見習騎手の減量",
  "展開": "レースの流れと位置取り。脚質・テンの速さ・今回の展開予想・枠と馬番、当日や開催中の馬場の傾向(内外・前後の有利不利)",
};
const CONF_ABOUT = {
  "能力": "通算の出走数: 6走以上で高、2〜5走で中、それ未満は低",
  "適性": "今回と同じ距離帯・同じ芝ダの出走数の少ない方: 4走以上で高、1〜3走で中",
  "調子": "前走から120日以内か・近2週の調教があるか: 両方で高、片方で中",
  "人": "騎手の近1年の騎乗数: 100以上で高、20以上で中",
  "展開": "通算3走以上で脚質が分かれば高、1走以上で中",
  "総合": "能力・適性・調子の確度のうち一番低いもの",
};
function guideHTML() {
  const defs = JSON.parse(document.getElementById("catDefs").textContent);
  const rows = Object.entries(defs).map(([c, items]) =>
    `<tr><th>${esc(c)}</th><td><p>${esc(CAT_ABOUT[c] || "")}</p><div class="items">${items.map(i => `<span>${esc(i)}</span>`).join("")}</div>` +
    `<p class="muted">確度: ${esc(CONF_ABOUT[c] || "")}</p></td></tr>`).join("");
  return `
    <h3>何を数えているか</h3>
    <p>説明用の LightGBM が、各項目で「その馬の勝つ見込みをどれだけ上げ下げしたか」を出し、それを下の5つの分類ごとに足したもの。
    <b>総合</b>は5つ全部(と、どこにも入らない少しの項目)の合計。予想の勝率そのものは予想に使うモデル(深層学習5本と LightGBM 1本。2026/11/17 から2023年末までのデータで学習した版。LightGBM は 2026/11/21 から、2〜4着にも点を付けて学び、過去5走を1走ずつ並べた項目も使う版)の平均で、点はその理由の目安。</p>
    <table><tr><th>総合</th><td><p>下の5つを全部足したもの</p><p class="muted">確度: ${esc(CONF_ABOUT["総合"])}</p></td></tr>${rows}</table>
    <h3>相対値と絶対値</h3>
    <table>
      <tr><th>相対値</th><td>このレースの中での比べ。点はレースの1位が100・最下位が0。星はレース内の順位で5段階(上位から5〜1)。</td></tr>
      <tr><th>絶対値</th><td>検証期間(2019〜2023年)の出走馬(3万頭の抜き出し)の中での位置。点は0〜100(80なら上位20%)。星は20点ごとに1〜5。
        弱いメンバーのレースで1位でも、絶対値は低いことがある。</td></tr>
      <tr><th>確度</th><td>その評価の元になったデータの量(高・中・低)。低いものは薄く表示する。分類ごとの決め方は上の表。</td></tr>
    </table>`;
}
// 別ウインドウで開く(ポップアップを止められたときは、このページの上に出す)
const GUIDE_CSS = `
:root { --bg: #f6f7f9; --panel: #fff; --text: #1d2330; --muted: #6b7385; --line: #e3e6ec; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #14171d; --panel: #1c2028; --text: #e4e7ee; --muted: #9098a9; --line: #2c323d; } }
:root[data-theme="dark"] { --bg: #14171d; --panel: #1c2028; --text: #e4e7ee; --muted: #9098a9; --line: #2c323d; }
body { margin: 0; padding: 8px 16px 24px; background: var(--panel); color: var(--text); font: 13px/1.6 system-ui, sans-serif; }
h2 { font-size: 16px; margin: 8px 0; } h3 { font-size: 14px; margin: 16px 0 4px; } p { margin: 4px 0; } .muted { color: var(--muted); }
table { border-collapse: collapse; width: 100%; margin: 4px 0; }
td, th { border-top: 1px solid var(--line); padding: 4px 6px; text-align: left; vertical-align: top; }
th { color: var(--muted); font-weight: normal; white-space: nowrap; }
.items { display: flex; flex-wrap: wrap; gap: 4px; } .items span { background: var(--bg); border-radius: 999px; padding: 0 8px; font-size: 12px; }`;
function openHelp(name, title, heading, body) {
  // SPでは同じ画面内のモーダル、PCでは従来どおり別ウインドウで表示する。
  if (window.matchMedia("(max-width: 760px)").matches) {
    document.getElementById("guideTitle").textContent = heading;
    document.getElementById("guideBody").innerHTML = body;
    const dialog = document.getElementById("guide");
    if (!dialog.open) dialog.showModal();
    return;
  }
  const w = window.open("", name, "width=900,height=820,resizable=yes,scrollbars=yes");
  if (!w) {
    document.getElementById("guideTitle").textContent = heading;
    document.getElementById("guideBody").innerHTML = body;
    document.getElementById("guide").showModal();
    return;
  }
  const theme = document.documentElement.dataset.theme;
  w.document.open();
  w.document.write(`<!doctype html><html lang="ja"${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${GUIDE_CSS}</style></head>` +
    `<body><h2>${heading}</h2>${body}</body></html>`);
  w.document.close();
  w.focus();
}
document.getElementById("guideBtn").onclick = () =>
  openHelp("keiba-viewer-guide", "指標の説明", "指標の説明(総合・能力・適性・調子・人・展開)", guideHTML());

// 馬場の欄の各項目の説明(馬場の欄の右上の ? で開く)
const BABA_HELP = [
  ["開催の並び", [
    ["仮柵", "芝のコース区分(A〜E)。内ラチ沿いに仮柵を立てて、走る場所を外へずらしている位置。A がいちばん内で、B・C… と外へ。",
     "仮柵を外へ動かすと、それまで傷んでいた内側を使わなくなるので、内の馬場がきれいになって内が有利に戻りやすい。"],
    ["開催日目", "その回(第○回)の開催の何日目か(JRA の開催日目)。", "日目が進むほど芝が傷み、内が荒れて外・差しが有利になりやすい。"],
    ["連続開催の何日目・何週目", "同じ競馬場で間が10日以内の開催をひとつながりの「連続開催」とみなし、その何日目(開催日の数)・何週目(初日からの日数 ÷ 7 + 1)か。" +
      "東京の第4回と第5回のように、回が変わっても続けて開催していれば数え続ける。", "開催日目より、芝が休まず使われ続けた長さに近い。後半ほど内が荒れやすい。"],
    ["仮柵を替えて何日目", "芝の仮柵(コース区分)が今の位置になってから何日目の開催日か。芝のレースだけ。",
      "小さいほど、内側の傷んでいない部分を走れるので内・前が有利になりやすい。"],
  ]],
  ["馬場傾向(数字の見方)", [
    ["数字の作り方", "1〜3着の馬の位置の平均 − 出走した全馬の位置の平均。内外は「馬番 ÷ 頭数」(0 = いちばん内、1 = いちばん外)、" +
      "前後は「最初のコーナーの順位 ÷ 頭数」(0 = 先頭、1 = 最後方)。", "マイナスなら内・前の馬が上位に来ていた(内・前が有利)、プラスなら外・後ろが有利。"],
    ["「いつも」とは", "検証期間(2019〜2023年)の、同じ競馬場・同じ芝ダのレースの馬場傾向の値(東京の芝なら東京の芝の全レース)。" +
      "札のかっこ内の「東京芝のふだん −0.08」がその平均。基準のレースが200に満たない競馬場・芝ダでは、競馬場を問わない同じ芝ダの全レースにする。",
      "競馬場ごとに比べるので、もともと前が残りやすいコースでも、ふだん並みなら「いつも並み」になる。" +
      "2026-11-13 までに作った予想は、競馬場を問わない同じ芝ダの全レースと比べている(そのころの札は「芝のふだん」と出る)。"],
    ["目安(札)", "数字を「いつも」の値の中で並べた位置で5段階にしたもの。20・40・60・80% の点で区切る" +
      "(「いつもより内有利」「いつもよりやや内有利」「いつも並み」「いつもよりやや外有利」「いつもより外有利」。前後も同じ)。" +
      "かっこ内の「前有利の方から上位30%」は、いつもの値のうち、それより前有利だったレースの割合。",
      "「いつもより外有利」なら、そのコースのふだんより外の馬が来ている。"],
    ["確度", "その数字の元になったデータの量。高・中・低(上にのせると根拠)。", "低いものは、少ないレースから出した値なので当てにしすぎない。"],
  ]],
  ["馬場傾向の各項目", [
    ["この開催の内外・前後", "同じ連続開催・同じ芝ダの、前日までの開催日の馬場傾向の平均(連続開催の初日は無い)。",
      "今の開催で内・前が残っているか、外・差しが来ているか。確度は前日までの開催日の数(3日以上で高、1〜2日で中)。"],
    ["過去の同じ週の前後", "前日までの3年の、同じ競馬場・同じ芝ダ・連続開催の同じ週(何週目)の馬場傾向(前後)の平均。",
      "例年この時期はどうなりやすいか(開催が進むと差しが届きやすい、など)。確度は元にした開催日の数(6日以上で高、2日以上で中)。"],
    ["前の開催日の内外・前後", "同じ競馬場・同じ芝ダの、前の開催日(7日以内)の全レースの馬場傾向。",
      "直近の傾向。前日の傾向が翌日も続くことが多い(雨や仮柵の移動で変わることもある)。確度は前の開催日のレース数(5以上で高、3以上で中)。"],
  ]],
];
function babaHelpHTML() {
  return BABA_HELP.map(([group, items]) => `<h3>${esc(group)}</h3><table>` +
    items.map(([name, what, read]) => `<tr><th>${esc(name)}</th><td><p>${esc(what)}</p><p class="muted">読み方: ${esc(read)}</p></td></tr>`).join("") +
    `</table>`).join("") +
    `<p class="muted">どの数字も前日までの結果と出馬表から作っていて、そのレースの結果は使っていない。当日の馬場傾向(その日の前のレース)は、` +
    `予想の J2 に入っている(当日の予想で、レースのたびに計算し直す)。</p>`;
}
function openBabaHelp(e) {
  e.stopPropagation();   // 見出しを押したときのたたむ動きをさせない
  openHelp("keiba-viewer-baba", "馬場傾向予想の項目の説明", "馬場傾向予想の項目の説明", babaHelpHTML());
}
document.getElementById("guideClose").onclick = () => document.getElementById("guide").close();
document.getElementById("updateTimingOpen").onclick = () => document.getElementById("updateTimingDialog").showModal();
document.getElementById("updateTimingClose").onclick = () => document.getElementById("updateTimingDialog").close();
document.getElementById("updateTimingDialog").addEventListener("click", e => {
  if (e.target.id === "updateTimingDialog") e.target.close();
});
document.getElementById("guide").addEventListener("click", e => { if (e.target.id === "guide") e.target.close(); });

// ---------- 読み込みの操作 ----------
let dragDepth = 0;
addEventListener("dragenter", e => { e.preventDefault(); if (++dragDepth === 1) document.body.classList.add("dragging"); });
addEventListener("dragleave", e => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", async e => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  // 覚えておけるハンドル(Chrome・Edge)は、await の前にまとめて受け取る(あとでは取れない)
  const handles = [...(e.dataTransfer.items || [])].filter(i => i.kind === "file" && i.getAsFileSystemHandle).map(i => i.getAsFileSystemHandle());
  const items = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (handles.length) {
    const hs = (await Promise.all(handles.map(h => h.catch(() => null)))).filter(Boolean);
    if (hs.length) { remember(hs); await loadFiles(await readHandles(hs)); return; }
  }
  if (items.length) { const out = []; for (const en of items) await walk(en, out); await loadFiles(out); }
  else await loadFiles([...e.dataTransfer.files]);
});
// 共有向けビューアでは、ローカルのファイル・フォルダ選択機能を表示しない。
// 結果の欄の開閉(このブラウザに覚えておく)
try { if (localStorage.getItem("keiba-viewer:result-closed") === "1") document.body.classList.add("result-closed"); } catch (e) {}
// PC でも幅が 1,650px 未満なら、結果の欄は右から重ねる引き出し(CSS の同じ幅の @media)。開いているかは result-drawer で、このブラウザに覚える。
// 既定はたたむ(開くと本文の右側に重なるため)。1,650px 以上の列の開閉(result-closed)とは別に持つ(12/23)
function resDrawerMode() { return window.matchMedia("(min-width: 761px) and (max-width: 1649px)").matches; }
function setResDrawer(open) {
  document.body.classList.toggle("result-drawer", open);
  try { localStorage.setItem("keiba-viewer:result-drawer", open ? "1" : "0"); } catch (e) {}
}
try { if (localStorage.getItem("keiba-viewer:result-drawer") === "1") document.body.classList.add("result-drawer"); } catch (e) {}
// 引き出しはヘッダのすぐ下から(1,280px ではヘッダが2段になり 50px では重なるため)
try { (() => { const h = document.querySelector("header"); if (!h) return;
  const set = () => document.documentElement.style.setProperty("--resTop", h.offsetHeight + "px");
  set(); window.addEventListener("resize", set); try { new ResizeObserver(set).observe(h); } catch (e) {} })(); } catch (e) {}
document.getElementById("resOpen").onclick = () => {
  // PCではヘッダーの「結果」ボタンで表示・非表示を切り替える。SPでは従来どおり開く。
  if (window.matchMedia("(max-width: 760px)").matches) {
    document.body.classList.remove("result-closed");
  } else if (resDrawerMode()) {
    setResDrawer(!document.body.classList.contains("result-drawer"));
    return;
  } else {
    document.body.classList.toggle("result-closed");
  }
  try {
    localStorage.setItem("keiba-viewer:result-closed", document.body.classList.contains("result-closed") ? "1" : "0");
  } catch (e) {}
};
// 携帯の幅と PC の幅を行き来したら一覧を描き直す(携帯は競馬場がタブ、PC は見出し)
try { window.matchMedia("(max-width: 760px)").addEventListener("change", () => { if (state.races && state.races.size) renderNav(); }); } catch (e) {}
// レース一覧の開閉(このブラウザに覚えておく)
try { if (localStorage.getItem("keiba-viewer:nav-closed") === "1") document.body.classList.add("nav-closed"); } catch (e) {}
// 12/23 ユーザーの指示: 携帯のレース一覧の開閉も、リロードの前後で変えない(このブラウザに覚えておく。開閉は何か所かで変わるので、クラスの変化を見て書く)
try { if (localStorage.getItem("keiba-viewer:mobile-nav-collapsed") === "1") document.body.classList.add("mobile-nav-collapsed"); } catch (e) {}
new MutationObserver(() => {
  try { localStorage.setItem("keiba-viewer:mobile-nav-collapsed", document.body.classList.contains("mobile-nav-collapsed") ? "1" : "0"); } catch (e) {}
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });
// レース一覧の幅(右端をつかんで変える。このブラウザに覚えておく。ダブルクリックで元の 250px。2026-12-13 ユーザーの指示)
(() => {
  const KEY = "keiba-viewer:nav-w", MIN = 160, DEF = 250;
  const max = () => Math.max(MIN, Math.min(640, window.innerWidth - 480));
  const setW = w => { const v = Math.round(Math.max(MIN, Math.min(max(), w))); document.documentElement.style.setProperty("--nav-w", v + "px"); return v; };
  try { const w = +localStorage.getItem(KEY); if (w) setW(w); } catch (e) {}
  const h = document.getElementById("navResize");
  if (!h) return;
  h.addEventListener("pointerdown", e => {
    e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add("drag"); document.body.classList.add("nav-resizing");
    const move = ev => setW(ev.clientX);
    const up = ev => {
      h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
      h.classList.remove("drag"); document.body.classList.remove("nav-resizing");
      try { localStorage.setItem(KEY, String(setW(ev.clientX))); } catch (err) {}
    };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  });
  h.addEventListener("dblclick", () => { setW(DEF); try { localStorage.removeItem(KEY); } catch (e) {} });
})();
// 携帯: ヘッダの表示中のレース(青い欄)を押すと、レース一覧を開く・たたむ(2026-11-16 ユーザーの指示)
// 11/28 ユーザーの指示でやめた(レース一覧の横帯はいつもヘッダのすぐ下に出す)
document.getElementById("status").addEventListener("click", () => {
  return;
  document.getElementById("navToggle").click();
  if (!document.body.classList.contains("mobile-nav-collapsed")) document.getElementById("nav").scrollIntoView({ block: "start" });
});
document.getElementById("navToggle").onclick = () => {
  if (window.matchMedia("(max-width: 760px)").matches) {
    document.body.classList.toggle("mobile-nav-collapsed");
    renderNav();
    return;
  }
  const closed = document.body.classList.toggle("nav-closed");
  try { localStorage.setItem("keiba-viewer:nav-closed", closed ? "1" : "0"); } catch (e) {}
};
// 共有向けビューアでは、手動クリア機能を表示しない。
async function initializeStartup() {
  try {
    const loadedFromDrive = await consumeDriveTransfer();
    if (!loadedFromDrive) await restore();
  } catch (e) {
    document.getElementById("status").textContent = "Driveから受け取ったCSVを読み込めませんでした: " + e.message;
    await restore();
  }
}
const PERIOD_WORKER = new URLSearchParams(location.search).get("periodWorker") === "1" && window.parent !== window;
if (PERIOD_WORKER) initializePeriodWorker();
else initializeStartup().finally(checkDriveUpdate);
// 特定期間では既存の Drive キャッシュだけを読み、保留中の転送や他タブの表示は変更しない。
async function initializePeriodWorker() {
  try {
    const db = await openDriveTransferDb();
    const payload = await new Promise((resolve, reject) => {
      const tx = db.transaction("payload", "readonly"), req = tx.objectStore("payload").get("cache");
      req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error);
    });
    db.close();
    if (Array.isArray(payload?.bundles) && payload.bundles.length) await loadBundles(payload.bundles, false, () => {});
    else if (payload?.files?.length) {
      clearData();
      const files = payload.files.map(item => [new File([item.blob], item.name, {type:"text/csv"}), item.path, item.modifiedTime]);
      await loadFiles(files, false);
    }
    const days = [...new Set(sortedRaces().map(rid => rid.slice(0, 8)))].sort();
    window.parent.postMessage({type:"keiba-viewer:period-ready",days}, location.origin);
  } catch (e) {
    window.parent.postMessage({type:"keiba-viewer:period-error",message:"保存済みのデータを読み込めませんでした。"}, location.origin);
  }
}
window.addEventListener("message", e => {
  if (!PERIOD_WORKER || e.origin !== location.origin || e.source !== window.parent || e.data?.type !== "keiba-viewer:period-calc") return;
  const day = String(e.data.day || "");
  if (!/^\d{8}$/.test(day)) return;
  try { window.parent.postMessage({type:"keiba-viewer:period-result",requestId:e.data.requestId,result:periodFundDay(day,e.data.config||{})},location.origin); }
  catch (error) { window.parent.postMessage({type:"keiba-viewer:period-error",requestId:e.data.requestId,message:"集計に失敗しました。"},location.origin); }
});
const driveUpdateDialog = document.getElementById("driveUpdateDialog");
const driveUpdateFrame = document.getElementById("driveUpdateFrame");
const driveAskDialog = document.getElementById("driveAskDialog");
const driveDoneDialog = document.getElementById("driveDoneDialog");
const driveToastEl = document.getElementById("driveToast");
let driveBgFrame = null;     // 画面に出さない確認・取得用のフレーム
let driveAskMode = false;    // ポップアップの「はい」から取得している
let driveAsked = null;       // ポップアップで聞いている更新
let driveToastTimer = null;

function showDriveToast(text, {button = "", onButton = null, hideAfter = 0} = {}) {
  clearTimeout(driveToastTimer);
  driveToastEl.replaceChildren(document.createTextNode(text));
  if (button) {
    const action = document.createElement("button");
    action.textContent = button;
    action.onclick = onButton;
    driveToastEl.append(action);
  }
  driveToastEl.hidden = false;
  if (hideAfter) driveToastTimer = setTimeout(() => { driveToastEl.hidden = true; }, hideAfter);
}
function stopBackgroundFrame() {
  driveBgFrame?.remove();
  driveBgFrame = null;
}
function startBackgroundFrame(params) {
  stopBackgroundFrame();
  params.set("embedded", "1");
  driveBgFrame = document.createElement("iframe");
  driveBgFrame.hidden = true;
  driveBgFrame.title = "データの更新の確認";
  driveBgFrame.src = "./index.html?" + params.toString();
  document.body.append(driveBgFrame);
}
// リロードのたびに、裏で更新の有無を確かめる。開催日は、開いている間も数分おきと、ほかのアプリから戻ったときに確かめる
const DRIVE_CHECK_EVERY = 5 * 60000;     // 開催日に、開いている間に確かめる間隔
const DRIVE_CHECK_NEAR_POST = 60000;     // 発走20分前〜発走のレースがあるあいだの間隔(2026-11-21)
const DRIVE_CHECK_ON_RETURN = 60000;     // ほかのアプリから戻ったとき、前の確認からこれだけ経っていれば確かめる
let driveLastCheck = 0;                  // 最後に確認か取得を始めた時刻
let driveCheckPeriodic = false;          // いまの確認が、リロード以外(数分おき・戻ったとき)のものか
let driveNeedsLogin = false;             // ログインが切れている(再ログインするまで、数分おきの確認をしない)
function checkDriveUpdate(periodic = false) {
  driveLastCheck = Date.now();
  driveCheckPeriodic = periodic;
  startBackgroundFrame(new URLSearchParams({check:"1"}));
}
function jstTodayYmd() {
  return new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Tokyo"}).format(new Date()).replaceAll("-", "");
}
// 数分おき・戻ったときの確認をしてよいか: 画面に出ていて、今日のレースを読み込んでいて、ほかの確認・取得・ダイアログの最中でない
function canCheckDriveNow() {
  if (PERIOD_WORKER) return false;
  if (driveBgFrame && Date.now() - driveLastCheck > 10 * 60000) stopBackgroundFrame();   // 返事の来ないまま10分たった確認・取得は捨てる
  if (document.visibilityState !== "visible" || driveNeedsLogin || driveBgFrame) return false;
  if (driveUpdateDialog.open || driveAskDialog.open || driveDoneDialog.open) return false;
  const today = jstTodayYmd();
  return [...state.races.keys()].some(rid => rid.slice(0, 8) === today);
}
// 発走20分前〜発走2分後のレースがあれば、1分ごとに確かめる(単複オッズを20分前から1分ごとに取っているため。2026-11-21 ユーザーの指示)
function nearPostTime() {
  const [hh, mm] = new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Tokyo", hour:"2-digit", minute:"2-digit", hourCycle:"h23"}).format(new Date()).split(":").map(Number);
  const now = hh * 60 + mm, today = jstTodayYmd();
  for (const [rid, rows] of state.races) {
    if (rid.slice(0, 8) !== today) continue;
    const t = String(rows[0]?.hasso_time || "").padStart(4, "0");
    if (!/^\d{4}$/.test(t)) continue;
    const post = Number(t.slice(0, 2)) * 60 + Number(t.slice(2));
    if (now >= post - 21 && now <= post + 2) return true;
  }
  return false;
}
setInterval(() => {
  const every = nearPostTime() ? DRIVE_CHECK_NEAR_POST : DRIVE_CHECK_EVERY;
  if (canCheckDriveNow() && Date.now() - driveLastCheck >= every) checkDriveUpdate(true);
}, 15000);
document.addEventListener("visibilitychange", () => {
  if (canCheckDriveNow() && Date.now() - driveLastCheck >= DRIVE_CHECK_ON_RETURN) checkDriveUpdate(true);
});
function showReloginToast() {
  if (state.races.size) showDriveToast("更新の確認には再ログインが必要です", {button:"再ログイン", onButton:() => openDriveUpdate(new URLSearchParams({login:"1"}))});
}
function driveSessionAlive() {   // login.js の loadSession と同じ見方(残り1分未満は切れたもの)
  try { const x = JSON.parse(sessionStorage.getItem("drive-session") || "null"); return !!x?.token && x.expiresAt - Date.now() > 60000; } catch (e) { return false; }
}
function driveBundleMatches(entry, at, size) {
  return !!entry && (!entry.sig || entry.sig.slice(0, entry.sig.lastIndexOf("|")) === at) &&
    (size == null || entry.size === Number(size));
}
function driveViewStale(date, have, sizes) {
  // まとめファイルをまだ1つも読めていない: 何も出ていないか、前の形の控えを出しているなら読み直す(手で入れた CSV は上書きしない)
  if (!previousBundles.size) return !state.races.size || state.loaded.size > 0;
  return Object.entries(have).some(([kind, at]) => {
    const x = previousBundles.get(JSON.stringify([date, kind]));
    return !driveBundleMatches(x, at, sizes?.[kind]);
  });
}
// この画面が、Drive の今の版をもう出しているか(中身まで確かめられたときだけ true)
function driveViewCurrent(date, have, sizes) {
  const kinds = Object.entries(have || {});
  return kinds.length > 0 && kinds.every(([kind, at]) => {
    const x = previousBundles.get(JSON.stringify([date, kind]));
    return !!x?.sig && driveBundleMatches(x, at, sizes?.[kind]);
  });
}
function handleDriveCheck(check) {
  const periodic = driveCheckPeriodic;
  driveCheckPeriodic = false;
  if (check.result === "login") {
    driveNeedsLogin = true;
    showReloginToast();
    return;
  }
  // Drive と端末の控えは同じでも、この画面が前の版のままなら読み直す(別のタブが先に更新したとき・受け渡しだけ失敗したとき)(12/29 Codex Rv)
  if (check.result === "none" && check.have && driveViewStale(check.date, check.have, check.sizes)) check = {...check, result:"update"};
  if (check.result !== "update") return;
  if (driveViewCurrent(check.date, check.have, check.sizes)) return;   // 端末への控えの保存だけ失敗しているとき、同じ版を取り直し続けない(12/29 Codex Rv 3)
  if (periodic && !check.raceDay) return;   // 数分おきの確認では、開催日以外の「更新しますか？」は出さない
  driveLastCheck = Date.now();
  const params = new URLSearchParams({auto:"1", date:check.date, categories:check.categories.join(",")});
  if (check.raceDay) {
    showDriveToast("データを自動更新中…");
    startBackgroundFrame(params);
    return;
  }
  driveAsked = {check, params};
  driveAskDialog.showModal();
}
document.getElementById("driveAskYes").onclick = () => {
  const asked = driveAsked;
  driveAskDialog.close();
  if (!asked) return;
  openDriveUpdate(asked.params);
  driveAskMode = true;
};
document.getElementById("driveAskNo").onclick = () => driveAskDialog.close();
driveAskDialog.addEventListener("close", () => {
  // 「いいえ」: 次に新しい更新が来るまで聞かない
  if (driveAsked && !driveAskMode && !driveUpdateDialog.open) {
    try { localStorage.setItem(driveAsked.check.dismissKey, driveAsked.check.dismissToken); } catch (e) {}
  }
  driveAsked = null;
});
document.getElementById("driveDoneOk").onclick = () => driveDoneDialog.close();
driveDoneDialog.addEventListener("close", () => applyDriveUpdate());

function openDriveUpdate(params = new URLSearchParams()) {
  stopBackgroundFrame();
  driveToastEl.hidden = true;
  params.set("embedded", "1");
  document.getElementById("driveUpdateTitle").textContent = params.get("login") === "1" ? "再ログイン" : "データを更新";
  driveUpdateFrame.src = "./index.html?" + params.toString();   // login=1 は「ログインだけ」を最初に選んでおく印。トークンなどは付けない
  driveUpdateDialog.showModal();
}
document.getElementById("driveUpdateClose").onclick = () => driveUpdateDialog.close();
driveUpdateDialog.addEventListener("click", event => {
  if (event.target === driveUpdateDialog) driveUpdateDialog.close();
});
driveUpdateDialog.addEventListener("close", () => {
  driveAskMode = false;
  driveUpdateFrame.src = "about:blank";
  if (!driveNeedsLogin) return;
  // ログインが要るまま閉じたら「再ログイン」を出し直す。ログインは済んだ(取得せずに閉じた)なら、自動更新を再開する(12/26 Rv)
  if (!driveSessionAlive()) return showReloginToast();
  driveNeedsLogin = false;
  updateAutoLamp();
  checkDriveUpdate();
});
window.addEventListener("message", async event => {
  if (event.origin !== location.origin) return;
  const fromDialog = event.source === driveUpdateFrame.contentWindow;
  const fromBackground = !!driveBgFrame && event.source === driveBgFrame.contentWindow;
  if (!fromDialog && !fromBackground) return;
  const type = event.data?.type;
  if (type === "drive-check-result" && fromBackground) {
    stopBackgroundFrame();
    handleDriveCheck(event.data);
  } else if (type === "drive-update-failed" && fromBackground) {
    stopBackgroundFrame();
    showDriveToast("自動更新できませんでした。前のデータを表示しています", {hideAfter:8000});
  } else if (type === "drive-login-complete" && fromDialog) {
    // 「ログインだけ」が済んだ(12/26 ユーザーの指示): データは取らずに自動更新を再開し、更新の確認を1回だけする
    driveNeedsLogin = false;
    driveUpdateDialog.close();
    updateAutoLamp();
    showDriveToast("ログインしました。自動更新を続けます", {hideAfter:5000});
    checkDriveUpdate();
  } else if (type === "drive-update-complete") {
    driveNeedsLogin = false;
    driveLastCheck = Date.now();
    if (fromDialog && driveAskMode) {
      driveUpdateDialog.close();
      driveDoneDialog.showModal();      // OK を押してから画面を描き直す
      return;
    }
    if (fromBackground) stopBackgroundFrame();
    const applied = await applyDriveUpdate();
    if (fromBackground && applied) {
      const now = new Date();
      showDriveToast(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")} に更新しました` +
        (event.data?.failed ? `(${event.data.failed}件は取れず、前の分のまま。次の更新で取り直します)` : ""), {hideAfter:event.data?.failed ? 10000 : 5000});
    }
  }
});
async function applyDriveUpdate() {
  // 消去対象と復元対象を共通化。旧形式の差分更新は調教の内側の Map も変更する。
  const keys = [...tableKeys, "loaded", "band", "strength", "current", "dayPage", "renderPending"];
  const previous = Object.fromEntries(keys.map(key => [key, state[key] instanceof Map ? new Map(state[key]) : state[key]]));
  for (const [rid, rows] of previous.training) previous.training.set(rid, new Map(rows));
  const bundles = new Map(previousBundles);
  try {
    const loaded = await consumeDriveTransfer(true);
    if (!loaded) throw new Error("取得データを受け取れませんでした。");
    driveUpdateDialog.close();
    return true;
  } catch (error) {
    for (const key of keys) state[key] = previous[key];
    previousBundles = bundles;
    paintDecor();
    document.getElementById("app").hidden = !state.races.size && !state.band;
    document.getElementById("drop").hidden = !document.getElementById("app").hidden;
    render(false);
    updateRaceStatus();
    document.getElementById("status").textContent = "更新データを反映できませんでした: " + (error?.message || error);
    return false;
  }
}
document.getElementById("driveReload").onclick = () => {
  if (window.confirm("Google にログインします。次の画面で「データを取得する」か「ログインだけ」を選べます。よろしいですか？")) openDriveUpdate();
};
document.getElementById("bandOpen").onclick = () => {
  if (!state.band) return;
  renderBand();
  document.getElementById("bandDialog").showModal();
};
document.getElementById("bandClose").onclick = () => document.getElementById("bandDialog").close();
document.getElementById("bandDialog").addEventListener("click", e => {
  if (e.target.id === "bandDialog") e.target.close();
});
document.getElementById("theme").onclick = () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  for (const p of racePopouts.values()) p.doc.documentElement.dataset.theme = root.dataset.theme;
};
// 右上の ⚙(設定)と ？ のメニュー(11/28 ユーザーの指示)。今あるボタンをメニューの中へ移す(押したときの動きはそのまま)
(function setupHeaderMenus() {
  const header = document.querySelector("header");
  if (!header || document.getElementById("hdrMenus")) return;
  const wrap = document.createElement("span");
  wrap.id = "hdrMenus";
  wrap.innerHTML = `<span class="hdr-m"><button id="helpMenuBtn" title="ヘルプ(自信の区分ごとの回収率・指標の説明・データ更新タイミング)" aria-label="ヘルプ">？</button><div class="hdr-pop" id="helpMenu" hidden></div></span>` +
    `<span class="hdr-m"><button id="setMenuBtn" title="設定(ダークモード・個別馬の折りたたみ)" aria-label="設定">⚙</button><div class="hdr-pop" id="setMenu" hidden></div></span>`;
  header.appendChild(wrap);
  const help = document.getElementById("helpMenu"), set = document.getElementById("setMenu");
  ["bandOpen", "guideBtn", "updateTimingOpen"].forEach(id => { const b = document.getElementById(id); if (b) help.appendChild(b); });
  const theme = document.getElementById("theme");
  if (theme) { theme.textContent = "◐ ダークモード切替"; set.appendChild(theme); }
  const fh = document.getElementById("foldHorses")?.closest("label");
  if (fh) set.appendChild(fh);
  // 11/28 ユーザーの指示: 各項目の末尾の補足説明(.note)を出さない設定。既定は出す(このブラウザに覚えておく)
  const hn = document.createElement("label");
  hn.title = "✓のとき、各項目の末尾の補足説明を出さない";
  hn.innerHTML = '<input type="checkbox" id="hideNotes"> 補足説明を表示しない';
  set.appendChild(hn);
  const hnBox = hn.querySelector("input");
  try { hnBox.checked = localStorage.getItem("keiba-viewer:hideNotes") === "1"; } catch (e) {}
  document.body.classList.toggle("hide-notes", hnBox.checked);
  hnBox.addEventListener("change", () => {
    document.body.classList.toggle("hide-notes", hnBox.checked);
    try { localStorage.setItem("keiba-viewer:hideNotes", hnBox.checked ? "1" : "0"); } catch (e) {}
  });
  if (!document.getElementById("hideNotesCss")) {
    const st = document.createElement("style"); st.id = "hideNotesCss";
    st.textContent = "body.hide-notes main .note, body.hide-notes #app .note { display: none !important; }";
    document.head.appendChild(st);
  }
  const closeAll = () => { help.hidden = true; set.hidden = true; };
  document.getElementById("helpMenuBtn").onclick = e => { e.stopPropagation(); const o = help.hidden; closeAll(); help.hidden = !o; };
  document.getElementById("setMenuBtn").onclick = e => { e.stopPropagation(); const o = set.hidden; closeAll(); set.hidden = !o; };
  help.addEventListener("click", e => { if (e.target.closest("button")) closeAll(); });
  set.addEventListener("click", e => e.stopPropagation());
  document.addEventListener("click", closeAll);
  // 携帯では注意点・お知らせも ？ の中へ。お知らせの赤い点は ？ にも付ける(11/28 ユーザーの指示)
  const mq = window.matchMedia("(max-width: 760px)");
  const caution = document.getElementById("cautionOpen"), notice = document.getElementById("noticeOpen");
  const helpBtn = document.getElementById("helpMenuBtn");
  const dot = document.createElement("span"); dot.className = "notice-new"; dot.hidden = true; helpBtn.appendChild(dot);
  const ndot = notice && notice.querySelector(".notice-new");
  const syncDot = () => { dot.hidden = !mq.matches || !ndot || ndot.hidden; };
  if (ndot) new MutationObserver(syncDot).observe(ndot, { attributes: true, attributeFilter: ["hidden"] });
  const place = () => {
    const anchor = document.getElementById("status");
    [caution, notice].filter(Boolean).forEach((b, i) => {
      if (mq.matches) help.insertBefore(b, help.children[i] || null);
      else if (b.parentElement !== header) header.insertBefore(b, anchor);
    });
    syncDot();
    document.body.style.setProperty("--hdrH", header.offsetHeight + "px");
    const st = document.getElementById("status"); if (st) document.body.style.setProperty("--hdrRow1", Math.max(0, st.offsetTop - 5) + "px");   // 1段目の高さ(スクロールで隠す分)
  };
  place();
  try { mq.addEventListener("change", place); } catch (e) {}
  window.addEventListener("resize", place);
  try { new ResizeObserver(() => place()).observe(header); } catch (e) {}
})();


// 自動更新のランプ(2026-11-21 ユーザーの指示): ヘッダの右側。緑=自動更新が有効、灰=無効(理由はランプにのせると出る)
const autoLamp = document.createElement("span");
autoLamp.id = "autoLamp";
autoLamp.innerHTML = '<i></i><span class="lbl-l">自動更新</span><span class="relog-min"></span>';
document.getElementById("driveReload").before(autoLamp);
// データの更新の知らせ(再ログインなど)は、画面の右下ではなくヘッダの「自動更新」の右に出す(2026-11-22 ユーザーの指示)
autoLamp.after(driveToastEl);
driveToastEl.classList.add("in-header");
function relogMinutes() {
  try {
    const x = JSON.parse(sessionStorage.getItem("drive-session") || "null");
    if (!x?.token || !Number.isFinite(x.expiresAt)) return driveNeedsLogin ? 0 : null;
    return driveNeedsLogin ? 0 : Math.max(0, Math.floor((x.expiresAt - Date.now() - 60000) / 60000));
  } catch (e) { return null; }
}
function updateAutoLamp() {
  const today = jstTodayYmd();
  const hasToday = [...state.races.keys()].some(rid => rid.slice(0, 8) === today);
  let on = false, why;
  if (driveNeedsLogin) why = "再ログインが必要なため止まっています";
  else if (!hasToday) why = "今日のレースのデータを読み込んでいないため止まっています";
  else if (document.visibilityState !== "visible") why = "画面が隠れているあいだは止まっています";
  else { on = true; why = relogMinutes() === 0 ? "まもなく再ログインが必要です(ログインの期限が切れかけています)" : "数分おきに新しいデータを確かめて自動で更新します"; }
  autoLamp.className = on ? "on" : "off";
  // 12/20 ユーザーの指示: 再ログインが要るまでの残りの分数だけを出す。ログインのトークン(login.js の drive-session、同じタブの sessionStorage)の期限から。
  // login.js は残り1分未満を切れたものとして扱うので、その1分を引く
  const left = relogMinutes();
  autoLamp.querySelector(".relog-min").textContent = left == null ? "" : `${left}分`;
  autoLamp.title = `自動更新: ${on ? "有効" : "無効"}。${why}` + (left == null ? "" : `。再ログインまであと約 ${left} 分`);
}
setInterval(updateAutoLamp, 5000);
document.addEventListener("visibilitychange", updateAutoLamp);
updateAutoLamp();

// 11/28 ユーザーの指示(3回目): 携帯のレース一覧の横帯は、下へスクロールすると隠れ、上へスクロールすると(ヘッダの下に)出る
(function navPeek() {
  let last = window.scrollY;
  document.body.classList.add("nav-peek");
  // iPhone の Safari では body(overflow-x: hidden)などが縦にスクロールして window.scrollY が動かないことがあるので、
  // ページの土台の要素のスクロールも拾って一番大きい値を使う(11/28 ユーザーの指摘「Safari で隠れない」)
  const roots = () => [document.scrollingElement, document.documentElement, document.body, document.getElementById("app"), document.querySelector("main")].filter(Boolean);
  const curY = () => Math.max(window.scrollY || 0, window.pageYOffset || 0, ...roots().map(e => e.scrollTop || 0));
  last = curY();
  document.addEventListener("scroll", ev => {
    const t = ev.target;
    if (t !== document && !roots().includes(t)) return;   // レース一覧・表などの中のスクロールは数えない
    const y = curY(), d = y - last;
    if (y < 40) { document.body.classList.add("nav-peek"); last = y; return; }   // 一番上の近くでは元の場所に出す
    if (Math.abs(d) < 6) return;
    document.body.classList.toggle("nav-peek", d < 0);
    last = y;
  }, { passive: true, capture: true });
})();
