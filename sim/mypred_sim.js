/* ビューアの「自分の予想」(ユーザーの手入力)を、race_sim.js の入力に差し込む変換。
 * 書いた項目だけを差し替え、空欄はモデルの予想のまま。表示専用で、モデルの学習・評価には使わない。
 * ブラウザでは window.MyPredSim、node では require() で使う。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./race_sim.js'));
  else root.MyPredSim = factory(root.RaceSim);
})(typeof self !== 'undefined' ? self : this, function (sim) {
  'use strict';

  const STYLE = { '逃げ': '逃', '先行': '先', '差し': '差', '追込': '追込' };
  const STYLE_PLACE = { '逃': 0, '先': 0.25, '差': 0.6, '追込': 0.85 };   // 隊列の中の位置の目安(0 = 先頭)
  const POINTS = ['start', 'c1', 'c2', 'c3', 'c4', 'home'];
  const LANE_OFF = { '内': 0, '中': 1.3, '外': 2.6 };   // 内ラチ沿いの基準からの横の距離(m)
  // 芝の3角から直線は、馬群の広がりに合わせて外へ広げる: 馬群の内から何割目か(計算は race_sim.js の laneOff。2027-01-02 ユーザーの指示)
  const LANE_SPREAD = { '中': 0.5, '外': 0.85 };

  const inRange = (v, lo, hi) => v !== '' && v != null && !isNaN(+v) && +v >= lo && +v <= hi ? +v : null;

  // 前半・後半の 1ハロン秒 → ラップと勝ちタイム。片方だけなら両方に使う。
  function paceLaps(distance, pace) {
    let first = inRange(pace && pace.first, 7, 17), second = inRange(pace && pace.second, 7, 17);
    if (first == null && second == null) return null;
    const diff = first != null && second != null ? second - first : 0;
    first = first ?? second; second = second ?? first;
    const n = Math.ceil(distance / 200), head = distance - 200 * (n - 1);
    const laps = Array.from({ length: n }, (_, i) => (i < n / 2 ? first : second) * (i === 0 ? head : 200) / 200);
    const label = diff > 0.5 ? '速い' : diff > 0.2 ? 'やや速い' : diff < -0.5 ? '遅い' : diff < -0.2 ? 'やや遅い' : '普通';
    return { laps, winTime: laps.reduce((a, b) => a + b, 0), label, both: inRange(pace.first, 7, 17) != null && inRange(pace.second, 7, 17) != null };
  }

  // leaderCurve と同じ倍率で勝ちタイムに合わせ、paceLaps と同じ区切りで秒/ハロンに戻す。
  function modelPace({ distance, winTime, laps, approx }) {
    if (approx || !laps || laps.length < 2 || !laps.every(t => t > 0 && Number.isFinite(t)) || !(winTime > 0)) return null;
    const sum = a => a.reduce((x, y) => x + y, 0), scale = winTime / sum(laps);
    const mid = Math.ceil(laps.length / 2), back = (laps.length - mid) * 200;
    const seconds = (part, meters) => {
      const t = Math.round(sum(part) * scale * 2000 / meters) / 10;
      return t >= 7 && t <= 17 ? t.toFixed(1) : '';
    };
    return { first: seconds(laps.slice(0, mid), distance - back), second: seconds(laps.slice(mid), back) };
  }

  // 先頭が地点に着いた瞬間の隊列。内外は手入力の目標位置に一番近い区分。
  function modelPositions(plan) {
    const positions = {}, { railGap, railSpare } = plan.params;
    for (const at of POINTS) {
      const s = plan.sAt[at];
      const t = Math.min(...plan.horses.map(h => {
        const k = h.s.findIndex(v => v >= s);
        return k > 0 ? plan.times[k - 1] + plan.dt * (s - h.s[k - 1]) / (h.s[k] - h.s[k - 1]) : Infinity;
      }));
      if (!Number.isFinite(t)) continue;
      sim.state(plan, t).sort((a, b) => b.s - a.s).forEach((h, i) => {
        const off = h.lat - (plan.wearAt ? plan.wearAt(h.umaban, h.s) : 0) - railGap - railSpare, goal = q => plan.laneOff ? plan.laneOff(LANE_OFF[q], LANE_SPREAD[q], s) : LANE_OFF[q];
        const lane = Object.keys(LANE_OFF).reduce((a, b) => Math.abs(off - goal(a)) <= Math.abs(off - goal(b)) ? a : b);
        (positions[h.umaban] ??= {})[at] = { n: String(i + 1), lane };
      });
    }
    return positions;
  }

  function apply(input, pred) {
    if (!pred || typeof pred !== 'object') return input;
    const out = Object.assign({}, input), count = input.horses.length, mine = pred.horses || {};
    // 自動入力の丸めた秒・番手・内外からは元のラップや差、進路を復元できない。
    // 入力時の値と同じ欄は最新の模型に任せる。記録のない旧版だけ現在の模型と比較する。
    const legacy = pred.modelFill === true;
    const unchanged = (path, value) => pred.auto?.[path] !== undefined && pred.auto[path] === value;
    const plan = legacy && count ? sim.buildPlan(input) : null;
    const positions = plan ? modelPositions(plan) : {};
    const top = (pred.top3 || []).map((u, i) => u === '' || u == null || unchanged(`top3.${i}`, u) ? null : +u);
    // 想定着順: 書いた馬はその着順に固定し、残りの着順はモデルの予想着順の順に詰める(同じ馬を2回書いたら先の着順)
    const fixed = new Map();
    if (!plan || top.some((u, i) => u != null && plan.order[i] !== u))
      top.forEach((u, i) => { if (u != null && !fixed.has(u) && input.horses.some(h => h.umaban === u)) fixed.set(u, i + 1); });
    const places = new Map(fixed);
    if (fixed.size) {
      const used = new Set(fixed.values());
      let next = 1;
      for (const h of input.horses.filter(h => !fixed.has(h.umaban)).sort((a, b) => (a.expectedRank ?? 99) - (b.expectedRank ?? 99) || a.umaban - b.umaban)) {
        while (used.has(next)) next++;
        places.set(h.umaban, next++);
      }
    }
    out.horses = input.horses.map(h => {
      const my = mine[String(h.umaban)] || {}, r = Object.assign({}, h), key = `horses.${h.umaban}`;
      // CSV の「先行」と旧表記の「先」は同じ脚質。変換し直すと前に行く順位まで変わる。
      const sameStyle = my.style === h.style || STYLE[my.style] === h.style || (my.style === '追込' && h.style === '追');
      const style = unchanged(`${key}.style`, my.style) || (legacy && sameStyle) ? null : STYLE[my.style];
      if (style) r.style = style;
      if (places.has(h.umaban)) r.expectedRank = places.get(h.umaban);
      const path = [], lanes = [];
      for (const at of POINTS) {
        const p = my.pos && my.pos[at] || {}, n = inRange(p.n, 1, 18);
        const base = positions[h.umaban]?.[at], point = `${key}.pos.${at}`;
        if (n != null && n !== Number(base?.n) && !unchanged(`${point}.n`, p.n)) path.push({ at, n });
        if (LANE_OFF[p.lane] != null && p.lane !== base?.lane && !unchanged(`${point}.lane`, p.lane)) lanes.push({ at, off: LANE_OFF[p.lane], ...(LANE_SPREAD[p.lane] != null ? { spread: LANE_SPREAD[p.lane] } : {}) });
      }
      if (path.length) r.path = path;
      if (lanes.length) r.lanes = lanes;
      const at = my.push?.at, level = inRange(my.push?.level, 1, 5);
      if (level != null && POINTS.includes(at)) {
        // 自動入力の地点を残して強さだけ変えた場合に限り、3を基準にする。
        if (unchanged(`${key}.push.at`, at) && pred.auto[`${key}.push.level`] === '3') {
          if (level !== 3) r.push = { at, level: level - 3, relative: true };
        } else r.push = { at, level };
      }
      const front = path.find(q => q.at === 'start' || q.at === 'c1')?.n;
      if (front != null) r.frontRank = front;
      else if (style) r.frontRank = 1 + STYLE_PLACE[style] * Math.max(count - 1, 1) + 0.01 * Math.min(h.frontRank ?? 18, 18);
      return r;
    });
    const basePace = legacy && modelPace(input);
    const usePace = ['first', 'second'].some(k => {
      const v = pred.pace?.[k];
      if (unchanged(`pace.${k}`, v)) return false;
      return basePace ? v !== basePace[k] : v != null && v !== '';
    });
    const pace = usePace ? paceLaps(input.distance, pred.pace) : null;
    if (pace) {
      out.laps = pace.laps; out.winTime = pace.winTime;
      if (pace.both) out.pace = pace.label;
    }
    return out;
  }

  return { apply, paceLaps, modelPace, modelPositions, POINTS };
});
