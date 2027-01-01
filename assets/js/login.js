"use strict";

const GOOGLE_CLIENT_ID = "585615498103-i5804umtma380k2jp4o631uu5mmj1nsb.apps.googleusercontent.com";
const DRIVE_ROOT_ID = "10mpZ9x81Q5I1FOyWS3NF9ojLsIDSTMHT";
const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/userinfo.email";
const statusEl = document.getElementById("status");
const loginButton = document.getElementById("login");
const loginModeBox = document.getElementById("loginMode");
const selectionPanel = document.getElementById("selection");
const dateSelect = document.getElementById("date");
if (window.parent !== window && new URLSearchParams(location.search).get("embedded") === "1") document.body.classList.add("embedded");   // ビューアのダイアログの中
const categoryList = document.getElementById("categories");
const downloadButton = document.getElementById("download");
let tokenClient = null;
let accessToken = null;
let accountEmail = "";
let accountSelectionRequested = false;
let dateFolders = [];
let busy = false;
let lastFailedCount = 0;   // 直近の取得で取れなかったCSVの数(ビューアに知らせる)
const requestParams = new URLSearchParams(location.search);
const targetDate = requestParams.get("date") || "";
const targetRaceFolder = requestParams.get("raceFolder") || "";
const targetedRaceUpdate = /^\d{8}$/.test(targetDate) && /^.+_\d{2}R$/.test(targetRaceFolder);
// ビューアの裏で動くとき: check=1 は更新の確認だけ、auto=1 はログイン画面を出さずに取得する
const checkMode = requestParams.get("check") === "1";
const autoMode = requestParams.get("auto") === "1";
const SESSION_KEY = "drive-session";       // sessionStorage: タブを閉じると消える。トークンの期限は約1時間
const LOGIN_MODE_KEY = "drive-login-mode"; // localStorage: ログインのあとの前回の選び方(fetch = データを取得する・login = ログインだけ)
const SCOPE_KEY = "drive-last-scope";      // localStorage: 前回まとめて取得した日付と種類

function status(message, loading=false) {
  statusEl.textContent = message;
  if (loading) statusEl.innerHTML = '<span class="spinner"></span>' + escapeHtml(message);
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function waitForGoogleIdentity() {
  if (window.google?.accounts?.oauth2) {
    if (GOOGLE_CLIENT_ID.startsWith("ここに")) {
      status("OAuthクライアントIDが未設定です。");
      return;
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,
      // 初回だけ同意を求め、2回目以降はアカウント選択を表示しない。
      prompt: "",
      callback: handleTokenResponse,
      error_callback: error => {
        busy=false;
        loginButton.disabled=false;
        loginModeBox.disabled=false;
        status("Googleログインを完了できませんでした: " + (error?.message || error?.type || "不明なエラー"));
      }
    });
    loginButton.disabled = false;
    status("Googleアカウントでログインしてください。");
  } else {
    setTimeout(waitForGoogleIdentity, 150);
  }
}
// ログインの前に「データを取得する」か「ログインだけ(自動更新の延長)」を選ぶ(2026-12-26 ユーザーの指示)
// 最初の選択: 「再ログイン」から(login=1)は ログインだけ、日付の指定があるときは 取得、それ以外は前回の選び方
function loginMode() {
  return loginModeBox.querySelector("input:checked")?.value === "login" ? "login" : "fetch";
}
function setupLoginMode() {
  let mode = "";
  try { mode = localStorage.getItem(LOGIN_MODE_KEY) || ""; } catch (_) {}
  if (requestParams.get("login") === "1") mode = "login";
  else if (/^\d{8}$/.test(targetDate)) mode = "fetch";
  loginModeBox.querySelector('input[value="' + (mode === "login" ? "login" : "fetch") + '"]').checked = true;
  loginModeBox.addEventListener("change", () => {
    try { localStorage.setItem(LOGIN_MODE_KEY, loginMode()); } catch (_) {}
  });
}
setupLoginMode();
// ログインだけ: 日付は聞かずに、ビューアへ戻る。続きの更新の確認はビューアがする
async function finishLoginOnly() {
  // このアカウントで Drive のデータが見えるかを1回だけ確かめる。見えないまま戻ると、何も出ずに自動更新が止まる(12/26 Rv)
  status("データを見られるか確認中…", true);
  try {
    await loadDateFolders();
    if (!dateFolders.length) throw new Error("このアカウントではデータが見えません。");
  } catch (error) {
    clearSession();
    accountSelectionRequested = true;     // 次はアカウントを選び直せるように
    loginButton.textContent = "Googleアカウントを変更・再ログイン";
    throw new Error((error?.message || error) + "\n\n共有設定と、ログインしたアカウントを確認してください。");
  }
  if (!loadSession()) throw new Error("ログインの情報をこのブラウザに保存できませんでした。「データを取得する」を選んでください。");
  if (window.parent !== window && requestParams.get("embedded") === "1") {
    status("ログインしました。ビューアに戻ります…", true);
    window.parent.postMessage({type:"drive-login-complete"}, location.origin);
    // ビューアが受け取れば、この画面はすぐ閉じられる。更新前から開いたままの古いビューアは合図を知らず止まるので、
    // 読み込み直して新しい版で続ける。ログインと取得済みのデータはブラウザに残る(12/26 ユーザーの指摘「戻らない」)
    setTimeout(() => {
      status("ビューアを新しい版に読み込み直しています…", true);
      window.parent.location.reload();
    }, 2000);
  } else {
    status("ログインしました。ビューアを開いています…", true);
    location.href = "./predictions.html";
  }
}
loginButton.addEventListener("click", () => {
  if (!tokenClient || busy) return;
  busy = true;
  loginButton.disabled = true;
  loginModeBox.disabled = true;   // ログインの途中で選び方が変わらないように
  status("Googleログインを待っています…", true);
  // 通常の取得では既存のGoogleセッションを利用する。アカウント変更時だけ選択画面を出す。
  if (accountSelectionRequested) tokenClient.requestAccessToken({prompt:"select_account"});
  else tokenClient.requestAccessToken();
});

async function handleTokenResponse(response) {
  if (response.error || !response.access_token) {
    busy=false;
    loginButton.disabled=false;
    loginModeBox.disabled=false;
    status("Google認証に失敗しました: " + (response.error_description || response.error || "アクセストークンを取得できませんでした"));
    return;
  }
  try {
    accessToken = response.access_token;
    accountEmail = await getAccountEmail(accessToken);
    saveSession(accessToken, accountEmail, response.expires_in);
    if (loginMode() === "login") { await finishLoginOnly(); return; }
    status("日付データを確認中…", true);
    await loadDateFolders();
    if (!dateFolders.length) throw new Error("predictions直下にYYYYMMDD形式の日付フォルダが見つかりません。");
    renderDateFolders();
    selectionPanel.hidden = false;
    loginModeBox.hidden = true;    // もうログインは済んだので、選ぶのは日付だけ
    // 種類を選ぶ欄は使わない(1日分をまとめて取るので。2026-11-15)
    document.querySelector(".selection-heading").hidden = true;
    categoryList.hidden = true;
    if (/^\d{8}$/.test(targetDate) && dateFolders.some(folder => folder.name === targetDate)) {
      for (const o of dateSelect.options) o.selected = o.value === targetDate;     // 「このRのデータを更新」から来たときも、その日の分をまとめて取る(まとめファイル2つで済むため)
      if (targetedRaceUpdate) {
        const note = document.getElementById("targetScopeNote");
        note.hidden = false;
        note.textContent = targetDate.slice(0,4) + "/" + targetDate.slice(4,6) + "/" + targetDate.slice(6,8) + " の分をまとめて更新します(" + targetRaceFolder + " も入ります)。";
      }
    }
    accountSelectionRequested = true;
    loginButton.textContent = "Googleアカウントを変更・再ログイン";
    status("取得する日付を選んでください。");
  } catch (error) {
    console.error(error);
    if (loginMode() === "login") status("ログインを完了できませんでした。\n" + (error?.message || error));
    else status("データ一覧情報を取得できませんでした。\n" + (error?.message || error) + "\n\n共有設定を確認してください。");
  } finally {
    busy=false;
    loginButton.disabled=false;
    loginModeBox.disabled=false;
    // 初期チェック状態のままでも、認証処理完了後に取得ボタンを有効化する。
    updateDownloadButton();
  }
}

// PC では日付を複数選べる(Ctrl・Shift を押しながら。2026-11-16 ユーザーの指示)。
// 携帯も 12/23 から複数選べる(ユーザーの指示)。ただし端末のメモリ・保存の量を抑えるため、一度に MOBILE_MAX_DAYS 日まで
// (前に全部残して iPhone の Safari で保存が中断された。取った日は直近7日の外でも端末に残るので、残る量は 選んだ日 + 直近7日 まで)
const MOBILE_MAX_DAYS = 4;
let lastSelectedDates = [];
function setupDateSelect() {
  dateSelect.multiple = true;
  if (MOBILE_DEVICE) {
    dateSelect.title = MOBILE_MAX_DAYS + "日まで選べます";
    const label = document.querySelector('label[for="date"]');
    if (label) label.textContent = "日付(" + MOBILE_MAX_DAYS + "日まで複数選べます)";
    return;
  }
  dateSelect.size = Math.min(6, Math.max(4, dateFolders.length));   // 多いと取得のボタンが画面の下に隠れるので6行まで(2026-11-17)
  dateSelect.title = "Ctrl(Mac は ⌘)を押しながらクリックで複数の日付、Shift で範囲を選べます";
  const label = document.querySelector('label[for="date"]');
  if (label) label.textContent = "日付(Ctrl・Shift を押しながらクリックで複数選べます)";
}
function selectedDates() {
  return [...dateSelect.selectedOptions].map(o => o.value).filter(Boolean);
}
function renderDateFolders() {
  setupDateSelect();
  dateSelect.replaceChildren();
  for (const folder of dateFolders) {
    const option = document.createElement("option");
    option.value = folder.name;
    option.textContent = folder.name.slice(0,4) + "/" + folder.name.slice(4,6) + "/" + folder.name.slice(6,8)
      + "(" + "日月火水木金土"[new Date(+folder.name.slice(0,4), +folder.name.slice(4,6)-1, +folder.name.slice(6,8)).getDay()] + ")";
    dateSelect.appendChild(option);
  }
  if (dateSelect.options.length) dateSelect.options[0].selected = true;
  updateDownloadButton();
}
function updateDownloadButton() {
  const n = selectedDates().length;
  lastSelectedDates = selectedDates();
  downloadButton.disabled = !accessToken || !n || busy;
  downloadButton.textContent = n > 1 ? "選んだ" + n + "日分のデータを取得・更新" : "この日のデータを取得・更新";
}
dateSelect.addEventListener("change", () => {
  // 携帯で上限を超えて選んだら、前の選び方に戻して知らせる
  if (MOBILE_DEVICE && selectedDates().length > MOBILE_MAX_DAYS) {
    for (const o of dateSelect.options) o.selected = lastSelectedDates.includes(o.value);
    status("携帯では一度に" + MOBILE_MAX_DAYS + "日分まで取得できます。ほかの日を外してから選んでください。");
  }
  updateDownloadButton();
});
downloadButton.addEventListener("click", async () => {
  if (busy || !accessToken) return;
  const date = selectedDates();
  if (!date.length) return;
  busy = true;
  updateDownloadButton();
  loginButton.disabled = true;
  try {
    await fetchAndTransfer(date);
    if (window.parent !== window && new URLSearchParams(location.search).get("embedded") === "1") {
      status("取得が完了しました。ビューアに反映しています…", true);
      window.parent.postMessage({type:"drive-update-complete", failed:lastFailedCount}, location.origin);
    } else {
      location.href = "./predictions.html";
    }
  } catch (error) {
    console.error(error);
    status("データの取得に失敗しました。\n" + (error?.message || error) + "\n\n共有設定と取得対象を確認してください。");
    busy=false;
    loginButton.disabled=false;
    updateDownloadButton();
  }
});

async function fetchAndTransfer(dates) {
  lastFailedCount = 0;
  const createdAt = Date.now();   // 取り始めた時刻。途中で止まっていた古いタブの分が、あとから新しい控えを上書きしないように(12/30 Codex Rv 5)
  dates = (Array.isArray(dates) ? dates : [dates]).filter(Boolean);
  const date = [...dates].sort().at(-1);      // 前回取得した日付として覚えるのは一番新しい日
  const bundles = await fetchDayBundles(accessToken, accountEmail, dates);
  status("データの準備が完了しました。画面を開いています…", true);
  try { await saveTransfer({bundles, createdAt}); }
  catch (error) { throw new Error(await explainSaveError(error, bundles)); }
  try {
    localStorage.setItem(SCOPE_KEY, JSON.stringify({date}));
    for (const d of dates) localStorage.removeItem(dismissKey(accountEmail, d));
  } catch (_) {}
}

async function loadDateFolders() {
  const children = await listChildren(DRIVE_ROOT_ID, accessToken);
  dateFolders = children
    .filter(item => item.mimeType === "application/vnd.google-apps.folder" && /^\d{8}$/.test(item.name))
    .sort((a,b) => b.name.localeCompare(a.name));
}

async function listChildren(parentId, accessToken) {
  const all=[];
  let pageToken="";
  do {
    const params=new URLSearchParams({
      q:"'" + parentId + "' in parents and trashed = false",
      pageSize:"1000",
      fields:"nextPageToken,files(id,name,mimeType,modifiedTime,size)",
      supportsAllDrives:"true",
      includeItemsFromAllDrives:"true",
      corpora:"allDrives"
    });
    if(pageToken) params.set("pageToken",pageToken);
    const response=await fetch(DRIVE_API + "?" + params,{headers:{Authorization:"Bearer " + accessToken}});
    if(!response.ok) {
      let detail="";
      try{detail=(await response.json()).error?.message||"";}catch(_){}
      const error=new Error("データ一覧情報を取得できません (" + response.status + ") " + detail);
      error.status=response.status;
      throw error;
    }
    const data=await response.json();
    all.push(...(data.files||[]));
    pageToken=data.nextPageToken||"";
  } while(pageToken);
  return all;
}

async function getAccountEmail(accessToken) {
  const response=await fetch("https://www.googleapis.com/oauth2/v3/userinfo",{headers:{Authorization:"Bearer " + accessToken}});
  if(!response.ok) throw new Error("Googleアカウント情報を取得できませんでした。再ログインしてください。");
  const data=await response.json();
  if(!data.email) throw new Error("Googleアカウントのメールアドレスを確認できませんでした。");
  return data.email.toLowerCase();
}

// ---------- 1日分のまとめファイル(2026-11-15 から) ----------
// PC が日付のフォルダに、その日の CSV を圧縮してまとめた2つ(本体とオッズ)を置く。CSV を1件ずつ(1日 200件超)取りに行くと
// 止まりやすかったので、日付のフォルダの一覧1回 + 変わったまとめファイルだけ(多くて2回)で済ませる。
// 端末には、まとめファイル(圧縮のまま。1日 1.3MB ほど)だけを残す。携帯は直近7日分だけ。
const BUNDLE_NAMES = {main:"_viewer_main.json.gz", odds:"_viewer_odds.json.gz"};
const BUNDLE_CACHE_KEY = email => "bundle-cache:" + email;

// 携帯(iPhone・iPad・Android)は、最近の日付だけを残す(2026-11-14 に、全部残して iPhone の Safari で保存が中断された)
const MOBILE_DEVICE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MOBILE_KEEP_DAYS = 7;     // 今日を入れて7日(その週の開催日の分)。取得している日付はいつでも残す
function mobileKeepFrom() {
  const t = jstToday(), d = new Date(Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8) - (MOBILE_KEEP_DAYS - 1)));
  return d.toISOString().slice(0, 10).replaceAll("-", "");
}
function keepDateOnDevice(day, dates) {
  return !MOBILE_DEVICE || !day || dates.includes(day) || day >= mobileKeepFrom();
}

// 日付のフォルダにあるまとめファイル {main: {id,name,modifiedTime,size}, odds: {...}}
async function listDayBundles(accessToken, date) {
  const folder = dateFolders.find(item => item.name === date);
  if (!folder) throw new Error("選択した日付フォルダが見つかりません: " + date);
  const children = await listChildren(folder.id, accessToken);
  const found = {};
  for (const [kind, name] of Object.entries(BUNDLE_NAMES)) {
    const item = children.find(x => x.name === name && x.mimeType !== "application/vnd.google-apps.folder");
    if (item) found[kind] = item;
  }
  if (!found.main) throw new Error("この日付のまとめファイル(" + BUNDLE_NAMES.main + ")がまだありません。PC の当日の処理が Drive に置くまでお待ちください。");
  return found;
}
function bundleSignature(found) {
  return Object.keys(BUNDLE_NAMES).map(kind => kind + ":" + (found[kind]?.modifiedTime || "") + ":" + (found[kind]?.size ?? "")).join("|");
}
function sameBundle(cached, item) {
  return !!cached?.b64 && cached.modifiedTime === item.modifiedTime && Number(cached.size || 0) === Number(item.size || 0);
}

async function fetchDayBundles(accessToken, accountEmail, dates) {
  const cache = await loadBundleCache(accountEmail).catch(error => {
    console.warn("保存済みのまとめファイルを読み込めません。取り直します:", error);
    return {days:{}};
  });
  let days = {...cache.days};
  for (const [i, date] of dates.entries()) {
    const head = dates.length > 1 ? date.slice(4,6) + "/" + date.slice(6,8) + " (" + (i + 1) + "/" + dates.length + "日目) " : "";
    status(head + "データの更新を確認中…", true);
    const found = await listDayBundles(accessToken, date);
    const day = {};
    const kinds = Object.keys(found);
    let done = 0;
    status(head + "データを取得中… 0/" + kinds.length, true);
    for (const kind of kinds) {
      const item = found[kind], old = days[date]?.[kind];
      if (sameBundle(old, item)) {
        day[kind] = old;
      } else {
        // iPhone の Safari は、保存場所に入れたファイル(Blob)を後で読むと NotFoundError になることがあるので、取ったらすぐ文字にして持つ(11/23)
        day[kind] = {modifiedTime:item.modifiedTime || "", size:Number(item.size || 0), b64:await blobToB64(await downloadCsv(item, accessToken))};
      }
      status(head + "データを取得中… " + (++done) + "/" + kinds.length, true);
    }
    days[date] = day;
  }
  for (const d of Object.keys(days)) if (!keepDateOnDevice(d, dates)) delete days[d];
  // 前の版でファイル(Blob)の形で持っていた別の日の分は、文字(b64)が無いので捨てる(受け渡しで atob が失敗した。11/23)
  for (const d of Object.keys(days)) {
    for (const k of Object.keys(days[d] || {})) if (!days[d][k]?.b64) delete days[d][k];
    if (!Object.keys(days[d] || {}).length) delete days[d];
  }
  try {
    days = await saveBundleCache(accountEmail, {days}, dates, cache.days);
    lastCacheSave = "できた";
  } catch (error) {
    lastCacheSave = "失敗(" + (error?.idbName || error?.name || "不明") + "・" + Object.keys(days).length + "日分)";
    // 端末への保存は次の F5 を速くするためだけのもの。保存できなくても、取ったデータはそのまま出す
    console.warn("まとめファイルを端末に保存できませんでした:", error);
  }
  return Object.entries(days).sort((a, b) => a[0].localeCompare(b[0]))
    .flatMap(([d, kinds]) => Object.entries(kinds).map(([kind, x]) => ({date:d, kind, modifiedTime:x.modifiedTime, b64:x.b64})));
}

// CSVを1件取る。回数制限(429・403)・Drive側の一時的なエラー(5xx)・通信の途切れは、待ってから3回までやり直す
async function downloadCsv(meta, accessToken) {
  const url=DRIVE_API + "/" + encodeURIComponent(meta.id) + "?alt=media&supportsAllDrives=true";
  let lastError=null;
  for (let attempt=0; attempt<4; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** (attempt-1) + Math.random()*500));
    let response;
    try {
      response=await fetch(url,{headers:{Authorization:"Bearer " + accessToken}});
    } catch (error) {
      lastError=error;        // 通信の途切れ
      continue;
    }
    if (response.ok) return await response.blob();
    const error=new Error("データの取得に失敗しました (" + response.status + "): " + meta.name);
    error.status=response.status;
    if (response.status !== 429 && response.status !== 403 && response.status < 500) throw error;   // 404 など、やり直しても変わらないもの
    lastError=error;
  }
  throw lastError;
}

// IndexedDB のエラー。iPhone の Safari は理由を付けずに(error が null のまま)中断することがあるので、分かる文にする
function idbError(error, what) {
  if (error && error.message) return error;
  const e = new Error("この端末への保存(" + what + ")が中断されました。画面を消したりほかのアプリに切り替えたりせずに、もう一度お試しください。");
  e.idbName = error ? (error.name || "名前なし") : "理由なし(ブラウザが理由を返さなかった)";
  return e;
}
// 保存に失敗したときの見分け用の情報(2026-11-23 ユーザーの指示「原因を見分ける知らせを入れて、キャッシュ原因かを確認したい」)
let lastCacheSave = "まだ";   // 前の日のキャッシュの保存の結果(失敗しても取得は続けるので、ここに覚えておく)
async function storageInfo() {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) return "使用 " + (est.usage / 1048576).toFixed(1) + " MB / 上限 " + (est.quota / 1048576).toFixed(0) + " MB";
  } catch (_) {}
  return "分からない";
}
function bundlesInfo(bundles) {
  let bytes = 0, files = 0; const days = new Set();
  for (const b of bundles || []) { files++; if (b.date) days.add(b.date); bytes += b.b64 ? Math.round(b.b64.length * 3 / 4) : Number(b.blob?.size || 0); }
  return { mb: (bytes / 1048576).toFixed(1), files, days: days.size };
}
async function explainSaveError(error, bundles) {
  const info = bundlesInfo(bundles);
  return (error?.message || String(error)) + "\n\n【見分け用】" +
    "\n・失敗の種類: " + (error?.idbName || error?.name || "不明") +
    "\n・書こうとした量: " + info.mb + " MB(" + info.days + "日分・" + info.files + "ファイル)" +
    "\n・この端末の保存場所: " + await storageInfo() +
    "\n・前の日のキャッシュの保存: " + lastCacheSave +
    "\n(量が大きい・保存場所の使用が上限に近い・キャッシュの保存も失敗、ならキャッシュ(容量)が原因の見込み)";
}
// 書き込みが中断されたら、データベースを開き直して1回だけやり直す
async function idbRetry(fn) {
  try { return await fn(); }
  catch (error) {
    console.warn("IndexedDB への保存をやり直します:", error);
    await new Promise(resolve => setTimeout(resolve, 500));
    return await fn();
  }
}
function openTransferDb() {
  return new Promise((resolve,reject) => {
    const request=indexedDB.open("predictions-drive-transfer",1);
    request.onupgradeneeded=() => {if(!request.result.objectStoreNames.contains("payload"))request.result.createObjectStore("payload");};
    request.onsuccess=() => resolve(request.result);
    request.onerror=() => reject(idbError(request.error,"開く"));
    request.onblocked=() => reject(idbError(null,"開く"));
  });
}
async function loadBundleCache(accountEmail) {
  const db=await openTransferDb();
  try {
    return await new Promise((resolve,reject) => {
      const tx=db.transaction("payload","readwrite");
      const store=tx.objectStore("payload");
      store.delete("drive-cache:"+accountEmail);    // 前の形(CSV を1件ずつ全部の日付ぶん)。大きいので消す
      const request=store.get(BUNDLE_CACHE_KEY(accountEmail));
      let value={days:{}};
      request.onsuccess=() => { value=request.result || {days:{}}; };
      tx.oncomplete=() => resolve(value);
      tx.onerror=() => reject(idbError(tx.error,"キャッシュの読み込み"));
      tx.onabort=() => reject(idbError(tx.error,"キャッシュの読み込み"));
    });
  } finally { db.close(); }
}
// dates: 今回取った日。ほかの日は、取っている間に別のタブが入れた分も残す(12/29 Codex Rv 3)。保存した中身(日付ごと)を返す
async function saveBundleCache(accountEmail,value,dates,previous) {
  return idbRetry(() => saveBundleCacheOnce(accountEmail,value,dates,previous));
}
function mergeBundleDays(mine, saved, dates, previous) {
  const out = {...mine};
  for (const [d, day] of Object.entries(saved || {})) {
    const kinds = Object.keys(day || {});
    if (!kinds.length || !kinds.every(k => day[k]?.b64) || !keepDateOnDevice(d, dates)) continue;
    // 今回取った日は、保存されている方が新しいときだけそちらを使う(本体とオッズは組のまま)
    const own = Object.keys(mine[d] || {});
    const newer = own.every(k => day[k] && day[k].modifiedTime >= mine[d][k].modifiedTime) && (!own.length || own.some(k => day[k].modifiedTime > mine[d][k].modifiedTime));
    // 本体が同一で、取得開始後に別タブがオッズを追加・更新した場合も組のまま残す。
    const addedOdds = !mine[d]?.odds && day.odds && day.main?.modifiedTime === mine[d]?.main?.modifiedTime &&
      day.main?.b64 === mine[d]?.main?.b64 && (day.odds.modifiedTime !== previous?.[d]?.odds?.modifiedTime ||
      day.odds.b64 !== previous?.[d]?.odds?.b64);
    if (!dates.includes(d) || newer || addedOdds) out[d] = day;
  }
  return out;
}
async function saveBundleCacheOnce(accountEmail,value,dates,previous) {
  const db=await openTransferDb();
  try {
    return await new Promise((resolve,reject) => {
      const tx=db.transaction("payload","readwrite");
      const store=tx.objectStore("payload"), key=BUNDLE_CACHE_KEY(accountEmail), saved=store.get(key);
      let days=value.days||{};
      saved.onsuccess=() => { days=mergeBundleDays(days,saved.result?.days,dates,previous); store.put({updatedAt:Date.now(),days},key); };
      tx.oncomplete=() => resolve(days);
      tx.onerror=() => reject(idbError(tx.error,"キャッシュ"));
      tx.onabort=() => reject(idbError(tx.error,"キャッシュ"));
    });
  } finally { db.close(); }
}
async function blobToB64(blob) {
  const buf=new Uint8Array(await blob.arrayBuffer()); let bin="";
  for (let i=0;i<buf.length;i+=32768) bin+=String.fromCharCode.apply(null,buf.subarray(i,i+32768));
  return btoa(bin);
}
async function saveTransfer(payload) {
  return idbRetry(() => saveTransferOnce(payload));
}
async function saveTransferOnce(payload) {
  // iPhone の Safari は、保存場所から読んだファイル(Blob)をもう一度書くと理由なしで取り消すことがあるので、中身を文字にして渡す(11/23)
  if (payload.bundles) payload={...payload,bundles:await Promise.all(payload.bundles.map(async b => {
    if (!b.blob) return b;
    const {blob,...rest}=b;
    return {...rest,b64:await blobToB64(blob)};
  }))};
  const db=await openTransferDb();
  try {
    await new Promise((resolve,reject) => {
      const tx=db.transaction("payload","readwrite");
      const store = tx.objectStore("payload"), pending = store.get("pending"), cache = store.get("cache");
      const createdAt = payload.createdAt ?? Date.now();
      cache.onsuccess = () => {
        // 比較と保存は同じトランザクションで行う。同時刻なら先に受け付けた分を残す。
        // 端末の時計が戻ったときは、先の時刻が付いた控えを新しいとみなさない(更新が止まり続けないように)。
        const newer = held => held?.createdAt >= createdAt && held.createdAt <= Date.now();
        if (newer(pending.result) || newer(cache.result)) return;
        store.put({...payload, createdAt}, "pending");
      };
      tx.oncomplete=resolve;
      tx.onerror=() => reject(idbError(tx.error,"ビューアへの受け渡し"));
      tx.onabort=() => reject(idbError(tx.error,"ビューアへの受け渡し"));
    });
  } finally { db.close(); }
}

// ---------- ビューアの裏での確認と取得 ----------
function saveSession(token, email, expiresIn) {
  const seconds = Number(expiresIn) || 3600;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({token, email, expiresAt:Date.now() + seconds*1000}));
  } catch (_) {}
}
function loadSession() {
  try {
    const session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
    return session?.token && session.expiresAt - Date.now() > 60000 ? session : null;   // 残り1分未満は切れたものとして扱う
  } catch (_) { return null; }
}
function clearSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
}
function lastScope() {
  try { return JSON.parse(localStorage.getItem(SCOPE_KEY) || "null"); } catch (_) { return null; }
}
function dismissKey(email, date) {
  return "drive-dismissed:" + email + ":" + date;
}
function readDismissed(key) {
  try { return localStorage.getItem(key) || ""; } catch (_) { return ""; }
}
function jstToday() {
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date()).replaceAll("-", "");
}
function useSession() {
  const session = loadSession();
  if (!session) return false;
  accessToken = session.token;
  accountEmail = session.email;
  return true;
}

// 更新があるかだけを調べる(フォルダの一覧2回)。今日の日付フォルダがあればレース日として今日を見る。無ければ前回取得した日付を見る。
// 「いいえ」を選んだときは、その時点のまとめファイルの更新時刻を覚えておき、それより後に変わったときだけ聞く
async function checkForUpdate() {
  if (!useSession()) return {result:"login"};
  await loadDateFolders();
  const scope = lastScope();
  const today = jstToday();
  const raceDay = dateFolders.some(folder => folder.name === today);
  const date = raceDay ? today : scope?.date;
  if (!date || !dateFolders.some(folder => folder.name === date)) return {result:"none"};
  let found;
  try { found = await listDayBundles(accessToken, date); }
  catch (error) { if (error.status) throw error; return {result:"none"}; }    // まとめファイルがまだ無い
  const sig = bundleSignature(found);
  const cache = await loadBundleCache(accountEmail).catch(() => ({days:{}}));
  const have = cache.days?.[date] || {};
  const same = Object.keys(found).every(kind => sameBundle(have[kind], found[kind]));
  const key = dismissKey(accountEmail, date);
  if (!raceDay && readDismissed(key) === sig) return {result:"none"};   // 「いいえ」を選んだ版は、控えの有無にかかわらず聞き直さない
  // have: Drive の今の更新時刻。開いている画面の版と比べて、画面の側で読み直すか・何もしないかを決める(12/29 Codex Rv)
  return {result:same ? "none" : "update", date, categories:[], raceDay, dismissKey:key, dismissToken:sig,
    sizes:Object.fromEntries(Object.entries(found).map(([kind, item]) => [kind, item.size])),
    have:Object.fromEntries(Object.keys(found).map(kind => [kind, found[kind].modifiedTime || ""]))};
}

async function runBackground() {
  document.querySelectorAll("main > :not(#status)").forEach(element => { element.hidden = true; });
  if (checkMode) {
    let result;
    try {
      result = await checkForUpdate();
    } catch (error) {
      console.warn("更新を確認できませんでした:", error);
      if (error.status === 401) clearSession();
      result = {result:error.status === 401 ? "login" : "error"};
    }
    window.parent.postMessage({type:"drive-check-result", ...result}, location.origin);
    return;
  }
  try {
    if (!useSession()) throw new Error("再ログインが必要です。");
    await loadDateFolders();
    await fetchAndTransfer(targetDate);
    status("取得が完了しました。", false);
    window.parent.postMessage({type:"drive-update-complete", failed:lastFailedCount}, location.origin);
  } catch (error) {
    console.error(error);
    status("データの取得に失敗しました。\n" + (error?.message || error));
    window.parent.postMessage({type:"drive-update-failed", message:String(error?.message || error)}, location.origin);
  }
}

if (checkMode || autoMode) runBackground();
else waitForGoogleIdentity();
