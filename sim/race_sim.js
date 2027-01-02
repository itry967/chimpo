/* 予想どおりに馬を走らせるレースシミュレーションの計算部分(docs/race-sim-plan-20261205.md)。
 * 画面(DOM・WebGL)には依存しない。入力は予想 CSV の行(発走前に分かる値だけ)、出力は各馬の
 * 「時刻 → 発走からの距離 s(m)・内ラチからの横の距離 lat(m)」。コース上の座標への変換は画面側(コース模型の経路)で行う。
 * ブラウザでは window.RaceSim、node では require() で使う。
 *
 * 使い方:
 *   const input = RaceSim.fromCsv(raceInfoRow, predRows, timeRows, {homeStraight: 310});
 *   const plan = RaceSim.buildPlan(input);
 *   RaceSim.state(plan, t)  // → [{umaban, s, remain, lat, speed, finished}]
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RaceSim = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 目安の数字(フェーズ2で 2019〜2023年の通過順・着差から作り直す。docs の 3-5)
  const DEFAULTS = {
    spread16: 2.4,        // 16頭立て・普通のペースの序盤の隊列の長さ(秒)
    earlyDist: 300,       // 発走からこの距離で序盤の隊列ができる(m。距離の 20% と小さい方)
    homeStraight: 400,    // 直線の長さ(m)。画面側がコース模型から渡す
    turnStart: 250,       // 直線の入口のこの距離手前から差が詰まり始める・外へ持ち出し始める(m)
    stallWidth: 1.15,     // ゲートの1枠の幅(m)
    railGap: 1.0,         // 一番内を走る馬の、内ラチからの距離(m)
    railSpare: 0,         // 道中も内ラチから railGap を確保し、空いた内側へ寄れる
    wearTurnAngle: Math.PI / 2,   // 4角の傷んだ内を避けて外を回るときに曲がる角度(rad)。外を回って増える道のり ≒ 寄る幅 × この角度
    wornInsideTop: 3,     // 傷んだ内を通してよいのは、この着順以内の馬だけ
    homeRail: null,       // 最後の直線で一番内を走る馬の内ラチからの距離(m)。null なら railGap。芝の開催が進んで内が傷むと外へ寄る(U77 の表、画面側がサーバーから渡す)。
                          //   計算した進路を 4 角(直線の turnStart 手前)から全馬同じ量だけ外へずらすだけで、時刻・着順は変えない
    laneGap: 1.3,         // 横に並ぶときに空けたい間隔(m)
    hardGap: 1.0,         // 前後に重なる馬との横の最低の間隔(m。馬体の幅 約0.7m に余裕を足したもの。ゲートの1枠 1.15m より狭い)
    escapeSpeed: 3.0,     // 挟まれたときに横に逃げられる速さ(m/秒)
    lookMargin: 3,        // 前の馬をよけ始める余裕(m。追いつく前に空いている所へ出る)
    maxGain: 0.006,       // 結果の再現で、先頭との差を詰める速さの上限(秒/m。先頭より 1 割ほど速い)
    catchUp: 1.5,         // 前が詰まって遅れた分を取り戻すときに、予想の速さより速く走れる分(m/秒)
    bodyLength: 2.6,      // 前後で重なるとみなす長さ(m、馬と騎手で約2.4m)
    lateralSpeed: 1.0,    // 横に動ける速さ(m/秒)
    lookAhead: 3,         // 前の馬に追いつくまでの先読み(秒)
    closerSwing: [1.3, 3.9], // 差し・追込が4角で外へ持ち出す幅(m、1〜3頭分)
    laneAhead: 300,       // 自分の予想の内外へ寄せ始める、地点の手前の距離(m)
    dt: 0.2,              // 計算の刻み(秒)
    runOut: 6,            // ゴールのあと走り続ける時間(秒)
    minGap: 0.02,         // ゴールでの最小の差(秒)。同じ予想秒差の馬を順にずらす
    laneLead: 40,         // 最後の直線の入口の手前で進路を決めるまで、空いている位置に寄る
    laneSpeed: 1.0,       // 直線の進路へ寄せるあいだの横の速さの上限(m/秒)
    clashMargin: 2.0,     // 直線の進路を分ける組: 前後がこれ + bodyLength より近づく組(m)
    laneSpare: 0.3,       // 直線の進路どうしの間隔の、laneGap に足す余裕(m)
    laneInward: true,     // 直線の進路を内側にも探すか(false なら今の位置から外だけ)
    laneCross: 3.0,       // 直線の進路を選ぶとき、途中で横切る近くの馬1頭を何 m 分の遠回りとみるか
    crossWindow: 15,      // 「近くの馬」とみる前後の範囲(m)
    cutClear: 5.2,        // 最後の直線で、後ろの馬の前を横切ってよい前後の差(m、約2馬身)。これより近い横・後ろの馬の進路には寄らない(斜行しない)
    slowClear: 1.0,       // 遅い後ろの馬の前に入るときも、1馬身にこれ(m)を足した分は離れている
    // 予想の隊列: 各地点の先頭との差 = [0] ×(前に行く順から出した隊列の差)+ [1] ×(ゴールの差)。地点の名前は sAt と同じ。null なら前の形
    //   2019〜2023年の平地 約1.6万レースのコーナー通過と推測ラップ(ml/pace_est.py)から、芝ダと距離(m、この値以下)ごとに決めた(12/28)。
    //   序盤に広がり、3角にかけて縮み、直線で開く。直線コースは前の形のまま
    gapShape: {
      '芝': {
        1400: { start: [.57, .07], c1: [.63, .07], c2: [.63, .08], c3: [.58, .11], c4: [.37, .3], home: [.17, .57] },
        1800: { start: [.58, .01], c1: [.67, .03], c2: [.68, .05], c3: [.61, .08], c4: [.43, .2], home: [.2, .49] },
        2400: { start: [.68, .01], c1: [.85, .03], c2: [.74, .06], c3: [.56, .11], c4: [.39, .23], home: [.2, .49] },
        9999: { start: [.52, .01], c1: [.89, .03], c2: [.85, .04], c3: [.53, .1], c4: [.34, .26], home: [.18, .53] },
      },
      'ダート': {
        1400: { start: [.72, .06], c1: [.75, .06], c2: [.73, .06], c3: [.7, .06], c4: [.51, .21], home: [.28, .48] },
        1800: { start: [.71, 0], c1: [.8, .01], c2: [.7, .05], c3: [.57, .11], c4: [.42, .24], home: [.24, .49] },
        2400: { start: [.77, 0], c1: [.9, .01], c2: [.76, .04], c3: [.58, .1], c4: [.43, .2], home: [.25, .45] },
      },
    },
    fieldPower: 0.65,     // gapShape を使うときの、隊列の長さと頭数の関係((頭数-1)/15 の何乗か。少頭数ほど1頭ごとの間隔が広い)
    // 直線の進路を、映像の測定に合わせる(2027-01-02。芝だけ。false にすると前の決め方)。パトロール映像 2018〜2020年の芝 約3,200レースの直線の入りの、
    //   内ラチからの距離から決めた。①内外の順: 4角で前にいる馬・内の馬番ほど内(front・front2・lane)、3角から4角で順位を上げた馬は外(gain)。
    //     重みを掛ける値は、前/内 = +1 〜 後/外 = -1。結果の再現は実際の通過順位、予想は隊列の差の順を使い、予想は外れる分だけ前後の重みを弱める(unsure)
    //   ②位置: 内から何割目か u → base + (width + perHorse × 頭数) × u (m)。芝の傷んだ内を避ける分(homeRail)はこのあとで足す
    //   lead: 直線の入口のこの距離(m)手前から、各馬の位置へ寄せ始める。sim: このときだけ使う、馬どうしの間隔の設定
    //   位置・間隔・lead・unsure は、走らせた結果が映像に合うように、2018〜2020年の別の 150 レースで選んだ値
    route: true,
    routeModel: { front: 3.0, front2: 1.4, lane: 1.5, gain: -2.4, unsure: 0.6, base: 0.7, width: 6.0, perHorse: 0.4, lead: 900,
                  sim: { laneGap: 1.0, laneSpare: 0, clashMargin: 0.5 } },
    cutSpeed: 0.1,        // 後ろの馬がこれ(m/秒)以上遅ければ、前に入ってもふさがないとみる
  };
  const PACE_SPREAD = { '速い': 1.25, 'やや速い': 1.1, '普通': 1.0, 'やや遅い': 0.92, '遅い': 0.85 };
  // 勝ちタイムの予想が無いときの平均の速さの目安(m/秒)。長いほど遅い(芝1600m 16.8・3600m 16.0、ダート1200m 16.5・1800m 16.1)
  const avgSpeed = (surface, D) => surface === 'ダート' ? 17.4 - 0.75 * D / 1000 : 17.4 - 0.4 * D / 1000;

  const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;

  // 単調な3次補間(PCHIP)。xs は増加、ys は任意。行き過ぎ(オーバーシュート)が起きない。
  function pchip(xs, ys) {
    const n = xs.length, h = [], d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
    if (n === 2) { m[0] = m[1] = d[0]; }
    else {
      for (let i = 1; i < n - 1; i++) {
        if (d[i - 1] * d[i] <= 0) m[i] = 0;
        else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
      }
      const end = (h0, h1, d0, d1) => { let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1); if (v * d0 <= 0) v = 0; else if (d0 * d1 <= 0 && Math.abs(v) > Math.abs(3 * d0)) v = 3 * d0; return v; };
      m[0] = end(h[0], h[1], d[0], d[1]);
      m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
    }
    return x => {
      if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
      if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
      const t = (x - xs[lo]) / h[lo], t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h[lo] * m[lo] + (-2 * t3 + 3 * t2) * ys[lo + 1] + (t3 - t2) * h[lo] * m[lo + 1];
    };
  }

  // 先頭の線: 発走からの距離 s → 時刻。ラップの形を勝ちタイムの予想に合わせて伸び縮みさせる。
  function leaderCurve(distance, winTime, laps) {
    const segs = [], n = Math.ceil(distance / 200), first = distance - 200 * (n - 1);
    for (let i = 0; i < n; i++) segs.push(i === 0 ? first : 200);
    let times = laps && laps.length === n ? laps.slice() : null;
    if (!times) {   // ラップの形が無い・長さが合わない: 1ハロン目だけ遅い平らなラップ
      const base = winTime / distance * 200;
      times = segs.map((len, i) => base * len / 200 * (i === 0 ? 1.08 : 1));
    }
    const scale = winTime / times.reduce((a, b) => a + b, 0);
    const xs = [0], ys = [0];
    for (let i = 0; i < n; i++) { xs.push(xs[i] + segs[i]); ys.push(ys[i] + times[i] * scale); }
    // 発走直後の加速: 最初の区間の真ん中に、平均より遅い点を足す(止まった状態からの出だし)
    const firstMid = segs[0] / 2, firstAvg = (ys[1] - ys[0]) / segs[0];
    xs.splice(1, 0, firstMid); ys.splice(1, 0, firstMid * firstAvg * 1.18);
    return { s2t: pchip(xs, ys), knots: { xs, ys } };
  }

  // 芝は模型の距離選択と同じ内外区分。阪神3200mの最終周は内回り。
  const courses = {
    tokyo:    { turf:[1400,1600,1800,2000,2300,2400,2500,2600,3400], dirt:[1200,1300,1400,1600,2100,2400], straight:[525.9,501.6] },
    nakayama: { turf:[1200,1600,1800,2000,2200,2500,2600,3200,3600,4000], dirt:[1000,1200,1700,1800,2400,2500], straight:[310,308] },
    hanshin:  { turf:[1200,1400,1600,1800,2000,2200,2400,2600,3000,3200], dirt:[1200,1400,1800,2000,2600], straight:[356.5,352.7], outer:[1600,1800,2400,2600], outerStraight:473.6 },
    kyoto:    { turf:[1100,1200,1400,1600,1800,2000,2200,2400,3000,3200], dirt:[1000,1100,1200,1400,1800,1900,2600], straight:[328.4,329.1], outer:[1400,1600,1800,2200,2400,3000,3200], outerStraight:403.7 },
    chukyo:   { turf:[1200,1300,1400,1600,2000,2200,3000], dirt:[1200,1400,1800,1900,2500], straight:[412.5,410.7] },
    kokura:   { turf:[1000,1200,1700,1800,2000,2600], dirt:[1000,1700,2400], straight:[293,291.3] },
    fukushima:{ turf:[1000,1200,1700,1800,2000,2600], dirt:[1000,1150,1700,2400], straight:[292,295.7] },
    niigata:  { turf:[1200,1400,1600,1800,2000,2200,2400], dirt:[1200,1800,2500], straight:[358.7,353.9], outer:[1600,1800,2000], outerStraight:658.7 },
    hakodate: { turf:[1000,1200,1800,2000,2600], dirt:[1000,1700,2400], straight:[262.1,260.3] },
    sapporo:  { turf:[1000,1200,1500,1800,2000,2600], dirt:[1000,1700,2400], straight:[266.1,264.3] }
  };
  // 新潟の芝1000m(直線)は、外ラチへ寄せる動きをまだ入れていないので再生しない
  function supportsRace(venue, info) {
    const surface=info?.['芝ダ'], key=surface==='芝'?'turf':surface==='ダート'?'dirt':null;
    return !!key && !!courses[venue]?.[key]?.includes(Number(info['距離']));
  }
  // 芝の内回り・外回り(レース情報.csv の「内外」。トラックコードから、12/22)。模型で内外を選べる距離だけ返し、ほかは ''(距離の既定のまま)
  const SIDE_CHOICES = { kyoto: [1400, 1600, 2000], niigata: [2000] };
  function courseSide(venue, info) {
    const side = String(info?.['内外'] || '');
    return info?.['芝ダ'] === '芝' && (side === '内' || side === '外') && SIDE_CHOICES[venue]?.includes(Number(info['距離'])) ? side : '';
  }
  function savedPrediction(rid) {
    let pred;
    try { pred=JSON.parse(localStorage.getItem('keiba-viewer:mypred:'+rid)); }
    catch { return null; }
    if (!pred || typeof pred!=='object' || Array.isArray(pred) || (pred.race_id!=null && String(pred.race_id)!==rid)) return null;
    if (pred.top3!=null && !Array.isArray(pred.top3)) return null;
    return pred.horses || pred.pace || pred.top3 ? pred : null;
  }
  // その日の芝の仮柵(予想 CSV の「仮柵」A〜D)を、模型にあるコース設定に合わせて返す(12/22 セルフRv: 再現・走行距離がいつも A だった)。
  // ダート・列の無い日・模型に無い設定は模型の最初の設定(A)
  function raceSetting(data, info, preds = []) {
    const keys = Object.keys(data?.turf || {}).filter(k => /^[A-D]$/.test(k));
    const first = keys[0] || 'A';
    if (info?.['芝ダ'] !== '芝') return first;
    const want = String(info?.['仮柵'] || preds.find(r => r?.['仮柵'])?.['仮柵'] || '').trim();
    return keys.includes(want) ? want : first;
  }
  // setting: 芝のコース設定。京都は B〜D で直線が 5m 短い(公式 A 403.7m・B〜D 398.7m)
  // 模型のデータに仮柵ごとの直線(home_straight.turf_by_setting、札幌 B・C・函館 C)があればそれを使う(12/22 Codex Rv)
  function homeStraight(data, venue, surface, distance, setting = 'A') {
    const len = straightOf(data, venue, surface, distance), by = data?.home_straight?.turf_by_setting?.[setting];
    if (surface === '芝' && by && len === data.home_straight.turf_inner) return by;
    return venue === 'kyoto' && surface === '芝' && setting && setting !== 'A' ? len - 5 : len;
  }
  function straightOf(data, venue, surface, distance) {
    const course = data?.home_straight;
    if (course) {
      if (surface === 'ダート') return course.dirt;
      // 直線コース(新潟芝 1000m)はコーナーが無く、全部が直線(12/22 Codex Rv)
      const label = String(data.turf_course_by_distance?.[Number(distance)] || '');
      if (label === '直線') return Number(distance);
      // 途中で内外が切り替わる距離があるので、ゴール前(末尾)が外かで決める
      return label.endsWith('外') ? course.turf_outer : course.turf_inner;
    }
    const spec=courses[venue] || courses.nakayama;
    if(surface==='芝' && spec.outer?.includes(Number(distance)))return spec.outerStraight;
    return spec.straight[surface==='ダート'?1:0];
  }

  // 予想の列 → buildPlan の入力
  function fromCsv(info, preds, times, opts = {}) {
    const distance = num(info['距離']);
    const surface = info['芝ダ'];
    let winTime = num(info['勝ちタイムの予想']), approx = false;
    if (!winTime) { winTime = distance / avgSpeed(surface, distance); approx = true; }
    let laps = String(info['予想ラップ'] || info['ラップの形'] || '').split(',').map(num).filter(v => v != null);   // 予想ラップ(12/28)が無い日はいつもの形
    if (!laps.length || laps.length !== Math.ceil(distance / 200)) { laps = null; approx = true; }
    const paceText = String(preds[0] && preds[0]['ペース予想の目安'] || '');
    const pace = Object.keys(PACE_SPREAD).sort((a, b) => b.length - a.length).find(k => paceText.startsWith(k)) || '普通';
    const tmap = {};
    for (const r of times || []) tmap[String(num(r.umaban))] = r;
    const horses = preds.filter(r => num(r['平均_勝率']) != null).map(r => {
      const u = String(num(r.umaban)), t = tmap[u] || {};
      return {
        umaban: +u, name: r.horse_name || '',
        expectedRank: num(r['予想着順']), winProb: num(r['平均_勝率']),
        gap: num(t['予想秒差']), gapLo: num(t['秒差_下']), gapHi: num(t['秒差_上']),
        frontRank: num(r['前に行く順位']), style: r['脚質の予想'] || '',
      };
    });
    return Object.assign({ distance, surface, winTime, laps, pace, horses, approx }, opts);
  }

  // 確定結果 CSV と回顧 CSV → buildPlan の入力。これは表示用だけで、学習・評価側には渡さない。
  function resultTime(v) {
    const text = String(v == null ? '' : v).trim();
    if (!text) return null;
    const m = text.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
    return m ? (+m[1] || 0) * 60 + +m[2] : num(text);
  }
  function fromResult(info, preds, result, review, opts = {}) {
    const distance = num(info['距離']), surface = info['芝ダ'];
    const byNo = {}, predByNo = {};
    (result || []).forEach(r => { byNo[String(num(r['馬番'] ?? r.umaban))] = r; });
    (preds || []).forEach(r => { predByNo[String(num(r.umaban ?? r['馬番']))] = r; });
    const rows = Object.keys(byNo).map(k => byNo[k]), paceByNo = {};
    (opts.paceRows || []).forEach(r => { paceByNo[String(num(r['馬番']))] = r['先頭との差_秒']; });
    const starters = rows.filter(r => num(r['着順']) != null || resultTime(r['走破タイム']) != null);
    // 着順が空でタイムだけある馬(失格など)は、着順のある馬のあとにタイム順で並べる(12/22 セルフRv: NaN で並びが不安定だった)
    const rankKey = r => num(r['着順']) ?? 1000 + (resultTime(r['走破タイム']) ?? 0);
    const winner = starters.slice().sort((a, b) => rankKey(a) - rankKey(b) || num(a['馬番']) - num(b['馬番']))[0];
    const winnerTime = winner && resultTime(winner['走破タイム']);
    const reviewRow = Array.isArray(review) ? review.find(r => !r.race_id || r.race_id === info.race_id) || review[0] : review;
    let laps = String(reviewRow && reviewRow['ラップ'] || '').split(',').map(num).filter(v => v != null);
    let winTime = resultTime(reviewRow && reviewRow['勝ちタイム']) || winnerTime;
    let approx = false;
    if (!winTime) { winTime = distance / avgSpeed(surface, distance); approx = true; }
    if (laps.length !== Math.ceil(distance / 200)) { laps = null; approx = true; }
    const minGap = opts.minGap ?? DEFAULTS.minGap, ordered = starters.slice().sort((a, b) => rankKey(a) - rankKey(b) || num(a['馬番']) - num(b['馬番']));
    let previous = -Infinity;
    const finish = {};
    ordered.forEach((r, i) => {
      let gap = Math.max(0, (resultTime(r['走破タイム']) ?? winTime) - winTime);
      if (i && gap < previous + minGap) gap = previous + minGap;
      finish[+num(r['馬番'])] = { gap, order: i + 1 }; previous = gap;
    });
    const cornerCount = Math.max(0, ...starters.map(r => String(r['通過'] || '').split('-').filter(Boolean).length));
    const sHome = distance - (opts.homeStraight || DEFAULTS.homeStraight);
    const cornerS = Array.from({ length: cornerCount }, (_, i) => cornerCount === 1 ? sHome - 5 : Math.min(sHome - 5, distance * .30 + (sHome - 5 - distance * .30) * i / (cornerCount - 1)));
    const frontTime = r => { const t = resultTime(r['走破タイム']), l3 = resultTime(r['上がり3F']); return t != null && l3 != null ? t - l3 : null; };
    const fronts = starters.map(frontTime).filter(v => v != null);
    const lead600 = laps && laps.length > 3 ? laps.slice(0, -3).reduce((a, b) => a + b, 0) : fronts.length ? Math.min(...fronts) : null;   // ラップが無い日は、残り600m を一番早く通った馬
    const horses = rows.filter(r => {
      // 着順・走破タイム・通過が全部空なら取消・除外。人気だけある空行は競走中止として残す。
      return num(r['着順']) != null || resultTime(r['走破タイム']) != null || String(r['通過'] || '').trim() || String(r['人気'] || '').trim();
    }).map(r => {
      const u = +num(r['馬番']), p = predByNo[String(u)] || {}, pass = String(r['通過'] || '').split('-').map(num).filter(v => v != null);
      const stopped = num(r['着順']) == null && resultTime(r['走破タイム']) == null;
      if (stopped) finish[u] = { gap: (previous > 0 ? previous : 0) + 4, order: ordered.length + 1 };
      let points = pass.map((rank, i) => [cornerS[i], Math.max(0, rank - 1) * .17]);
      const front = frontTime(r);
      // 残り600m の差は、その地点で先頭にいた馬から(勝ち馬から測ると、前にいた馬が全部差0 になる)。残り650m より後ろの通過順位の目安は使わない(12/28)
      if (front != null && lead600 != null && distance > 600) points = points.filter(q => q[0] < distance - 650).concat([[distance - 600, Math.max(0, front - lead600)]]);
      // 各馬のペースの CSV(ml/pace_est.py)に 1F ごとの先頭との差があれば、通過順位の目安の代わりに使う(12/28)
      const own = stopped ? [] : String(paceByNo[String(u)] || '').split(',').map(num);
      const useOwn = own.length === Math.ceil(distance / 200) && own.every(v => v != null);
      if (useOwn) points = own.slice(0, -1).map((v, i) => [distance - 200 * (own.length - 1 - i), Math.max(0, v)]);
      // 通過順位の差(順位 × 0.17秒)は目安なので、残り600m(上がり3F から出した実際の差)やゴールの差と食い違うことがある。
      // 短い距離で差を大きく詰める線になると、その区間だけ馬が飛ぶように進む(12/13 中山12R の3角)。
      // 先頭との差を詰める速さを 1m あたり maxGain 秒までにし、後ろ(信頼できる地点)から前の地点の差を抑える。
      //   ペースの CSV の差は区間ごとの速さを確かめて作ってあるので、時刻が戻らないための上限だけにする
      const maxGain = useOwn ? 0.015 : DEFAULTS.maxGain, ends = points.concat([[distance, finish[u]?.gap ?? 0]]).sort((x, y) => x[0] - y[0]);
      for (let i = ends.length - 2; i >= 0; i--) ends[i][1] = Math.min(ends[i][1], ends[i + 1][1] + maxGain * (ends[i + 1][0] - ends[i][0]));
      return { umaban: u, name: r['馬名'] || p.horse_name || '', expectedRank: num(r['着順']) ?? 999, frontRank: pass[0] ?? 999,
        style: r['脚質'] || p['脚質の予想'] || '', gapPoints: points, corners: pass.slice(-2), status: stopped ? '中止' : '' };
    });
    return Object.assign({ distance, surface, winTime, laps, pace: '普通', horses, finish, approx, resultMode: true }, opts);
  }

  // ゴールの順と差を決める。着順は予想着順(期待値)の小さい順、差は予想秒差を小さい順に並べ替えて割り当てる。
  function finishGaps(horses, minGap) {
    const order = horses.slice().sort((a, b) => (a.expectedRank ?? 99) - (b.expectedRank ?? 99) || a.umaban - b.umaban);
    const gaps = horses.map(h => h.gap).filter(v => v != null).sort((a, b) => a - b);
    const out = {};
    let prev = -Infinity;
    order.forEach((h, i) => {
      let g = gaps.length ? (gaps[Math.min(i, gaps.length - 1)] - gaps[0]) : i * 0.15;
      if (i === 0) g = 0;
      if (g < prev + minGap) g = prev + minGap;
      out[h.umaban] = { gap: +g.toFixed(4), order: i + 1 };
      prev = g;
    });
    return out;
  }

  const isCloser = style => style === '差' || style === '追込';

  // 直線で前が詰まると、ゴールが予定より遅れて着順まで変わることがある。中盤で差が縮む隊列(12/28)では起きやすいので、
  // 遅れが lateLimit 秒を超えたら、進路を決めて外へ広がり始める地点を4角の中へ早めて計算し直し、一番よいものを使う
  const RETRY = [{ laneLead: 150, laneSpeed: 1.5 }, { laneLead: 250, laneSpeed: 1.5 }, { laneLead: 250, laneSpeed: 1.5, cutClear: 3.5, catchUp: 3 }];
  const lateLimit = 0.1;
  // 遅れが lateLimit を超えた分(秒)+ 予定の着順が入れ替わった数 + 直線で寄られて待たされた数。0 なら計算し直さない
  const trouble = plan => {
    const run = plan.horses.filter(h => h.status !== '中止').sort((a, b) => a.order - b.order);
    if (!run.length) return 0;
    const t0 = Math.min(...plan.horses.map(h => h.planTime - h.finishGap));
    const swaps = run.filter((h, i) => i && h.finishTime < run[i - 1].finishTime - 1e-9).length;
    return plan.stats.impeded + swaps + Math.max(0, ...run.map(h => h.finishTime - t0 - h.finishGap - lateLimit));
  };
  function buildPlan(input) {
    // 設定は仕掛けの強さを入れない走りで選ぶ(強さを変えただけで別の設定になり、ゴール順が変わるのを防ぐ)
    const relative = input.horses.some(h => h.push?.relative);
    let use = input, best = simulate(input, 0), bad = (input.homeStraight || DEFAULTS.homeStraight) >= input.distance ? 0 : trouble(best);   // 直線コースは対象外
    for (const r of RETRY) {
      if (!bad) break;
      const next = { ...input, params: { ...r, ...(input.params || {}) } }, plan = simulate(next, 0), v = trouble(plan);
      if (v < bad - 1e-9) { use = next; best = plan; bad = v; }
    }
    return relative ? planOnce(use) : best;
  }

  function planOnce(input) {
    if (!input.horses.some(h => h.push?.relative)) return simulate(input, 0);
    // 目標の着差が同じでも、直線で前が詰まると実際のゴールが遅れることがある。
    // 仕掛け以外の条件をそろえ、全馬のゴール時刻を保てる範囲で強さの差を反映する。
    const base = simulate(input, 0);
    for (const scale of [1, 0.5, 0.25]) {
      const plan = simulate(input, scale);
      if (plan.horses.every((h, i) => Math.abs(h.finishTime - base.horses[i].finishTime) < 1e-8)) return plan;
    }
    return base;
  }

  function simulate(input, relativeScale) {
    const useRoute = (input.params || {}).route ?? DEFAULTS.route;
    const route = useRoute && input.surface === '芝' && (input.homeStraight || (input.params || {}).homeStraight || DEFAULTS.homeStraight) < input.distance ? { ...DEFAULTS.routeModel, ...(useRoute === true ? {} : useRoute) } : null;   // 測ったのは芝だけ(コーナーの無い直線コースは別の式)
    const p = Object.assign({}, DEFAULTS, route ? route.sim : {}, input.params || {});
    const D = input.distance, n = input.horses.length;
    const homeStraight = input.homeStraight || p.homeStraight;
    const lead = leaderCurve(D, input.winTime, input.laps);
    const fin = input.finish || finishGaps(input.horses, p.minGap);
    const spread = p.spread16 * Math.max(n - 1, 1) / 15 * (PACE_SPREAD[input.pace] || 1);
    // 前に行く順位を 1..n の並びに直す(同順位・欠損は予想着順で並べる)
    const byFront = input.horses.slice().sort((a, b) => (a.frontRank ?? 99) - (b.frontRank ?? 99) || (a.expectedRank ?? 99) - (b.expectedRank ?? 99));
    const frontPos = {}; byFront.forEach((h, i) => { frontPos[h.umaban] = i; });
    // 直線コース(直線の長さ ≧ 距離)にはコーナーが無い。c1〜c4 は隊列の変わり目の目安として、序盤のあと〜中ほどに置く。
    const straightRace = homeStraight >= D;
    const sEarly = Math.min(p.earlyDist, D * 0.2),
      sTurn = straightRace ? Math.max(sEarly + 50, D * 0.45) : Math.max(sEarly + 50, D - homeStraight - p.turnStart),
      sHome = straightRace ? Math.max(sTurn + 50, D * 0.6) : D - homeStraight;
    const sAt = { start: sEarly, c1: sEarly + (sTurn - sEarly) / 3, c2: sEarly + (sTurn - sEarly) * 2 / 3, c3: sTurn, c4: sHome, home: D - Math.min(200, homeStraight / 2) };

    const shapes = !straightRace && !input.resultMode && p.gapShape && (p.gapShape[input.surface] || p.gapShape['芝']);
    const shape = shapes ? shapes[Object.keys(shapes).map(Number).sort((a, b) => a - b).find(v => D <= v) ?? Math.max(...Object.keys(shapes).map(Number))] : null;
    const earlyGap = h => spread * Math.pow(Math.max(n - 1, 1) / 15, p.fieldPower - 1) * Math.pow(frontPos[h.umaban] / Math.max(n - 1, 1), 0.9);
    const shapeGap = (h, at) => shape[at][0] * earlyGap(h) + shape[at][1] * fin[h.umaban].gap;
    // 「自分の予想」の通過順位: 前の形なら前の式。ほかは、書いた馬をその番手に入れ、書いていない馬はモデルの順のまま残りの番手に詰めて、
    //   番手ごとのモデルの差を割り当てる(押し出された馬もその地点だけ動く)
    const pathGap = q => spread * Math.pow(Math.min(q.n - 1, n - 1) / Math.max(n - 1, 1), 0.9), moved = {};
    if (shape) for (const at of new Set(input.horses.flatMap(h => (h.path || []).map(q => q.at)))) {
      const model = input.horses.map(h => ({ u: h.umaban, g: shapeGap(h, at), n: (h.path || []).find(q => q.at === at)?.n }))
        .sort((a, b) => a.g - b.g || frontPos[a.u] - frontPos[b.u]), gaps = model.map(x => x.g), slot = new Array(n).fill(null);
      for (const x of model.filter(x => x.n != null).sort((a, b) => a.n - b.n)) {
        let i = Math.max(0, Math.min(n, Math.round(x.n)) - 1);
        while (i < n && slot[i]) i++;
        if (i >= n) i = slot.lastIndexOf(null);
        slot[i] = x;
      }
      const rest = model.filter(x => x.n == null);
      slot.forEach((x, i) => { const y = x || rest.shift(); if (x || y.g !== gaps[i]) (moved[y.u] ??= []).push([sAt[at], gaps[i]]); });
    }
    const horses = input.horses.map(h => {
      const rank = frontPos[h.umaban] / Math.max(n - 1, 1);
      const gEarly = spread * Math.pow(rank, 0.9);
      const gEnd = fin[h.umaban].gap;
      // 道中は序盤の差をほぼ保ち(4角の手前で少し詰まる)、直線の入口から差が決まっていく
      const gTurn = gEarly * 0.85 + gEnd * 0.15;
      const gHome = gEarly * 0.55 + gEnd * 0.45;
      let xs = [0, sEarly, sTurn, sHome, D], ys = [0, gEarly, gTurn, gHome, gEnd];
      if (shape) {
        const at = Object.keys(shape).filter(k => k !== 'home' || sAt.home > sHome + 1);
        xs = [0, ...at.map(k => sAt[k]), D]; ys = [0, ...at.map(k => shapeGap(h, k)), gEnd];
      }
      const relative = h.push?.relative;
      if (h.gapPoints && h.gapPoints.length) {
        const knots = h.gapPoints.concat([[D, gEnd]]).filter(x => x[0] > 0 && x[0] < D || x[0] === D).sort((a, b) => a[0] - b[0]);
        xs = [0]; ys = [0];
        for (const point of knots) { if (point[0] > xs[xs.length - 1]) { xs.push(point[0]); ys.push(point[1]); } }
        if (xs[xs.length - 1] < D) { xs.push(D); ys.push(gEnd); }
      } else {
        // 「自分の予想」(mypred_sim.js)の通過順位・仕掛け・内外。指定が無い馬は上の線のまま。
        //   通過順位は、書いた地点だけを差し替え・追加する(空欄の地点はモデルの線のまま)。地点の距離はコースの形によらない近似。
        let knots = xs.map((x, i) => [x, ys[i]]);
        const put = (x, g) => { knots = knots.filter(k => k[0] === 0 || k[0] === D || Math.abs(k[0] - x) >= 1); if (x > 0 && x < D - 1) knots.push([x, g]); knots.sort((a, b) => a[0] - b[0]); };
        if (shape) for (const [x, g] of moved[h.umaban] || []) put(x, g); else for (const q of h.path || []) put(sAt[q.at], pathGap(q));
        if (h.push && !relative) {   // 手入力の仕掛け: その地点から先を、強さ(1〜5)に応じてゴールの差へ早めに近づける
          const from = Math.min(sAt[h.push.at], D - 4), mid = (from + D) / 2, line = pchip(knots.map(k => k[0]), knots.map(k => k[1]));
          for (const x of [from, mid]) if (!knots.some(k => Math.abs(k[0] - x) < 1)) put(x, line(x));
          knots = knots.map(([x, g]) => [x, x > from + 1 && x < D ? g + (gEnd - g) * h.push.level * 0.15 : g]);
        }
        // 差の詰め方が急すぎると「距離 → 時刻」が戻ってしまう(短い距離で地点が近いとき)ので、1m あたり 0.015 秒までにする
        if (h.path || moved[h.umaban] || (h.push && !relative)) for (let i = knots.length - 2; i > 0; i--) knots[i] = [knots[i][0], Math.min(knots[i][1], knots[i + 1][1] + 0.015 * (knots[i + 1][0] - knots[i][0]))];
        xs = knots.map(k => k[0]); ys = knots.map(k => k[1]);
      }
      const lanes = h.lanes && h.lanes.map(q => [sAt[q.at], q.off, q.spread]);
      const baseGap = pchip(xs, ys);
      let gap = baseGap;
      if (relative && relativeScale) {
        // 4角から残り10mまで滑らかに前後させ、ゴール時刻の補間区間は元の線に戻す。
        // 1段階で最大0.15秒。短い直線では補正の傾きを最大0.004秒/mに抑える。
        const from = sAt[h.push.at], length = D - 10 - from;
        const shift = relativeScale * h.push.level * Math.min(0.15, 0.002 * length / Math.PI);
        gap = s => s <= from || s >= D - 10 ? baseGap(s)
          : baseGap(s) - shift * Math.sin(Math.PI * (s - from) / length) ** 2;
      }
      return { umaban: h.umaban, corners: h.corners, name: h.name, style: h.style, status: h.status || '', order: fin[h.umaban].order, finishGap: gEnd, gap, lanes };
    });

    // 各馬の時刻 → s。t = 先頭の時刻(s) + 差(s) を s について解く(右辺は s について増加)。
    const timeOf = (h, s) => lead.s2t(s) + h.gap(s);
    const finishTime = h => timeOf(h, D);
    const tEnd = Math.max(...horses.map(finishTime)) + p.runOut;
    const steps = Math.ceil(tEnd / p.dt) + 1, times = [];
    for (let k = 0; k < steps; k++) times.push(+(k * p.dt).toFixed(6));
    const sOf = h => {
      const out = new Float64Array(steps), tFin = finishTime(h), vFin = 1 / ((timeOf(h, D) - timeOf(h, D - 1)));
      let lo = 0;
      for (let k = 0; k < steps; k++) {
        const t = times[k];
        if (t >= tFin) { // ゴール後はゆっくり減速しながら進む
          const u = t - tFin; out[k] = D + vFin * (u - u * u / (4 * p.runOut)); continue;
        }
        let a = lo, b = D;
        for (let it = 0; it < 50; it++) { const m = (a + b) / 2; if (timeOf(h, m) < t) a = m; else b = m; }
        out[k] = lo = Math.max(0, (a + b) / 2);
      }
      return out;
    };
    horses.forEach(h => { h.s = sOf(h); h.finishTime = h.planTime = finishTime(h); });

    // 横の位置: 刻みごとに、目標の位置へ動き(横の速さに上限)、前後に重なる馬とは体が重ならないよう外へ押し出す。
    const gateLat = h => p.railGap + (h.umaban - 1) * p.stallWidth;
    const lat = horses.map(h => { const a = new Float64Array(steps); a[0] = gateLat(h); return a; });
    const maxMove = p.lateralSpeed * p.dt, maxPush = p.escapeSpeed * p.dt, stats = { escapes: 0, squeezed: 0, blocked: 0, impeded: 0, maxLateralSpeed: 0, maxDelay: 0 };
    // 縦の位置は予想どおりの値(planS)を目標にし、前が詰まったら待つ(actual)。遅れた分は catchUp(m/秒)まで速く走って取り戻す。
    const planS = horses.map(h => h.s), act = horses.map(h => { const a = new Float64Array(steps); a[0] = h.s[0]; return a; });
    // 直線の進路(斜行しないため): 各馬が直線入口の直前(sLane)に着いた刻みで決める。
    //   そこからゴールまでに予想どおりの走り(planS)で抜く・抜かれる、または前後が bodyLength + clashMargin より近づく馬
    //   (ぶつかる馬)・今すぐ近くにいる馬と、横に laneGap + laneSpare 以上離れた、今の位置に一番近い進路にする。ぶつかる馬の位置は、進路が決まっていれば
    //   その進路、まだなら今の位置。ぶつかる馬がいなければ今の位置のまま(差し・追込は外へ持ち出す幅より内には入れない)。
    const lane = new Array(n).fill(null);
    // 映像の測定に合わせた進路(params.route): 各馬の直線の入口での内ラチからの距離の目標。使わないときは null
    const rm = n > 1 ? route : null, routeLat = new Array(n).fill(null);
    // 内から u 割目の位置(内ラチから)と、そこへ寄せていく割合(直線の入口の lead 手前で 0 → 入口で 1)
    const spreadLat = u => Math.max(p.railGap + p.railSpare, rm.base + (rm.width + rm.perHorse * n) * u), ramp = s => Math.max(0, Math.min(1, (s - sHome + rm.lead) / rm.lead));
    // 自分の予想の 中・外 の、内ラチ沿いの基準からの距離: spread(馬群の中の割合)があれば、馬群の広がりに合わせて外へ広げる(道中・ダート・直線コースは off のまま)
    const laneOff = (off, spread, s) => rm && spread != null ? off + Math.max(0, spreadLat(spread) - p.railGap - p.railSpare - off) * ramp(s) : off;
    if (rm) {
      // 4角・3角の前後: 結果の再現は実際の通過順位、予想は隊列の差の順。同じ順位は同じ値
      const scale = key => { const v = horses.map((h, i) => key(i)); return v.map(x => 1 - 2 * (v.filter(y => y < x - 1e-9).length + (v.filter(y => Math.abs(y - x) <= 1e-9).length - 1) / 2) / (n - 1)); };
      const passed = k => horses.every(h => (h.corners || []).length > k || h.status === '中止') ? i => horses[i].corners?.at(-1 - k) ?? 99 : null;
      const front = scale(passed(0) || (i => horses[i].gap(sHome))), before = scale(passed(1) || (i => horses[i].gap(passed(0) ? sHome : sTurn))), gate = scale(i => horses[i].umaban);
      const sure = passed(0) ? 1 : rm.unsure;   // 予想の隊列は外れるので、前後の重みを弱める(馬番は発走前に決まっている)
      const score = horses.map((h, i) => sure * (rm.front * front[i] + rm.front2 * front[i] ** 2 + rm.gain * (passed(1) || !passed(0) ? front[i] - before[i] : 0)) + rm.lane * gate[i]);
      const slot = k => Math.max(p.railGap + p.railSpare, rm.base + (rm.width + rm.perHorse * n) * (k + 0.5) / n), order = horses.map((h, i) => i).sort((a, b) => score[b] - score[a] || horses[a].umaban - horses[b].umaban);
      // 自分の予想で内外を書いた馬は、書いた位置に一番近い順番に入れ、ほかの馬をその前後に割り振る(ほかの馬が広がって、書いた馬を外へ押し出さないように)
      const mine = i => { const q = horses[i].lanes || []; const z = q.filter(z => z[0] <= sHome + 1e-6).pop() || q[0]; return z && laneOff(z[1], z[2], sHome); };
      const seat = order.filter(i => mine(i) == null), nearest = off => { let b = 0; for (let k = 1; k < n; k++) if (Math.abs(slot(k) - p.railGap - p.railSpare - off) < Math.abs(slot(b) - p.railGap - p.railSpare - off) - 1e-9) b = k; return b; };
      order.filter(i => mine(i) != null).sort((a, b) => mine(a) - mine(b)).forEach((i, k) => seat.splice(Math.max(k, nearest(mine(i))), 0, i));
      seat.forEach((i, k) => { routeLat[i] = slot(k); });
    }
    const clash = (i, j, k0) => {
      let sign = 0;
      for (let k = k0; k < steps; k++) {
        if (planS[i][k] >= D && planS[j][k] >= D) break;
        const d = planS[i][k] - planS[j][k];
        if (Math.abs(d) < p.bodyLength + p.clashMargin) return true;
        if (sign && Math.sign(d) !== sign) return true;
        sign = Math.sign(d);
      }
      return false;
    };
    let laneRank = 0;
    const assignLanes = (k, cur) => {
      for (const x of cur.slice().sort((a, b) => b.s - a.s)) {
        if (lane[x.i] != null || x.s < sLane) continue;
        const h = horses[x.i], [a, b] = p.closerSwing, gap = p.laneGap + p.laneSpare;
        let c = rm ? routeLat[x.i] : Math.max(x.prev, p.railGap + p.railSpare + (isCloser(h.style) ? a + (b - a) * laneRank / Math.max(n - 1, 1) : 0));
        const near = q => Math.abs(q.s - x.s) < p.bodyLength + p.lookMargin;   // 今すぐ近くにいる馬(進路へ寄る途中でぶつかる)
        const refs = cur.filter(q => q !== x && (clash(x.i, q.i, k) || near(q))).flatMap(q => lane[q.i] != null && !near(q) ? [lane[q.i]] : lane[q.i] != null ? [lane[q.i], q.prev] : [q.prev]);
        // 横に並ぶ馬(前後が bodyLength + clashMargin 未満)とは、内外の順を入れ替える進路を取らない(横切ると押し出しが起きる)
        const beside = cur.filter(q => q !== x && Math.abs(q.s - x.s) < p.bodyLength + p.clashMargin && Math.abs(q.prev - x.prev) > 1e-9);
        const keepsOrder = v => beside.every(q => Math.sign(v - (lane[q.i] ?? q.prev)) === Math.sign(x.prev - q.prev) && Math.sign(v - q.prev) === Math.sign(x.prev - q.prev));
        const free = (v, g = gap) => v >= p.railGap + p.railSpare - 1e-9 &&   // 直線の進路もラチとの最低距離を保つ
           !refs.some(o => Math.abs(o - v) < g);
        // 空いた進路のうち「今の位置からの横の距離 + 途中で横切る近くの馬の数 × laneCross」が一番小さいもの
        // (馬群を横切る進路には着けないため)。内外の順を保てる進路が無ければ順は問わない
        const crowd = cur.filter(q => q !== x && Math.abs(q.s - x.s) < p.crossWindow);
        const cost = v => Math.abs(v - c) + p.laneCross * crowd.filter(q => (q.prev - c) * (q.prev - v) < 0).length;
        let best = null;
        // 1. 間隔を取り内外の順も保つ 2. 間隔を hardGap まで詰めて順を保つ 3. 順は問わない
        for (const [strict, g] of [[true, gap], [true, p.hardGap], [false, gap]]) {
          if (best != null) break;
          let bc = Infinity;
          for (let st = -400; st <= 400; st++) {
            const v = c + st * 0.1;
            if ((st < 0 && !p.laneInward) || !free(v, g) || (strict && !keepsOrder(v))) continue;
            const cv = cost(v) + (st < 0 ? 1e-6 : 0);   // 同じなら外
            if (cv < bc) { bc = cv; best = v; }
          }
        }
        lane[x.i] = best ?? c; laneRank++;
      }
    };
    const sLane = Math.max(sEarly, sHome - p.laneLead);
    for (let k = 1; k < steps; k++) {
      // 1) 各馬の目標の横位置を決める(ほかの馬は1刻み前の位置で見る)
      const cur = horses.map((h, i) => {
        const vPlan = planS[i][k] - planS[i][k - 1], sc = Math.min(planS[i][k], act[i][k - 1] + vPlan + p.catchUp * p.dt);
        return { i, s: sc, sPrev: act[i][k - 1], v: (sc - act[i][k - 1]) / p.dt, vp: vPlan / p.dt, prev: lat[i][k - 1] };   // vp: 予想どおりの速さ
      });
      assignLanes(k, cur);
      for (const x of cur) {
        const h = horses[x.i], s = x.s;
        const inner = s < sHome ? p.railGap + p.railSpare : p.railGap;   // 道中も内ラチとの距離を確保する
        // 自分の予想の内外: 書いた地点の laneAhead(m)手前から寄せる。それより前はモデルのまま
        const mineLane = h.lanes && h.lanes.filter(q => q[0] - p.laneAhead <= s).pop(), off = mineLane ? laneOff(mineLane[1], mineLane[2], s) : 0;
        let want = mineLane ? p.railGap + p.railSpare + off : inner;   // 書いた内外の基準は、直線でも道中と同じ
        if (s < sEarly) { const to = want; want = Math.max(to, gateLat(h) * (1 - s / sEarly) + to * (s / sEarly)); } // ゲートから内へ寄っていく
        if (rm && !mineLane && s > sHome - rm.lead) want = Math.max(want, inner + (routeLat[x.i] - inner) * ramp(s));   // 映像に合わせた進路: 4角の手前から少しずつ寄せる
        if (lane[x.i] != null && s < D && !(mineLane && mineLane[0] >= sLane)) want = lane[x.i];   // 4角から直線の進路へ(差し・追込は外へ持ち出す)。3角より先の内外を書いた馬はそれを優先
        // 前の馬に追いつきそうなら、早めに(速さの差 × 先読みの秒数ぶん手前から)空いている所へ出る
        const blocked = c => cur.some(q => {
          if (q === x) return false;
          const ahead = q.s - s, reach = p.bodyLength + p.lookMargin + Math.max(0, x.v - q.v) * p.lookAhead;
          return ahead > -p.bodyLength && ahead < reach && Math.abs(q.prev - c) < p.laneGap;
        });
        // 最後の直線では斜行しない: 横に並ぶ馬・cutClear より近い後ろの馬の方へは、その馬の進路(laneGap の幅)に入る・横切る動きをしない。
        //   ふさがれた馬は横に出られず、前の馬の後ろで待つ(下の 3)。離れる方向への動きはしてよい。
        const inStraight = s >= sHome && x.sPrev < D;
        const cuts = c => inStraight && cur.some(q => {
          if (q === x) return false;
          // 前後の差は、今の刻み(待つ前)と1刻み前のどちらかで範囲に入れば近いとみる(待つと差が変わるため)
          const l1 = s - q.s, l0 = x.sPrev - q.sPrev, side = Math.sign(q.prev - x.prev), mv = c - x.prev;
          const clear = p.cutClear + Math.max(0, Math.max(q.v, q.vp) - x.v) * p.lookAhead;   // 後ろの馬が速く迫ってくるほど広く見る(寄ったあとで追いつかれて待たせない)
          if (!(Math.max(l0, l1) > -p.bodyLength && Math.min(l0, l1) < clear) || side === 0 || Math.sign(mv) !== side) return false;
          // 前後に重ならず(bodyLength 以上前)、後ろの馬が自分より遅ければ、前に入っても進路はふさがない
          if (Math.min(l0, l1) >= p.bodyLength + p.slowClear && Math.max(q.v, q.vp) < x.v - p.cutSpeed) return false;   // 待たされて遅いだけの馬は「遅い」とみない
          return Math.abs(c - q.prev) < p.laneGap + maxMove || Math.sign(q.prev - c) !== side;   // 相手も1刻みで寄ってくる分の余裕
        });
        let best = null;
        for (let step = 0; step <= 200 && best == null; step++)   // 目標から外へ・内へ交互に探す(外を先に)
          for (const c of [want + step * 0.1, want - step * 0.1]) if (c >= inner - 1e-9 && !blocked(c) && !cuts(c)) { best = c; break; }
        if (best == null) best = x.prev;
        const mm = s > sLane && s < sHome ? Math.max(maxMove, p.laneSpeed * p.dt) : maxMove;
        x.proposed = Math.max(Math.min(inner, x.prev + mm), Math.max(x.prev - mm, Math.min(x.prev + mm, best)));   // 内ラチ側に入りすぎていれば横の速さの上限で外へ
      }
      // 2) 体が重ならないように横へ押し出す: 1刻み前の内外の順(内から)に確定し、前後に重なる内側の馬から hardGap 以上外に置く。
      //    内外の順を保つので、並んでいる馬がすり抜けて入れ替わることはない。押されるのは外側の馬だけで、押される速さには上限(escapeSpeed)。
      const order = cur.slice().sort((a, b) => a.prev - b.prev || horses[a.i].umaban - horses[b.i].umaban), done = [];
      //    最後の直線では外へ押し出さない(押された馬が外の馬の進路に入るため)。重なる分は後ろの馬が待つ(下の 3)。
      for (const x of order) {
        let lo = x.proposed;
        for (const y of done) if (Math.abs(y.s - x.s) < p.bodyLength) lo = Math.max(lo, y.final + p.hardGap);
        const push = x.s >= sHome && x.sPrev < D ? 0 : maxPush;
        x.final = Math.min(lo, x.prev + Math.max(push, x.proposed - x.prev));
        done.push(x);
      }
      // 3) それでも前後に重なる(横に逃げきれない)馬は、前の馬の後ろで待つ(縦の位置を下げる。後ろには下がらない)
      const front = [];
      for (const x of cur.slice().sort((a, b) => b.s - a.s)) {
        for (let again = true, guard = 0; again && guard < 50; guard++) {   // 下げた先でまた別の馬と重ならなくなるまで
          again = false;
          for (const y of front) if (Math.abs(y.final - x.final) < p.hardGap - 1e-9 && Math.abs(x.s - y.s) < p.bodyLength - 1e-9) {
            const held = y.s - p.bodyLength;
            if (held < x.sPrev - 1e-9) { stats.squeezed++; continue; }
            x.s = held; stats.blocked++; again = true;
            // 走行妨害(JRA の審議の考え方): 直線で、1秒前には自分の進路にいなかった前の馬が(自分が動いたのではなく)寄ってきたために待たされた
            if (x.s >= sHome && x.sPrev < D && y.sPrev < D && k >= 5 && Math.abs(lat[y.i][k - 5] - lat[x.i][k - 5]) >= p.hardGap && Math.abs(lat[y.i][k - 5] - y.final) > Math.abs(lat[x.i][k - 5] - x.final)) stats.impeded++;
          }
        }
        front.push(x);
      }
      // 4) 最後の直線で、2)・3) を経た確定の位置で見て斜行になった横の動きは、その刻みだけ取り消す
      //    (目標を決めた 1) は1刻み前の位置で見ているため、確定の位置で見直す)
      for (const x of cur) {
        if (x.s < sHome || x.sPrev >= D) continue;
        for (const q of cur) {
          if (q === x) continue;
          const ahead = x.s - q.s;
          const vx = (x.s - x.sPrev) / p.dt, vq = Math.max((q.s - q.sPrev) / p.dt, q.vp);
          if (!(ahead > -p.bodyLength && ahead < p.cutClear + Math.max(0, vq - vx) * p.lookAhead) ||
              (ahead >= p.bodyLength + p.slowClear && vq < vx - p.cutSpeed)) continue;
          const d0 = Math.abs(x.prev - q.prev), d1 = Math.abs(x.final - q.final), move = x.final - x.prev;
          if (Math.abs(move) > 1e-9 && d1 < p.laneGap - 1e-6 && d1 < d0 - 1e-6 &&
              Math.sign(q.prev - x.prev) === Math.sign(move)) {
            x.final = x.prev;
            break;
          }
        }
      }
      for (const x of cur) {
        const jump = Math.abs(x.final - x.prev) / p.dt;
        if (jump > p.lateralSpeed + 1e-9) stats.escapes++;
        stats.maxLateralSpeed = Math.max(stats.maxLateralSpeed, jump);
        lat[x.i][k] = x.final;
        act[x.i][k] = x.s;
        stats.maxDelay = Math.max(stats.maxDelay, planS[x.i][k] - x.s);
      }
    }
    // 待った馬はゴールの時刻が予想より遅れる。実際に走った位置からゴールの時刻を出し直す。
    horses.forEach((h, i) => {
      h.s = act[i];
      const k = h.s.findIndex(v => v >= D);
      h.reached = k > 0;   // ゴールまで走ったか(大差の馬はゴール後の減速で最後の刻みがゴール手前に戻ることがある。12/21 Codex Rv)
      if (k > 0) h.finishTime = times[k - 1] + (D - h.s[k - 1]) / Math.max(h.s[k] - h.s[k - 1], 1e-9) * p.dt;
    });
    // 芝の傷んだ内を避ける(homeRail): 4角(直線の turnStart 手前)から直線の入口までに、全馬を同じ量だけ外へずらす。
    //   近くの馬どうしのずれの差は小さい(2.6m 前後で数 cm)ので、ぶつかりも待ちも増えず、時刻・着順は変わらない(U77、12/21 Codex Rv)
    //   ただし傷んだ内を通る馬もいる(ユーザー 12/21): 外を回すと時刻・着順と辻褄が合わない上位の馬は、ずらさずに内を通す(pickInsideWorn)。
    //   内に残すと、4角でその馬より内にいた馬が外へずれる途中で重なる・すり抜けることがあるので、ずらしたあとの全区間で
    //   前後に重なる馬との内外の順が入れ替わる・hardGap(元がそれより近ければ元の間隔)より近づく馬は、内に残さない(12/21 Codex Rv【重大】)
    const wear = Math.max(0, (p.homeRail ?? p.railGap) - p.railGap), insideWorn = [];
    if (wear > 0) {
      const t0 = sHome - p.turnStart, ramp = v => Math.min(1, Math.max(0, (v - t0) / p.turnStart));
      const latHome = i => {   // 直線の入口(sHome)の内外を、そこを挟む 2 つの刻みから線形に補間する(12/21 Codex Rv)
        const sv = horses[i].s, k = sv.findIndex(v => v >= sHome);
        if (k <= 0) return null;
        return lat[i][k - 1] + (lat[i][k] - lat[i][k - 1]) * (sHome - sv[k - 1]) / Math.max(sv[k] - sv[k - 1], 1e-9);
      };
      // 競走中止の馬・ゴールまで走っていない馬は、候補にも比べる相手にもしない(12/21 Codex Rv)
      const cands = horses.map((h, i) => ({ i, order: h.order, finishTime: h.finishTime,
        latHome: h.status !== '中止' && h.reached && Number.isFinite(h.finishTime) ? latHome(i) : null })).filter(c => c.latHome != null);
      const keep = new Set(pickInsideWorn(cands, { ...p, distance: D }).map(c => c.i));
      const moved = (i, k) => lat[i][k] + (keep.has(i) ? 0 : wear * ramp(horses[i].s[k]));
      // 刻み(dt)の間は、前後の差・元の内外の差・ずらしたあとの内外の差がどれも線形に動く。前後に重なる区間(|前後の差| < bodyLength)の
      // 両端と、その中で内外の差が 0・±hardGap になる点(判定の式が折れる点)とその間の中点を見れば、間の接近も見逃さない(12/21 Codex Rv 3 回目)
      const roots = (a0, a1, v) => (a1 === a0 ? [] : [(v - a0) / (a1 - a0)]);
      const unsafe = i => {
        for (let k = 0; k < steps - 1; k++) {
          for (let j = 0; j < horses.length; j++) {
            if (j === i) continue;
            const d0 = horses[i].s[k] - horses[j].s[k], d1 = horses[i].s[k + 1] - horses[j].s[k + 1];
            if ((d0 >= p.bodyLength && d1 >= p.bodyLength) || (d0 <= -p.bodyLength && d1 <= -p.bodyLength)) continue;   // この刻みの間は前後に重ならない(12/21 Codex Rv 4 回目、速さのため)
            if (keep.has(j) || (moved(j, k) === lat[j][k] && moved(j, k + 1) === lat[j][k + 1])) continue;          // 相手もずらさない間は、元のまま(元の動きの確かめは済み)
            const b0 = lat[i][k] - lat[j][k], b1 = lat[i][k + 1] - lat[j][k + 1];
            const m0 = moved(i, k) - moved(j, k), m1 = moved(i, k + 1) - moved(j, k + 1);
            const inside = u => Math.abs(d0 + (d1 - d0) * u) < p.bodyLength;
            let us = [0, 1, ...roots(d0, d1, p.bodyLength), ...roots(d0, d1, -p.bodyLength)];
            for (const v of [0, p.hardGap, -p.hardGap]) us.push(...roots(b0, b1, v), ...roots(m0, m1, v));
            us = us.filter(u => u >= 0 && u <= 1).sort((x, y) => x - y);
            const pts = us.flatMap((u, n) => n ? [(us[n - 1] + u) / 2, u] : [u]);
            for (const u of pts) {
              if (!inside(u) && !inside(Math.min(1, u + 1e-9)) && !inside(Math.max(0, u - 1e-9))) continue;
              const before = b0 + (b1 - b0) * u, after = m0 + (m1 - m0) * u;
              if (before * after < -1e-12 || Math.abs(after) < Math.min(p.hardGap, Math.abs(before)) - 1e-9) return true;
            }
          }
        }
        return false;
      };
      for (let again = true; again;) { again = false; for (const i of [...keep]) if (unsafe(i)) { keep.delete(i); again = true; } }
      const out = horses.map((h, i) => Array.from({ length: steps }, (_, k) => moved(i, k)));
      horses.forEach((h, i) => { lat[i] = out[i]; if (keep.has(i)) insideWorn.push(h.umaban); });
    }
    horses.forEach((h, i) => { h.lat = lat[i]; if (rm) h.routeLat = routeLat[i]; });
    return { distance: D, winTime: input.winTime, pace: input.pace, approx: !!input.approx, times, dt: p.dt, horses, params: p, stats, sAt, insideWorn, laneOff, wearAt: (u, s) => insideWorn.includes(u) ? 0 : wear * Math.min(1, Math.max(0, (s - sHome + p.turnStart) / p.turnStart)), lanes: Object.fromEntries(horses.map((h, i) => [h.umaban, lane[i]])),
             order: horses.slice().sort((a, b) => a.order - b.order).map(h => h.umaban) };
  }

  // 時刻 t の各馬の状態(刻みの間は線形に補間)
  function state(plan, t) {
    const k = Math.max(0, Math.min(plan.times.length - 2, Math.floor(t / plan.dt)));
    const u = Math.max(0, Math.min(1, (t - plan.times[k]) / plan.dt));
    return plan.horses.map(h => {
      const s = h.s[k] + (h.s[k + 1] - h.s[k]) * u, lat = h.lat[k] + (h.lat[k + 1] - h.lat[k]) * u;
      return { umaban: h.umaban, s, remain: plan.distance - s, lat, speed: (h.s[k + 1] - h.s[k]) / plan.dt, finished: t >= h.finishTime, order: h.order };
    });
  }

  // 今の順位(先頭からの距離の大きい順)
  function standings(plan, t) {
    return state(plan, t).map(x => x).sort((a, b) => {
      if (a.finished && b.finished) return a.order - b.order;
      return b.s - a.s;
    }).map(x => x.umaban);
  }

  // 乱数のモード(フェーズ2): 着順を勝率から順に引き(Plackett–Luce)、差を秒差の幅の中で引く
  function mulberry32(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // U77(12/21): 傷んだ内を通す馬を選ぶ(ユーザー「外を回すとタイム・走路と辻褄が合わない馬は帯を走ってよい」)。
  //   cands: [{i, order(着順), finishTime(実際のゴールの時刻), latHome(直線の入口の内外 m)}]。次の 3 つがそろう馬を返す:
  //   着順が wornInsideTop 以内・直線の入口で内ラチ沿い(railGap + 0.5m 未満)・外を回ると増える道のり (homeRail - latHome) × wearTurnAngle が、
  //   後ろでゴールする「もともと帯より外(homeRail 以上)を通る馬」との差(ゴールの時刻の差 × 平均の速さ)より大きい(外を回すとその馬に抜かれる)
  function pickInsideWorn(cands, p) {
    const fin = cands.slice().sort((a, b) => a.finishTime - b.finishTime), out = [];
    fin.forEach((c, r) => {
      if (!(c.order <= p.wornInsideTop) || !(c.latHome < p.railGap + 0.5 - 1e-6)) return;   // 境目の位置は計算の誤差を見込む(12/21 Codex Rv 3 回目)
      const next = fin.slice(r + 1).find(q => q.latHome >= p.homeRail - 1e-6);
      if (next == null) return;
      if ((p.homeRail - c.latHome) * p.wearTurnAngle > (next.finishTime - c.finishTime) * p.distance / c.finishTime + 1e-6) out.push(c);   // 同じ値は通さない(計算の誤差を見込む)
    });
    return out;
  }

  // U77(12/21): 芝の傷んだ内(馬が直線で避ける帯)を模型に描くための形。4角(直線の turnStart 手前)から幅 0 で始まり、
  //   直線の入口で homeRail(m)になって、ゴールの 40m 先まで続く。[{s, width}] を返す(homeRail が無ければ空)。
  //   色は映像で測った芝の色の比: 新潟 2022 の開催の初日(7/30 1R)と最終日(9/4 5R)の直線の正面の画の芝の中央値
  //   RGB 128,177,88 → 117,160,95(緑が落ちて少しくすむ)。模型の芝の色 [.30,.70,.34] に同じ比を掛けたもの
  const WORN_COLOR = [0.30 * 117 / 128, 0.70 * 160 / 177, 0.34 * 95 / 88];
  function wornBand(plan, step = 4) {
    const p = plan.params, D = plan.distance, hr = p.homeRail;
    if (!(hr > p.railGap)) return [];
    const sHome = plan.sAt.c4, t0 = Math.max(0, sHome - p.turnStart), out = [];
    const ss = [];
    for (let s = t0; s < D + 40; s += step) ss.push(s);
    ss.push(sHome, D + 40);   // 直線の入口とゴールの 40m 先を必ず頂点に入れる(12/21 Codex Rv)
    for (const s of [...new Set(ss.map(v => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b))
      out.push({ s, width: hr * Math.min(1, Math.max(0, (s - (sHome - p.turnStart)) / p.turnStart)) });
    return out;
  }

  function sampleFinish(horses, rand, minGap = DEFAULTS.minGap) {
    const left = horses.slice(), order = [];
    while (left.length) {
      const tot = left.reduce((a, h) => a + Math.max(h.winProb || 0, 1e-6), 0);
      let r = rand() * tot, i = 0;
      for (; i < left.length - 1; i++) { r -= Math.max(left[i].winProb || 0, 1e-6); if (r <= 0) break; }
      order.push(left.splice(i, 1)[0]);
    }
    const gaps = horses.map(h => { const lo = h.gapLo ?? h.gap ?? 0, hi = h.gapHi ?? h.gap ?? lo; return lo + (hi - lo) * rand(); }).sort((a, b) => a - b);
    const out = {}; let prev = -Infinity;
    order.forEach((h, i) => { let g = i === 0 ? 0 : gaps[i] - gaps[0]; if (g < prev + minGap) g = prev + minGap; out[h.umaban] = { gap: g, order: i + 1 }; prev = g; });
    return out;
  }
  function sampleRun(input, seed) {
    const rand = mulberry32(seed >>> 0);
    return buildPlan(Object.assign({}, input, { finish: sampleFinish(input.horses, rand) }));
  }

  // 先頭が各地点を通過した時刻。シーク後も同じ結果になるよう走行計画から求める。
  function leaderSplit(plan, distance) {
    if (!plan || distance > plan.distance || !(plan.dt > 0)) return null;
    let first = Infinity;
    for (const horse of plan.horses || []) {
      const s = horse.s;
      if (!s || s.length < 2 || s[0] >= distance) continue;
      for (let i = 1; i < s.length; i++) {
        if (s[i] >= distance && s[i - 1] < distance) {
          const time = (i - 1 + (distance - s[i - 1]) / (s[i] - s[i - 1])) * plan.dt;
          if (time < first) first = time;
          break;
        }
      }
    }
    return Number.isFinite(first) ? first : null;
  }

  // 前3Fと次2Fの1F平均を比較した簡易判定。発走直後の加速を含む。
  function replayPace(first600, first1000) {
    if (!Number.isFinite(first600) || !Number.isFinite(first1000) || first600 <= 0 || first1000 <= first600) return null;
    const difference = first600 / 3 - (first1000 - first600) / 2;
    return difference < -0.2 ? 'ハイ' : difference > 0.2 ? 'スロー' : '平均';
  }

  return { DEFAULTS, WORN_COLOR, wornBand, pickInsideWorn, supportsRace, courseSide, savedPrediction, raceSetting, homeStraight, fromCsv, fromResult, buildPlan, state, standings, sampleFinish, sampleRun, leaderCurve, finishGaps, pchip, mulberry32, leaderSplit, replayPace };
});
