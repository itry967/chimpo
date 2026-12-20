const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const work=path.resolve(__dirname,'../../keiba-data/work');
const html=fs.readFileSync(__dirname+'/../course.html','utf8');
const settings={showBuildings:false,showVision:false,showTrees:true};
const vertices=[];
const {scenery,standSpec,courseSites,visions,jumpPosition}=new Function('document','push','base','zScale',
 html.slice(html.indexOf('const courseSites='),html.indexOf('function hanshinStand('))+
 'return {scenery,standSpec,courseSites,visions,jumpPosition}')(
 {querySelector:id=>({checked:settings[id.slice(1)]})},p=>vertices.push(p),0,1);

function read(name){
 const file=path.join(work,['kyoto','nakayama'].includes(name)?'':'geo_ref',name+'_course.json');
 return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
}
const distance=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const nakayama=read('nakayama');
test('中山の12距離を座標から再積算し、発走・100m標・ゴールを照合',{skip:!nakayama},()=>{
 const d=nakayama;
 assert.equal(Object.keys(d.jump_routes).length,12);
 for(const m of [2700,2710,2880,3030,3200,3210,3350,3370,3570,4100,4250,4260]){
  const r=d.jump_routes[m];
  let total=0;
  for(let i=1;i<r.center.length;i++){
   const a=r.center[i-1],b=r.center[i],step=distance(a,b);
   assert.ok(step>0&&step<5&&Math.abs(a[2]-b[2])<1);
   if(i>1){
    const prev=r.center[i-2];
    assert.ok((a[0]-prev[0])*(b[0]-a[0])+(a[1]-prev[1])*(b[1]-a[1])>0);
   }
   total+=step;
   assert.ok(Math.abs(total-r.meters[i])<.001);
  }
  assert.ok(Math.abs(total-m)<.01);
  assert.deepEqual(jumpPosition(d,m,0),r.start);
  assert.equal(r.poles.length,Math.ceil(m/100)-1);
  for(const p of r.poles)assert.ok(distance(p.xyz,jumpPosition(d,m,m-p.remain_m))<.002);
  const end=jumpPosition(d,m,m);
  if(r.finish==='dirt'){
   assert.ok(d.dirt.rail.some(p=>distance(p,end)<.001));
   assert.equal(distance(end,d.goal),Math.min(...d.dirt.rail.map(p=>distance(p,d.goal))));
  }else assert.deepEqual(end,d.goal);
 }
});
test('障害経路選択は発走からゴールまでの開いた線を描き、非表示もできる',{skip:!nakayama},()=>{
 const lines=[],marks=[],select={replaceChildren(...items){this.items=items},add(o){this.items.push(o)}};
 const toggle={checked:true};
 const api=new Function('document','Option','lines','base','zScale','build',
  html.slice(html.indexOf('function jumpPosition('),html.indexOf('function scenery('))+
  'return {setupJumpRoute,showJumpRoute}')(
  {querySelector:s=>s==='#jumpRoute'?select:toggle},function(text,value){this.value=value},lines,0,1,()=>{});
 api.setupJumpRoute(nakayama);
 assert.equal(select.items.length,13);
 select.value='4260';
 const draw=()=>api.showJumpRoute(nakayama,p=>marks.push(p));
 draw();
 assert.equal(lines.length,12*(nakayama.jump_routes[4260].center.length-1));
 assert.deepEqual(marks[0],nakayama.jump_routes[4260].start);
 assert.deepEqual(marks[1],nakayama.goal);
 toggle.checked=false;
 lines.length=0;
 draw();
 assert.equal(lines.length,0);
 const {jump_routes,jumps,jump_obstacles,...legacy}=nakayama;
 toggle.checked=true;
 api.setupJumpRoute(legacy);
 api.showJumpRoute(legacy,()=>assert.fail('障害なし'));
 assert.equal(lines.length,0);
 assert.ok(Number.isFinite(scenery(legacy,legacy.turf.A)));
 assert.ok(select.hidden);
});
test('中山の坂路高低差・走路幅・大障害とグランドジャンプの飛越順',{skip:!nakayama},()=>{
 const d=nakayama,events=new Map(d.jump_obstacles.map(o=>[String(o.xyz),o.number]));
 for(const j of d.jumps){
  for(let i=0;i<j.center.length;i++)assert.ok(Math.abs(distance(j.rail[i],j.outer[i])-j.width_m)<.002);
  if(!j.bank)continue;
  const {number:n,left:l,right:r,bottom:b}=j.bank;
  const h=Math.max(j.center[l][2],j.center[r][2])-j.center[b][2];
  assert.ok(Math.abs(h-[0,3.57,5.30,4.74][n])<.01);
  assert.ok(Math.abs(j.meters[r]-j.meters[l]-[0,78,113,92][n])<2);
  const [down,up]=[[8,19],[12,11],[12,8]][n-1];
  for(const [k,slope] of [[l,down],[r,up]]){
   assert.ok(Math.abs(j.center[k][2]-j.center[b][2]-Math.abs(j.meters[k]-j.meters[b])/slope)<.003);
  }
  events.set(String(j.center[b]),-n);
 }
 for(const m of [4100,4250,4260]){
  const sequence=d.jump_routes[m].center.map(p=>events.get(String(p))).filter(Boolean);
  assert.deepEqual(sequence,[5,1,2,3,-1,-2,6,5,-3,-2,7,2,3,-1,...(m===4100?[4,-3,5]:[8,9,10])]);
 }
});

for(const name of ['tokyo','nakayama','hanshin','chukyo','kyoto']){
 const d=read(name);
 test(name+' 全樹冠と走路・建物の離隔、ターフビジョンの切替',{skip:!d},()=>{
  function render(trees,vision){
   settings.showTrees=trees;settings.showVision=vision;
   vertices.length=0;
   scenery(d,d.turf.A);
   assert.ok(vertices.every(p=>p.every(Number.isFinite)));
   return vertices.slice(6);
  }
  assert.ok(html.includes('id="showVision" checked'));
  assert.equal(render(false,false).length,0);
  const panels=visions(d.name);
  assert.ok(panels.length>=1&&panels.length<=2);
  assert.equal(render(false,true).length,panels.length*5*36);
  const trees=render(true,false);
  assert.ok(trees.length>0&&trees.length%54===0);
  const paths=[];
  function add(a,r,closed=true){
   if(!a?.length)return;
   for(let i=1;i<a.length+Number(closed);i++){
    const p=a[i-1],q=a[i%a.length];
    paths.push([p,q,r]);
   }
  }
  const chutes=Object.values(d.chutes||{}).flat();
  for(const t of [...Object.values(d.turf),d.dirt]){
   add(t.rail,t===d.dirt?25:41);add(t.inner_rail,32);add(t.outer_rail,32);
   chutes.push(...(t.chutes||[]));
  }
  for(const ch of chutes){
   add(ch.quad,22);
   for(const k of ['inner','outer','dirt_inner','dirt_outer','turf_inner','turf_outer'])add(ch[k],22,false);
  }
  for(const j of d.jumps||[])j.center?add(j.center,j.width_m/2,false):add(j.rail,30);
  const site=courseSites[d.name], [ox,oy,sx,sy]=site.map,s=standSpec(d);
  const boxes=[[s.cx,s.cy,s.length,s.depth,Math.atan2(s.ty,s.tx)],
   ...site.roofs.map(([u,v,w,l,h,a=0])=>[(u-ox)*sx,(oy-v)*sy,w,l,a*Math.PI/180]),
   ...panels.map(([x,y,w,h,a])=>[x,y,w,5,a])];
  for(let i=0;i<trees.length;i+=54){
   const x=trees[i+14][0],y=trees[i+14][2],radius=trees[i+12][0]-x;
   assert.ok(radius>=3&&radius<=6);
   for(const [p,q,r] of paths){
    const dx=q[0]-p[0],dy=q[1]-p[1],u=x-p[0],v=y-p[1];
    const t=Math.min(1,Math.max(0,(u*dx+v*dy)/(dx*dx+dy*dy||1)));
    assert.ok((u-dx*t)**2+(v-dy*t)**2>=(r+radius+3)**2);
   }
   for(const [u,v,w,l,a] of boxes){
    const c=Math.cos(a),b=Math.sin(a);
    assert.ok(Math.abs((x-u)*c+(y-v)*b)>=w/2+radius+3||Math.abs((y-v)*c-(x-u)*b)>=l/2+radius+3);
   }
  }
  console.log(name,trees.length/54);
 });
}
test('Nakayama flights and remaining metres',{skip:!nakayama},()=>{
 const common=[5,1,2,3,6,5,7,2,3];
 for(const [key,r] of Object.entries(nakayama.jump_routes)){
  const m=+key;
  const prefix=m===3570?[5,1,2,3]:m>=3200?[1,2,3]:m>=2880?[3]:[];
  const order=[...(m>=4100?common:[...prefix,4,5,1,2,3]),...(r.finish==='outer'?[8,9,10]:[4,5])];
  assert.deepEqual(r.flights.map(o=>o.number),order);
  let prev=m;
  for(const {number,remain_m} of r.flights){
   assert.ok(remain_m>0&&remain_m<prev);
   assert.ok(distance(jumpPosition(nakayama,m,m-remain_m),nakayama.jump_obstacles[number-1].xyz)<.002);
   prev=remain_m;
  }
  if(m>=4100)assert.deepEqual(r.flights.map(o=>Math.round(o.remain_m)),m===4100?
   [4044,3675,3558,3377,2742,2319,1699,1496,1314,895,509]:
   [4194,3824,3708,3526,2891,2469,1848,1645,1464,1021,723,165]);
 }
});
