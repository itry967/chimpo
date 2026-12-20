// 12/20 のビューアの追加(調教の補正・馬場傾向を外す予想の出し直し、馬記号の印、回顧の表の並べ替えのキー)を、関数だけ取り出して確かめる。
// 予想 CSV の実データは使わず、合成の行で確かめる
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = process.argv[2] || 'assets/js/predictions.js';
let js = fs.readFileSync(src, 'utf8');
if (src.endsWith('.html')) js = [...js.matchAll(/<script((?:(?!src)[^>])*)>([\s\S]*?)<\/script>/g)].filter(m => !m[1].includes('json')).map(m => m[2]).join('\n');
// 関数の本体は波かっこの数で切り出す(1行の関数もある)。文字列の中の波かっこは数がそろっているものとする
const fnSrc = name => {
  const i = js.indexOf(`function ${name}(`); if (i < 0) throw new Error(name + ' が見つかりません');
  let d = 0, j = js.indexOf('{', i);
  for (; j < js.length; j++) { if (js[j] === '{') d++; else if (js[j] === '}' && --d === 0) break; }
  return js.slice(i, j + 1) + '\n';
};
const lineSrc = head => { const i = js.indexOf(head); if (i < 0) throw new Error(head + ' が見つかりません'); return js.slice(i, js.indexOf('\n', i)) + '\n'; };
const code = [lineSrc('const num = '), 'const PRE = "枠順時_";\n', lineSrc('const TRAIN_BEFORE = '), lineSrc('const rankOf = '),
  lineSrc('const HORSE_MARKS = '), lineSrc('const HORSE_MARK_TIPS = '),
  ...['activeRows', 'placeCount', 'raceFactors', 'finishDist', 'canAltWin', 'canNoTrain', 'altWinRows', 'noTrainRows', 'horseMarks', 'domSortKey'].map(fnSrc),
  js.includes('function placeCountStrict(') ? fnSrc('placeCountStrict') : ''].join('\n');   // ローカルは出し直しに厳しい判定を別に持つ(12/20)
const ctx = vm.createContext({});
vm.runInContext(code + '\nglobalThis.T = {num, rankOf, activeRows, canNoTrain, noTrainRows, altWinRows, horseMarks, domSortKey};', ctx);
const { T } = ctx;

// 合成のレース: 5頭(3頭立ての複勝は2着まで)。今の勝率と補正前の勝率、CSV の2着内・3着内(専門モデルを重ねた値の代わり)
const mk = (u, now, bef, extra = {}) => ({ race_id: 'R', umaban: String(u), '平均_勝率': String(now), '調教補正前_勝率': String(bef), '平均_順位': '',
  '平均_2着内': String(Math.min(1, now * 1.8)), '平均_3着内': String(Math.min(1, now * 2.4)), '複勝着払キー': '3', '平均の温度': '1', '着順の補正_2着': '1', '着順の補正_3着': '1', ...extra });
const base = [mk(1, .40, .40), mk(2, .25, .25), mk(3, .15, .15), mk(4, .12, .12), mk(5, .08, .08)];
T.rankOf(base.map(r => +r['平均_勝率'])).forEach((k, i) => { base[i]['平均_順位'] = String(k); });

// 1) 補正前と今が同じなら、出し直しても2着内・3着内は CSV の値のまま(出し方の違いだけで動かない。Rv 指摘1)
const same = T.noTrainRows(base);
same.forEach((o, i) => {
  assert.ok(Math.abs(o['平均_2着内'] - +base[i]['平均_2着内']) < 1e-9, '補正が無いのに2着内が動いた');
  assert.ok(Math.abs(o['平均_3着内'] - +base[i]['平均_3着内']) < 1e-9, '補正が無いのに3着内が動いた');
  assert.strictEqual(o['平均_順位'], +base[i]['平均_順位']);
});

// 2) 補正前の勝率で順位が入れ替わる
const swapped = base.map((r, i) => ({ ...r, '調教補正前_勝率': String([.20, .45, .15, .12, .08][i]) }));
const out = T.noTrainRows(swapped);
assert.strictEqual(out[1]['平均_順位'], 1); assert.strictEqual(out[0]['平均_順位'], 2);
assert.ok(out[1]['平均_3着内'] > +swapped[1]['平均_3着内'], '勝率が上がった馬の3着内が上がらない');
out.forEach(o => { assert.ok(o['平均_2着内'] >= 0 && o['平均_2着内'] <= 1); });

// 3) 取消の馬は値を空にし、残りで順位を付け直す(Rv 指摘4)
const withScratch = swapped.map((r, i) => i === 2 ? { ...r, 'オッズで取消': '1' } : r);
const o3 = T.noTrainRows(withScratch);
assert.strictEqual(o3[2]['平均_順位'], null); assert.strictEqual(o3[2]['平均_勝率'], null);
assert.deepStrictEqual(o3.filter(o => o['平均_順位'] != null).map(o => o['平均_順位']).sort(), [1, 2, 3, 4]);

// 4) 補正前の列が無い古い CSV・複勝着払キーが一部だけ空のときは出し直さない(✓が効かないので押せないようにする)
const old = base.map(r => { const x = { ...r }; delete x['調教補正前_勝率']; return x; });
assert.strictEqual(T.canNoTrain(old), false); assert.strictEqual(T.noTrainRows(old), old);
const partial = base.map((r, i) => i === 0 ? { ...r, '複勝着払キー': '' } : r);
// 複勝の払いの頭数が馬によって違う(一部だけ空)ときは出し直さない(ローカルも 12/20 から placeCountStrict で同じ)
assert.strictEqual(T.canNoTrain(partial), false);

// 5) 馬記号の印: 馬記号コード 05・11・21 と、列が無い古い CSV の所属コード 3・4 の読み替え
const marks = r => (T.horseMarks(r).match(/>(.)</g) || []).map(x => x[1]).join('');
assert.strictEqual(marks({ '馬記号コード': '05' }), '地');
assert.strictEqual(marks({ '馬記号コード': '11' }), '外地');
assert.strictEqual(marks({ '馬記号コード': '21' }), '地');
// 12/20: 仕様書のコード表 2204 の組み合わせ(22 = (外)[地]、41 = (父)(外)[地]、31 = (持))。0 が落ちた 5 も 05 と読む
assert.strictEqual(marks({ '馬記号コード': '22' }), '外地');
assert.strictEqual(marks({ '馬記号コード': '41' }), '父外地');
assert.strictEqual(marks({ '馬記号コード': '31' }), '持');
assert.strictEqual(marks({ '馬記号コード': 5 }), '地');
assert.strictEqual(marks({ '馬記号コード': '00' }), '');
assert.ok(T.horseMarks({ '馬記号コード': '21' }).includes('hmark s'));
assert.strictEqual(marks({ '馬記号コード': '00' }), '');
assert.strictEqual(marks({ '所属コード': '3' }), '地');
assert.strictEqual(marks({ '所属コード': '4' }), '外');
assert.strictEqual(marks({ '所属コード': '1' }), '');

// 6) 並べ替えのキー: data-sort を先に、タイムは秒に、「-」は無し(Rv 指摘9)
assert.strictEqual(T.domSortKey({ dataset: { sort: '12.3' }, textContent: '3人気 / 12.3倍' }), 12.3);
assert.strictEqual(T.domSortKey({ dataset: {}, textContent: '1:34.5' }), 94.5);
assert.strictEqual(T.domSortKey({ dataset: {}, textContent: '-' }), null);
assert.strictEqual(T.domSortKey({ dataset: {}, textContent: '−0.4' }), -0.4);
// 6) ヘッダの飾り(その7、12/20): 一番新しい日の 見た目.csv のテーマが「牧場」のときだけ出す
{
  const el = { hidden: true };
  const c2 = vm.createContext({ document: { getElementById: id => id === 'decor' ? el : null } });
  vm.runInContext('const state = {};\n' + fnSrc('paintDecor') + '\n' + fnSrc('decorOn') + '\nglobalThis.P = paintDecor; globalThis.S = state;', c2);
  const look = (theme, at = '2090-12-01 10:00') => ({ theme, at });
  c2.S.decor = new Map([['20901201', look('牧場')], ['20901202', look('標準')]]); c2.P(); assert.strictEqual(el.hidden, true);
  c2.S.decor.set('20901203', look('牧場')); c2.P(); assert.strictEqual(el.hidden, false);
  // 12/20 Rv: 今日の 見た目.csv が60分より前のまま、発走から40分過ぎても結果の無いレースがあれば出す(当日の処理が止まったとき)
  const now = new Date(2090, 11, 4, 13, 0);
  c2.S.decor = new Map([['20901204', look('標準', '2090-12-04 11:30')]]);
  c2.S.races = new Map([['2090120406050111', [{ hasso_time: '1150' }]], ['2090120406050112', [{ hasso_time: '1530' }]]]);
  c2.S.results = new Map();
  c2.P(now); assert.strictEqual(el.hidden, false);
  c2.S.results.set('2090120406050111', [{}]); c2.P(now); assert.strictEqual(el.hidden, true);   // 結果が出ていれば出さない
  c2.S.results.delete('2090120406050111');
  c2.S.decor.set('20901204', look('標準', '2090-12-04 12:30')); c2.P(now); assert.strictEqual(el.hidden, true);   // 更新が新しい
  c2.P(new Date(2090, 11, 5, 13, 0)); assert.strictEqual(el.hidden, true);   // 今日ではない
  const decorSrc = fnSrc('paintDecor') + fnSrc('decorOn');
  for (const w of ['error', 'alert', 'fail', 'warn', 'エラー', 'アラート', '失敗']) assert.ok(!decorSrc.toLowerCase().includes(w), w);
}
console.log('予想の出し直し・馬記号・並べ替えのキー・飾り: 成功');
