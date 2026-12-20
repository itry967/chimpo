const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const js = fs.readFileSync('assets/js/predictions.js', 'utf8');
const extract = (start, end) => js.slice(js.indexOf(start), js.indexOf(end, js.indexOf(start)));
const values = new Map(), controls = new Map();
const box = {
  querySelector(key) { if (!controls.has(key)) controls.set(key, {}); return controls.get(key); },
  querySelectorAll() { return []; }, addEventListener() {}
};
const ctx = vm.createContext({
  document: {querySelector: () => box, addEventListener() {}}, window: {}, state: {info:new Map(), marks:{}},
  localStorage: {getItem:k=>values.get(k), setItem:(k,v)=>values.set(k,v), removeItem:k=>values.delete(k)},
  renderRace() {}, esc: String, num:v=>v == null || v === '' ? null : Number(v),
  jockeyOf() { return ''; }, controls
});
vm.runInContext(extract('const racePopouts =', '// 入力中とみなす要素') +
  extract('function marksOf(', 'const MODELS_OF') +
  extract('function horseRating(r)', '// 騎手名: 予想 CSV') +
  extract('function ratingConf(', 'function cdot('), ctx);
const run = s => vm.runInContext(s,ctx);
run("var rid='2019010105050101', rows=[1,2,3].map(umaban=>({umaban,horse_name:'合成馬',race_id:rid,馬レーティング:.4})); state.races=new Map([[rid,rows]]);");
ctx.MARKS = ['◎'];
assert.match(run("renderMyPred(rid,rows)"),/最初のコーナー/);
assert.doesNotMatch(run("renderMyPred(rid,rows)"),/data-mp="pace.first"/);
for (const [i, u] of ["3","1","2"].entries()) {
  assert.ok(run("renderMyPred(rid,rows)").includes(`data-mp="top3.${i}"`));
  run(`myPredSet(rid,"top3.${i}","${u}")`);
}
run("setupMyPred(rid,rows); controls.get('.mp-mode').onchange({target:{value:'detail'}})");
assert.match(run("renderMyPred(rid,rows)"),/data-mp="pace.first"/);
for (const [i,u] of ["3","1","2"].entries()) {
  const select = run("renderMyPred(rid,rows)").split(`data-mp="top3.${i}"`)[1].split("</select>")[0];
  assert.ok(select.includes(`value="${u}" selected`));
}
run("for(const r of rows) myPredSet(rid,'horses.'+r.umaban+'.pos.c4.n',String(r.umaban),rows);myPredSet(rid,'horses.3.pos.c4.n','1',rows)");
assert.equal(run("Object.values(loadMyPred(rid).horses).map(h=>h.pos.c4.n).join()"),"2,3,1");
assert.equal(run("loadMyPred(rid).adjusted['horses.1.pos.c4.n']"),true);
run("myPredSet('other','memo','保持');setMark(rid,'1','◎');window.confirm=()=>false;controls.get('.mp-clear').onclick()");
assert.equal(run("markOf(rid,'1')"),'◎');
run("window.confirm=()=>true;controls.get('.mp-clear').onclick()");
assert.equal(run("Object.keys(loadMyPred(rid).horses).length"),0);
assert.equal(run("markOf(rid,'1')"),'');
assert.equal(run("loadMyPred('other').memo"),'保持');
run("var shown='';showRatingModal=(title,content)=>{shown=content};horseRatingModal(rows[0],{})");
assert.match(run("shown"),/60.0/);
assert.match(run("ratingConf(rows[0],'馬レーティング')"),/確度不明/);
run("state.jraRate=new Map([[rid,new Map([['1',{JRA風_前日まで:85,JRA風_走数:5,確度:'高'}]])]]);horseRatingModal(rows[0],{})");
assert.match(run("shown"),/85.0/);
assert.match(run("ratingConf(rows[0],'馬レーティング')"),/●/);
