/* 展開予想図: スタート後・3コーナー・4コーナーの隊列を、横から見た絵(SVG)で出す。表示専用で、予想・学習には使わない。
 * 右回りは左向き、左回りは右向き(12/26 ユーザーの指示。内を上にした、スタンドから見た向き)。障害と、位置の予想が無いレースは null を返す。上が内ラチ。
 * ブラウザでは window.FormationView、node では require() で使う。使い方は docs/formation-view.md。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FormationView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCENES = [['start', 'スタート後'], ['c3', '3コーナー'], ['c4', '4コーナー']];
  // 先頭から最後方までの長さ ÷ (頭数 − 1)。predictions.html の CORNER_SPREAD と同じ値(単位はおよそ1馬身)。[最初のコーナー, 4コーナー]
  const SPREAD = { '芝': [[.84, .68, .60], [.61, .54, .53]], 'ダート': [[.90, .77, .68], [.88, .71, .67]] };
  const START_RATE = 0.7;     // スタート後の隊列の長さ(最初のコーナーに対する割合)。測った値ではなく、見た目の目安
  const LATE_BASE = 0.1;      // 出遅れ率のふつう(jockey_start.P0_LATE)
  const LATE_BACK = 0.45;     // 出遅れたときに下がる幅(頭数の割合。2019〜2023年の平均。formation_view.py の late_back)
  const BODY = 1.15;          // 列を選ぶとき、同じ列に続けて入れる間隔の下限(馬身)
  const MAX_LANES = 6;        // これより外には広げず、一番すいている列に重ねる
  const LANE_M = 1.3;         // 1列ぶんの幅(m)。race_sim.js の laneGap と同じ
  // 絵の寸法。広い絵は幅 1000 を枠に合わせて縮める。狭い枠では、枠の幅そのもの(1単位 = 画面の 1px)で描き、文字を 11px より小さくしない
  // name = 同じ列でこれより近づけない幅、room = 列を選ぶときに空けたい幅(絵を小さく、列に余裕を持たせて、間隔の差が見えるように。12/26 ユーザーの指示)、step = 1馬身の幅の上限
  const WIDE = { w: 1000, top: 50, lane: 84, horse: 72, name: 66, note: 100, room: 112, step: 99, side: 52, r: 17.5, num: 21, font: 20, small: 18, foot: 22 };
  const NARROW = { top: 26, lane: 47, horse: 40, name: 36, note: 38, room: 52, step: 51, side: 24, r: 10, num: 12, font: 11, small: 11, foot: 11 };
  const NARROW_MAX = 640, NARROW_MIN = 240;
  const sizeOf = width => (width > 0 && width < NARROW_MAX ? { ...NARROW, w: Math.max(NARROW_MIN, Math.floor(width)) } : WIDE);
  const stepOf = (z, length) => Math.min(z.step, (z.w - 2 * z.side) / Math.max(length, 1));   // 1馬身ぶんの幅
  const WAKU = { 1: ['#ffffff', '#1f3f9a'], 2: ['#222222', '#fff'], 3: ['#d9403a', '#fff'], 4: ['#2f55a8', '#fff'], 5: ['#e8c93f', '#222'], 6: ['#4fa35a', '#fff'], 7: ['#e08a35', '#222'], 8: ['#e58aa5', '#222'] };
  // 毛色: [体, たてがみ・尾, 脚の先]
  const COAT = { '栗': ['#a8663a', '#b9773f', '#a8663a'], '鹿': ['#7f4a30', '#2b211f', '#33251f'], '黒鹿': ['#4d3530', '#211a1a', '#2a1f1e'], '青': ['#3a363f', '#1f1d24', '#29262d'], '芦': ['#c3c3c8', '#85858c', '#a5a5ab'], '白': ['#f1eee8', '#dcd6cb', '#e6e1d8'] };

  // 専用に描いた馬(左向き、120×80)。脚を伸ばした形と、たたんだ形の2つ
  const LEGS = [
    ['M48 44C40 52 32 57 22 62L14 67L17 70L26 66C36 61 48 56 56 49Z', 'M74 43C80 54 86 60 92 66L102 73L99 76L88 70C80 63 72 56 66 48Z', 'M40 39C32 47 24 50 14 52L5 56L7 59L17 57C28 55 40 53 51 48Z', 'M82 38C88 49 95 54 101 58L114 64L112 68L98 64C88 60 78 57 70 48Z'],
    ['M51 45C45 53 45 60 51 64L56 70L52 73L43 66C38 58 41 50 45 44Z', 'M91 38C98 50 91 58 85 64L79 73L75 71L80 60C84 54 81 50 78 46Z', 'M44 42C36 49 33 54 36 60L45 65L43 69L31 63C26 56 29 47 37 40Z', 'M86 40C89 50 79 56 73 62L65 71L61 68L67 57C71 52 69 49 67 46Z'],
  ];
  function horse(coat, pose) {
    const [body, hair, leg] = COAT[coat] || COAT['鹿'], L = LEGS[pose % 2];
    return `<g fill="${leg}"><path d="${L[0]}" opacity=".82"/><path d="${L[1]}" opacity=".82"/></g>` +
      `<path fill="${hair}" d="M93 30C101 24 109 28 119 22C117 32 109 37 102 38C98 39 95 38 93 36Z"/>` +
      `<path fill="${leg}" d="${L[2]}"/><path fill="${leg}" d="${L[3]}"/>` +
      `<path fill="${body}" d="M40 33C47 27 58 29 66 29C76 25 90 24 95 32C99 41 94 50 85 51C76 50 68 52 58 51C48 53 38 49 36 42Z"/>` +
      `<path fill="${body}" d="M55 29C46 26 38 19 31 12L28 6L25 11C20 13 13 20 7 25C5 27 6 31 9 31C14 31 18 28 23 26C27 31 31 41 39 48Z"/>` +
      `<path fill="${hair}" d="M28 7C37 11 47 20 57 28C51 30 43 27 38 22C34 18 30 14 28 7Z"/>` +
      `<circle cx="19.5" cy="19" r="1.4" fill="#111"/><path d="M12 21L16 29M25 11L21 27M14 25L23 17M15 27L42 33" fill="none" stroke="#1a1414" stroke-width="1.1"/>`;
  }

  const num = v => (v === '' || v == null || isNaN(+v) ? null : +v);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // 最初に通過順位が付くコーナー(predictions.html の firstCorner と同じ決め方)
  function firstCorner(jyo, turf, dist, outer) {
    if (!dist || (turf && jyo === '04' && dist === 1000)) return null;
    if (!turf) return dist <= 1600 ? 3 : 1;
    if (dist === 1500 || (dist === 1600 && (jyo === '06' || jyo === '07')) || (jyo === '05' && (dist === 1800 || dist === 2000))) return 2;
    if (dist <= 1600 || (dist === 1800 && ['04', '08', '09'].includes(jyo)) || (jyo === '04' && dist === 2000 && outer)) return 3;
    return 1;
  }

  // 「いつもより内有利(内有利の方から上位11%。…)」→ { side: '内', top: 11 }。いつも並みは null
  function biasOf(text, sides) {
    const head = String(text || '').split('(')[0], side = sides.find(s => head.includes(s + '有利')), m = /上位(\d+)%/.exec(text || '');
    return side && m && !head.includes('並み') ? { side, top: +m[1], text: head } : null;
  }

  // 予想 CSV の行・レース情報・展開図 CSV の行 → 図の入力。出せないレースは null
  function fromRows(rid, rows, info, extra) {
    info = info || {};
    const surf = info['芝ダ'], dir = info['回り'], sp = SPREAD[surf], dist = num(info['距離']);
    const k0 = sp && firstCorner(rid.slice(8, 10), surf === '芝', dist, info['内外'] === '外');
    if (!k0 || (dir !== '左' && dir !== '右')) return null;
    const ex = new Map((extra || []).map(r => [+r.umaban, r]));
    const all = rows.filter(r => num(r['オッズで取消']) !== 1).map(r => {
      const e = ex.get(+r.umaban) || {};
      return { u: +r.umaban, name: r.horse_name || '', jockey: r.jockey_name || '', waku: num(e['枠番']), coat: e['毛色'] || '鹿', a: num(r['前半の位置の予想']), b: num(r['4角の位置の予想']),
        l3: num(r['上がり3Fの予想']), late: num(e['出遅れ率']), move: num(e['騎手_道中で上げる度合い']), fwd: num(e['騎手_前に行く度合い']) };
    }).sort((x, y) => x.u - y.u);
    const horses = all.filter(h => h.a != null && h.b != null), missing = all.filter(h => h.a == null || h.b == null).map(h => h.u);
    if (horses.length < 2) return null;
    const q = rows[0] || {};
    return { rid, surf, dir, k0, horses, missing, worn: surf === '芝' ? num(info['芝の傷んだ内を避ける幅']) : null,
      inout: biasOf(q['この開催の内外の目安'], ['内', '外']), frontback: biasOf(q['この開催の前後の目安'], ['前', '後ろ']) };
  }

  // 上がりの速さの印の数: 上がり3F の予想が速い順に、上位2割 3つ・5割まで 2つ・残り 1つ。同じ値は同じ数
  function chevrons(horses) {
    const v = horses.map(h => h.l3).filter(x => x != null);
    return new Map(horses.map(h => {
      if (h.l3 == null) return [h.u, 0];
      const r = (v.filter(x => x < h.l3).length + 1) / v.length;
      return [h.u, r <= 0.2 ? 3 : r <= 0.5 ? 2 : 1];
    }));
  }

  // 1場面の並び: [{u, gap(先頭からの差、馬身), lane(0 = 一番内)}]
  function layout(race, scene, opts) {
    opts = opts || {};
    const H = race.horses, n = H.length, size = n <= 9 ? 0 : n <= 13 ? 1 : 2, sp = SPREAD[race.surf];
    const stretch = (key, per) => { const v = H.map(h => h[key]), lo = Math.min(...v), w = Math.max(...v) - lo; return v.map(x => (w > 0 ? (x - lo) / w * per * (n - 1) : 0)); };
    const pa = sp[0][size], pb = sp[1][size], A = stretch('a', pa), B = stretch('b', pb);
    const t = scene === 'start' ? 0 : scene === 'c4' ? 1 : (3 - race.k0) / (4 - race.k0), k = scene === 'start' ? START_RATE : 1;
    const per = (pa * (1 - t) + pb * t) * k * (n - 1);          // 頭数の割合 1 ぶんの長さ
    const list = H.map((h, i) => {
      let gap = (A[i] * (1 - t) + B[i] * t) * k;
      if (opts.late && h.late != null) gap += (h.late - LATE_BASE) * LATE_BACK * per * (1 - t);     // 4コーナーでは取り返している扱い
      if (opts.jockey) gap -= ((h.fwd || 0) * (1 - t) + (h.move || 0) * t) * per;
      return { u: h.u, gap };
    });
    const lo = Math.min(...list.map(x => x.gap));
    list.forEach(x => { x.gap -= lo; });
    // 列: スタート後は馬番の順、コーナーは前の馬から順に、ぶつからない一番内の列へ。すいた列が無くて重なる馬は、名前が読めるところまで
    // 後ろへずらす。ずらすときは全馬を前から見て、1頭前の馬より前に出ないようにする(前後の順は変えない)。長くなると縮尺が変わるので繰り返す
    const z = sizeOf(opts.width), base = new Map(list.map(x => [x.u, x.gap])), front = [...list].sort((x, y) => x.gap - y.gap || x.u - y.u);
    const order = scene === 'start' ? [...list].sort((x, y) => x.u - y.u) : front;
    let length = Math.max(...list.map(x => x.gap));
    for (let turn = 0; turn < 12; turn++) {
      const one = stepOf(z, length), need = (opts.late || opts.jockey ? z.note : z.name) / one, roomy = Math.max(BODY, z.room / one), done = [], last = [];
      for (const x of order) {
        const room = Array.from({ length: MAX_LANES }, (_, lane) => Math.min(roomy, ...done.filter(q => q.lane === lane).map(q => Math.abs(base.get(q.u) - base.get(x.u)))));
        x.lane = room.indexOf(Math.max(...room)); done.push(x);
      }
      let prev = 0;
      for (const x of front) { x.gap = prev = Math.max(base.get(x.u), prev, last[x.lane] == null ? 0 : last[x.lane] + need); last[x.lane] = x.gap; }
      if (prev <= length + 1e-6) break;
      length = prev;
    }
    const shift = opts.bias && scene === 'c4' && race.worn > 0 ? race.worn / LANE_M : 0;            // 荒れた内を避ける
    list.forEach(x => { x.lane += shift; });
    return { list, shift, length, size: z, lanes: Math.max(...list.map(x => x.lane)) + 1 };
  }

  function rowsFor(race, opts) { return Math.max(5, ...SCENES.map(([s]) => layout(race, s, opts).lanes)); }

  // 1場面の SVG(文字列)。向きによらず文字は反転しない
  function svg(race, scene, opts) {
    opts = opts || {};
    const L = layout(race, scene, opts), z = L.size, W = z.w, TOP = z.top, HW = z.horse, two = z !== WIDE && opts.late && opts.jockey, LANE_H = z.lane + (opts.late || opts.jockey ? (z === WIDE ? 16 : two ? 22 : 10) : 0);
    const rows = opts.rows || rowsFor(race, opts), Ht = Math.ceil(TOP + rows * LANE_H + (opts.bias ? z.foot * 1.7 : z.foot * .6)), left = race.dir === '右';     // left = 左向きに描く(右回り)
    const step = stepOf(z, L.length), sc = Math.min(1, Math.max(.8, step * BODY / HW));
    const X = gap => { const x = z.side + gap * step; return left ? x : W - x; }, mark = chevrons(race.horses), by = new Map(race.horses.map(h => [h.u, h]));
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Ht}" width="100%" role="img" aria-label="展開予想図 ${SCENES.find(x => x[0] === scene)[1]}" font-family="'Noto Sans JP','Yu Gothic UI','Hiragino Sans',sans-serif">` +
      `<rect width="${W}" height="${Ht}" fill="#cfeef8"/><rect y="${TOP}" width="${W}" height="${Ht - TOP}" fill="${race.surf === '芝' ? '#c9e464' : '#dcc397'}"/>` +
      `<path d="M0 ${TOP * .13}H${W}${Array.from({ length: 12 }, (_, i) => `M${((i + .5) * W / 12).toFixed(1)} ${TOP * .13}V${TOP}`).join('')}" stroke="#fff" stroke-width="${TOP / 10}" fill="none"/>`;
    if (opts.bias) {
      const strength = b => (b.top <= 10 ? .30 : b.top <= 25 ? .22 : .13), area = Ht - TOP, worn = L.shift * LANE_H, tag = [];
      if (race.inout) { s += `<rect class="fv-bias" x="0" y="${race.inout.side === '内' ? TOP + worn : TOP + area / 2}" width="${W}" height="${race.inout.side === '内' ? Math.max(0, area / 2 - worn) : area / 2}" fill="#2f6fd0" opacity="${strength(race.inout)}"/>`; tag.push(race.inout.text); }
      if (race.frontback) { s += `<rect class="fv-bias" x="${(race.frontback.side === '前') === left ? 0 : W / 2}" y="${TOP}" width="${W / 2}" height="${area}" fill="#d9573a" opacity="${strength(race.frontback)}"/>`; tag.push(race.frontback.text); }
      if (L.shift) s += `<rect class="fv-worn" x="0" y="${TOP}" width="${W}" height="${worn.toFixed(1)}" fill="#8a6b3a" opacity=".35"/>`;
      if (L.shift) tag.push('茶色 = 芝の傷んだ内');
      s += `<text x="${left ? W - z.foot * .6 : z.foot * .6}" y="${Ht - z.foot * .6}" text-anchor="${left ? 'end' : 'start'}" font-size="${z.foot}" font-weight="700" fill="#3b3b2a">${esc(tag.join('・') || '馬場の偏りはいつも並み')}</text>`;
    }
    for (const x of [...L.list].sort((p, q) => p.lane - q.lane || q.gap - p.gap)) {
      const h = by.get(x.u), [bg, fg] = WAKU[h.waku] || ['#777', '#fff'], cx = X(x.gap), m = HW / 104, y = TOP - 20 * m + x.lane * LANE_H, f = left ? 1 : -1;
      const notes = [];
      if (opts.late && h.late != null) notes.push(`<tspan fill="${h.late >= .18 ? '#c62828' : '#555'}">遅${Math.round(h.late * 100)}%</tspan>`);
      if (opts.jockey) { const v = scene === 'c4' ? h.move : h.fwd; if (v != null) notes.push(v >= .02 ? '<tspan fill="#c62828">騎↑</tspan>' : v <= -.02 ? '<tspan fill="#1e55b0">騎↓</tspan>' : '<tspan fill="#777">騎→</tspan>'); }
      s += `<g class="fv-h" data-u="${h.u}" style="transform:translate(${cx.toFixed(1)}px,${y.toFixed(1)}px)"><title>${h.u} ${esc(h.name)} ${esc(h.jockey)}</title>` +
        `<g transform="scale(${(f * sc * HW / 120).toFixed(3)} ${(sc * HW / 120).toFixed(3)}) translate(-60 0)">${horse(h.coat, h.u)}</g>`;
      if (scene === 'c4') for (let i = 0; i < mark.get(h.u); i++) { const q = -f * (z.r + 6 * m + i * 11 * m); s += `<path class="fv-spd" d="M${q} ${43 * m}L${q - f * 8 * m} ${55 * m}L${q} ${67 * m}" fill="none" stroke="#cf3a33" stroke-width="${4.5 * m}"/>`; }
      const ny = 55 * m + z.r + z.font * (notes.length ? .88 : 1);
      s += `<circle cy="${55 * m}" r="${z.r}" fill="${bg}" stroke="${h.waku === 1 ? '#b9b9b9' : '#fff'}" stroke-width="${3 * m}"/><text y="${55 * m + z.num * .35}" text-anchor="middle" font-size="${z.num}" font-weight="700" fill="${fg}">${h.u}</text>` +
        `<text class="fv-name" y="${ny}" text-anchor="middle" font-size="${z.font}" font-weight="700" fill="#33331f">${esc([...h.name].slice(0, 3).join(''))}</text>` +
        (two ? notes : notes.length ? [notes.join(' ')] : []).map((t, i) => `<text y="${ny + z.small * (1.02 + i)}" text-anchor="middle" font-size="${z.small}" font-weight="700">${t}</text>`).join('') + '</g>';
    }
    return s + '</svg>';
  }

  // 図の下に出す説明
  const OPTION_NOTES = {
    late: '出遅れ率(遅○%)は、最初のコーナーでふだんより大きく後ろになった割合。位置の予想にもう入っている傾向を、強めて見せるものです。',
    jockey: '騎手傾向(騎↑↓)は、馬をふだんより前に行かせるか、道中で位置を上げるか。騎手の位置取りの癖は位置の予想に直接は入っていないので、足して見せる目安です。',
  };
  function notesOf(race) {
    return [`${race.dir}回りなので${race.dir === '右' ? '左' : '右'}向き。内を上にそろえています。`, '内外の並びは重ならないように並べたもので、予想ではありません。スタート後の隊列の長さも見た目の目安です。',
      `前後の位置は予想からの目安${race.k0 === 3 ? '' : '(3コーナーは最初のコーナーと4コーナーの間をとった値)'}で、混んだ所は名前が読めるように後ろへ少し広げています。`,
      '4コーナーの赤い印は上がりの速さ(3つ = 上位2割、2つ = 5割まで)。', ...(race.missing.length ? [`位置の予想が無い馬: ${race.missing.map(u => u + '番').join('・')}。`] : [])];
  }

  const CSS = `.fv{--fv-on:#3a5a1a}.fv-bar{display:flex;gap:6px 14px;align-items:center;flex-wrap:wrap;margin:6px 0}.fv-bar label{display:inline-flex;gap:4px;align-items:center;font-size:13px;cursor:pointer}
.fv-tabs{flex-wrap:nowrap;gap:6px}.fv-tabs button{flex:1 1 0;min-width:0;white-space:nowrap;padding:7px 2px;border-radius:99px;border:1px solid #bbb;background:#fff;color:#222;font:inherit;font-weight:700;cursor:pointer}.fv-tabs button[aria-pressed=true]{background:var(--fv-on);border-color:var(--fv-on);color:#fff}
.fv-view svg{display:block;border-radius:6px}.fv-all{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))}.fv-all figure{margin:0}.fv-all figcaption{font-weight:700;font-size:13px;margin-bottom:3px}
.fv-h{transition:transform .7s ease}.fv-note{font-size:12px;opacity:.75;margin-top:6px}.fv-save{font:inherit;font-size:13px;padding:4px 10px;cursor:pointer}@media(prefers-reduced-motion:reduce){.fv-h{transition:none}}`;

  // 保存用の1枚の絵: 選んだ場面を縦に並べ、見出しを付ける(いつも広い絵で描く)
  function sheet(race, scenes, opts, title) {
    const o = { ...opts, width: 0 }; o.rows = rowsFor(race, o);
    let y = 0, body = '';
    for (const k of scenes) {
      const t = svg(race, k, o), h = +/viewBox="0 0 \d+ (\d+)"/.exec(t)[1];
      body += `<text x="16" y="${y + 36}" font-size="28" font-weight="700" fill="#222" font-family="'Noto Sans JP','Yu Gothic UI','Hiragino Sans',sans-serif">${esc(title ? title + '　' : '')}${SCENES.find(x => x[0] === k)[1]}</text>` + t.replace('width="100%"', `x="0" y="${y + 52}" width="${WIDE.w}" height="${h}"`);
      y += 52 + h + 14;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDE.w} ${y}" width="${WIDE.w}" height="${y}"><rect width="${WIDE.w}" height="${y}" fill="#fff"/>${body}</svg>`;
  }
  function savePng(text, name) {
    const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(text).map(Number), img = new Image();
    return new Promise((ok, ng) => {
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = w * 1.5; c.height = h * 1.5;
        const g = c.getContext('2d'); g.scale(1.5, 1.5); g.drawImage(img, 0, 0);
        c.toBlob(b => { if (!b) return ng(new Error('画像を作れませんでした')); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); ok(b.size); }, 'image/png');
      };
      img.onerror = () => ng(new Error('画像を作れませんでした'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    });
  }

  const saved = () => { try { return JSON.parse(localStorage.getItem('formationView') || '{}') || {}; } catch { return {}; } };
  // el の中に、場面の切り替え・表示オプション・図を置く
  function mount(el, race, title) {
    if (!race) { el.innerHTML = '<div class="fv-note">このレースの展開予想図はありません。</div>'; return; }
    if (!document.getElementById('fv-css')) { const c = document.createElement('style'); c.id = 'fv-css'; c.textContent = CSS; document.head.append(c); }
    const has = { late: race.horses.some(h => h.late != null), jockey: race.horses.some(h => h.fwd != null || h.move != null), bias: !!(race.inout || race.frontback || race.worn > 0) };
    const st = Object.assign({ late: false, jockey: false, bias: false, all: false }, saved()); let scene = 'start';
    const opts = () => ({ late: st.late && has.late, jockey: st.jockey && has.jockey, bias: st.bias && has.bias });
    const box = (k, name, tip) => `<label title="${tip}"><input type="checkbox" data-k="${k}"${st[k] && has[k] !== false ? ' checked' : ''}${has[k] === false ? ' disabled' : ''}>${name}</label>`;
    el.innerHTML = `<div class="fv"><div class="fv-bar">${box('late', '出遅れ率', '最初のコーナーで、ふだんより大きく後ろになった割合。高い馬を後ろへ下げる')}${box('jockey', '騎手傾向', '騎手が馬をふだんより前に行かせるか(スタート後)、道中で位置を上げるか(4コーナー)')}${box('bias', 'トラックバイアス', 'この開催の内外・前後の有利な側に色を付け、4コーナーで芝の傷んだ内を避ける')}${box('all', '3枚並べる', '3つの場面を一度に出す')}<button type="button" class="fv-save">画像で保存</button></div>` +
      `<div class="fv-bar fv-tabs">${SCENES.map(([k, n]) => `<button type="button" data-s="${k}">${n}</button>`).join('')}</div><div class="fv-view"></div>` +
      `<div class="fv-note"><span class="fv-opt"></span>${notesOf(race).map(esc).join('')}<span class="fv-msg" role="status"></span></div></div>`;
    const view = el.querySelector('.fv-view'), tabs = el.querySelector('.fv-tabs');
    let shown = 0;
    const draw = () => {
      const o = opts(); tabs.style.display = st.all ? 'none' : '';
      el.querySelector('.fv-opt').textContent = Object.keys(OPTION_NOTES).filter(k => o[k]).map(k => OPTION_NOTES[k]).join('');
      tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === scene));
      const fit = box => { o.width = box.clientWidth || 340; o.rows = rowsFor(race, o); };         // 閉じたカードの中(幅 0)はスマホの幅で描き、開いたら描き直す
      if (st.all) {
        view.className = 'fv-view fv-all'; view.innerHTML = SCENES.map(([, n]) => `<figure><figcaption>${n}</figcaption><div></div></figure>`).join('');
        const boxes = [...view.querySelectorAll('figure div')]; const paint = () => { fit(boxes[0]); boxes.forEach((b, i) => { b.innerHTML = svg(race, SCENES[i][0], o); }); };
        paint(); if ((boxes[0].clientWidth || 340) !== o.width) paint();        // 描いたことで縦のスクロールバーが出て、幅が変わったとき
        shown = 0; return;
      }
      view.className = 'fv-view'; fit(view);
      const old = shown === o.width ? new Map([...view.querySelectorAll('.fv-h')].map(g => [g.dataset.u, g.style.transform])) : new Map();
      view.innerHTML = svg(race, scene, o);
      if ((view.clientWidth || 340) !== o.width) { fit(view); view.innerHTML = svg(race, scene, o); }
      shown = o.width;
      const gs = [...view.querySelectorAll('.fv-h')], to = gs.map(g => g.style.transform);       // 前の場面の位置から動かす
      gs.forEach(g => { if (old.has(g.dataset.u)) { g.style.transition = 'none'; g.style.transform = old.get(g.dataset.u); } });
      if (old.size) { view.getBoundingClientRect(); gs.forEach((g, i) => { g.style.transition = ''; g.style.transform = to[i]; }); }
    };
    el.querySelector('.fv').addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; st[k] = e.target.checked; try { localStorage.setItem('formationView', JSON.stringify(st)); } catch { /* 保存できなくても表示は続ける */ } draw(); });
    tabs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { scene = b.dataset.s; draw(); } });
    el.querySelector('.fv-save').addEventListener('click', async () => {
      const msg = el.querySelector('.fv-msg'), name = title || race.rid;
      try { await savePng(sheet(race, st.all ? SCENES.map(x => x[0]) : [scene], opts(), title), `展開予想図_${name}_${st.all ? '3場面' : SCENES.find(x => x[0] === scene)[1]}.png`); msg.textContent = ' 保存しました。'; } catch (e) { msg.textContent = ' ' + e.message; }
    });
    // 枠の幅が変わったら描き直す。カードが別の窓へ移ると、元の窓の ResizeObserver は移った先の幅の変化を拾い続けないので、移った先の窓でも見張る
    let width = 0, away = null, awayWin = null;
    const watch = win => { const o = new win.ResizeObserver(resized); o.observe(view); return o; };
    function resized() {
      const win = view.ownerDocument.defaultView;
      if (win && win !== awayWin) { away?.disconnect(); awayWin = win; away = win !== window && win.ResizeObserver ? watch(win) : null; }
      const w = view.clientWidth; if (!w || w === width) return;
      width = w; draw();
      // 元の窓に戻ったとき、同じ幅でも必ず呼ばれるように付け直す。幅が変わったときだけにする(付け直すとまた呼ばれるので、毎回だと別の窓にある間ずっと呼び続ける)
      if (away && home) { home.unobserve(view); home.observe(view); }
    }
    const home = typeof ResizeObserver !== 'undefined' ? watch(window) : null;
    draw();
  }
  return { SCENES, fromRows, layout, chevrons, biasOf, notesOf, svg, sheet, mount, horse, COAT, LATE_BACK };
});
