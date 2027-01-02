const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const work=path.resolve(__dirname,'../../keiba-data/work');
const html=fs.readFileSync(__dirname+'/../course.html','utf8');
const settings={showBuildings:false,showVision:false,showTrees:true,showPaddock:false};  // パドック(12/24〜)はラチの関数を使うので、木の確かめでは描かない
const vertices=[];
// visions はビューアの data(読み込んだコース)を見るので、setData で渡す(12/23〜)。
const {scenery,standSpec,courseSites,visions,jumpPosition,siteFromData,setData}=new Function('document','push','base','zScale',
 'let data=null;'+html.slice(html.indexOf('const courseSites='),html.indexOf('function hanshinStand('))+
 'return {scenery,standSpec,courseSites,visions,jumpPosition,siteFromData,setData:v=>{data=v}}')(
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
 api.setupJumpRoute({});
 assert.ok(select.hidden);
});
test('中山の坂路高低差・走路幅・大障害とグランドジャンプの飛越順',{skip:!nakayama},()=>{
 const d=nakayama,lines=[...d.jump_obstacles.map(o=>[o.number,o.xyz,o.angle])];
 for(const j of d.jumps){
  for(let i=0;i<j.center.length;i++){const w=j.widths?j.widths[i]:j.width_m;assert.ok(Math.abs(distance(j.rail[i],j.outer[i])-w)<.01&&w>=15.9&&w<=28.1)}
  if(!j.bank)continue;
  const {number:n,left:l,right:r,bottom:b}=j.bank;
  const h=Math.max(j.center[l][2],j.center[r][2])-j.center[b][2];
  assert.ok(Math.abs(h-[0,3.57,5.30,4.74][n])<.01);
  assert.ok(Math.abs(j.meters[r]-j.meters[l]-[0,78,113,92][n])<2);
  const [down,up]=[[8,19],[12,11],[12,8]][n-1];
  for(const [k,slope] of [[l,down],[r,up]]){
   assert.ok(Math.abs(j.center[k][2]-j.center[b][2]-Math.abs(j.meters[k]-j.meters[b])/slope)<.003);
  }
  const p=j.center[b-1],q=j.center[b+1];lines.push([-n,j.center[b],Math.atan2(q[1]-p[1],q[0]-p[0])+Math.PI/2]);
 }
 for(const m of [4100,4250,4260]){
  // 走る線は走路の中心ではないので、障害・谷底を横切る線を越えた順で見る
  const c=d.jump_routes[m].center,sequence=[];
  for(let i=1;i<c.length;i++)for(const [k,o,a] of lines){if(k>=8&&m===4100)continue;const n=p=>-(p[0]-o[0])*Math.sin(a)+(p[1]-o[1])*Math.cos(a);if((n(c[i-1])>0)!==(n(c[i])>0)&&distance(c[i],o)<13)sequence.push(k)}
  assert.deepEqual(sequence,[5,1,2,3,-1,-2,6,5,-3,-2,7,2,3,-1,...(m===4100?[4,-3,5]:[8,9,10])]);
 }
});

for(const name of ['tokyo','nakayama','hanshin','chukyo','kyoto']){
 const d=read(name);
 test(name+' 全樹冠と走路・建物の離隔、ターフビジョンの切替',{skip:!d},()=>{
  // 写真から拾った木(scenery.trees)は course_scenery.test.cjs で確かめる。ここは並木(rows)の除外の確かめなので、木の点を外して描く(12/23〜)。
  // 写真の地面の色の格子(12/23〜)も外す(地面は最初の 6 頂点だけにする)
  const dd={...d,scenery:d.scenery&&{...d.scenery,trees:[],big_trees:[],ground:undefined}};  // 目印の大木(中山の池の木など、12/24〜)も外す
  setData(dd);
  function render(trees,vision){
   settings.showTrees=trees;settings.showVision=vision;
   vertices.length=0;
   scenery(dd,d.turf.A);
   assert.ok(vertices.every(p=>p.every(Number.isFinite)));
   return vertices.slice(6);
  }
  assert.ok(html.includes('id="showVision" checked'));
  assert.equal(render(false,false).length,0);
  const panels=visions(d.name);
  assert.ok(panels.length>=1&&panels.length<=2);
  // 脚つきの画面は箱 5 個。地面まで続く着順盤(中山の右側)は面が多い
  const plain=panels.filter((_,i)=>!d.scenery?.vision_styles?.[i]).length,n=render(false,true).length,each=180+438,mural=d.name==='東京競馬場'?42:0;  // 画面の中身(馬の映像と着順、12/26〜)は 438 頂点、東京の裏の壁画は 42 頂点
  assert.ok(plain===panels.length?n===plain*each+mural:n>plain*each&&(n-plain*each)%36===0,'ターフビジョンの面 '+n);
  const trees=render(true,false);
  // 12/23〜 外周の並木もデータの木(scenery.trees)にしたので、ビューアが並木から作る木が無い場もある
  if(!trees.length){assert.equal((siteFromData(dd)?.rows||[]).length,0);return}
  assert.ok(trees.length%54===0);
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
  const site=siteFromData(dd)||courseSites[d.name], [ox,oy,sx,sy]=site.map,s=standSpec(d);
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
   assert.ok(distance(jumpPosition(nakayama,m,m-remain_m),nakayama.jump_obstacles[number-1].xyz)<nakayama.jump_obstacles[number-1].span_m/2+.01);
   prev=remain_m;
  }
  if(m>=4100)assert.deepEqual(r.flights.map(o=>Math.round(o.remain_m)),m===4100?
   [3937,3570,3457,3292,2649,2247,1660,1477,1311,886,505]:
   (nakayama.rail_photo?[4082,3716,3603,3437,2794,2392,1805,1622,1457,1018,725,165]:[4090,3724,3611,3445,2803,2401,1814,1630,1465,1023,725,165]));
 }
});
function jumpSurfaces(d){
 const source=['courseColor','smoothLoop','railNormal','fitTurfEdge','turfEdgeRange','drawChute','clipChukyoGrass','hanshinDirtChuteBands','sampleOpenLine'].map(name=>html.split('\n').find(l=>l.startsWith('function '+name+'('))).join('\n');
 const {smoothLoop,railNormal,fitTurfEdge,turfEdgeRange,drawChute,jumpMesh}=new Function('data','document',
  source+'\n'+html.slice(html.indexOf('function jumpMesh('),html.indexOf('function build(d)'))+
  'return {smoothLoop,railNormal,fitTurfEdge,turfEdgeRange,drawChute,jumpMesh}')(d,{querySelector:()=>({checked:true})});
 const bands=[],grass=[],t=d.turf.A;
 function close(a){const p=smoothLoop(a);return [...p,p[0]]}
 function band(a,b,c,closed=true){bands.push([closed?close(a):a,closed?close(b):b,c])}
 band(t.inner_rail,fitTurfEdge(t.inner_rail,d.turf.inner_band,...turfEdgeRange(d.turf,'inner')),'turf');
 band(t.outer_rail,fitTurfEdge(t.outer_rail,d.turf.outer_band,...turfEdgeRange(d.turf,'outer')),'turf');
 band(d.dirt.rail,d.dirt.outer,'dirt');
 for(const ch of t.chutes)drawChute(ch,'turf',band,d.dirt.outer);
 for(const ch of d.dirt.chutes)drawChute(ch,'dirt',band,d.dirt.outer);
 jumpMesh(d.jumps,bands,t=>grass.push(t));
 return {bands,grass};
}
test('Nakayama jump triangles have no positive-area overlap with flat tracks',{skip:!nakayama},()=>{
 const {bands,grass}=jumpSurfaces(nakayama);
 const box=t=>({t,x:Math.min(...t.map(p=>p[0])),X:Math.max(...t.map(p=>p[0])),y:Math.min(...t.map(p=>p[1])),Y:Math.max(...t.map(p=>p[1]))});
 const flat=[];
 for(const [a,b] of bands)for(let i=1;i<Math.min(a.length,b.length);i++)
  flat.push(box([a[i-1],a[i],b[i-1]]),box([a[i],b[i],b[i-1]]));
 // Independent separating-axis test. Touching at an edge is allowed.
 function separated(t,u){
  return t.some(([x,y],i)=>{
   const [a,b]=t[(i+1)%3],project=p=>(a-x)*(p[1]-y)-(b-y)*(p[0]-x);
   const v=t.map(project),w=u.map(project);
   return Math.max(...v)<=Math.min(...w)+1e-7||Math.max(...w)<=Math.min(...v)+1e-7;
  });
 }
 assert.ok(grass.length>1000);
 for(const t of grass){
  const a=box(t);
  for(const b of flat)if(a.x<b.X&&b.x<a.X&&a.y<b.Y&&b.y<a.Y)
   assert.ok(separated(t,b.t)||separated(b.t,t));
 }
});
test('4100m six valleys and smooth return from the hedge',{skip:!nakayama},()=>{
 const r=nakayama.jump_routes[4100],hits=[];
 for(const [i,p] of r.center.entries()){
  for(const j of nakayama.jumps)if(j.bank&&i&&distance(p,j.center[j.bank.bottom])<13){const a=j.center[j.bank.bottom-1],b=j.center[j.bank.bottom+1],o=j.center[j.bank.bottom],n=q=>(q[0]-o[0])*(b[0]-a[0])+(q[1]-o[1])*(b[1]-a[1]);if((n(p)>0)!==(n(r.center[i-1])>0))
   hits.push([j.bank.number,Math.round(4100-r.meters[i])])}
  if(i<2)continue;
  const a=r.center[i-2],b=r.center[i-1];
  assert.ok(((b[0]-a[0])*(p[0]-b[0])+(b[1]-a[1])*(p[1]-b[1]))>.93*distance(a,b)*distance(b,p));
  assert.ok(Math.abs(p[2]-b[2])<.16*distance(b,p));
 }
 assert.deepEqual(hits,[[1,3123],[2,2863],[3,2041],[2,1854],[1,1143],[3,708]]);
});
const {courseTerrain,jumpRailGap}=new Function(html.slice(html.indexOf('function courseTerrain('),html.indexOf('function scenery('))+
 'return {courseTerrain,jumpRailGap}')();
test('flat course keeps the dirt rail until a jump route is selected',{skip:!nakayama},()=>{
 const r=nakayama.dirt.rail,mask=r.map((_,i)=>i===0);
 assert.equal(jumpRailGap(nakayama,'',r,mask),mask);
 const open=jumpRailGap(nakayama,'4100',r,mask);
 assert.ok(open[0]&&open.filter(Boolean).length>5&&open.some(x=>!x));
});
test('terrain follows both edges and supports roof walls',()=>{
 const rows=Array.from({length:41},(_,i)=>[i*2,0,10+i*.02]);
 const terrain=courseTerrain([...rows,...rows.map(([x,y,h])=>[x,25,h])],10,1);
 for(const [x,y,h] of rows)for(const v of [0,25]){
  const gap=h-10-terrain.at(x,v);
  assert.ok(gap>0&&gap<.13);
 }
 const d={name:'中山競馬場',turf:{},stand:{cx:0,cy:0}},previous={...settings};
 try{
  Object.assign(settings,{showBuildings:true,showVision:false,showTrees:false});
  vertices.length=0;
  scenery(d,{rail:rows},terrain);
  assert.ok(vertices.length>6);
  for(const [x,y,z] of vertices.slice(6,8))assert.equal(y,terrain.at(x,z));
 }finally{Object.assign(settings,previous)}
});
test('Nakayama 2500 follows the outer rail from an offset gate through the merge',{skip:!nakayama},()=>{
 const source=['sampleRun','smoothLoop','railWinding','turfCourse','useOuterEntry','chuteFor','tokyoTurfChute','sampleOpenLine','smoothCourseTransitions','refineCoursePath','extendRacePath'].map(name=>html.split('\n').find(l=>l.startsWith('function '+name+'('))).join('\n');
 const api=new Function(source+'\n'+html.match(/function smoothNakayamaMerge\([\s\S]*?\n}/)[0]+
 html.slice(html.indexOf('function measuredPath('),html.indexOf('function startRun('))+
 'return {calibrateCourses,makeCoursePath,sampleRun,smoothLoop,smoothNakayamaMerge}')();
 const d=api.calibrateCourses(structuredClone(nakayama)),t=d.turf.A;
 const r=api.makeCoursePath(d,'A',2500,'turf');
 assert.ok(Math.abs(r.total-2500)<.001);
 const outer=d.rail_photo?api.smoothLoop(t.outer_rail):api.smoothNakayamaMerge(api.smoothLoop(t.outer_rail),api.smoothLoop(t.inner_rail),t.outer_poles);
 const start=r.points[0],gate=api.sampleRun(r,8/2500).xyz;
 const heading=(a,b)=>Math.atan2(a[1]-b[1],a[0]-b[0])*180/Math.PI;
 assert.ok(Math.abs(heading(start,gate)-(nakayama.rail_photo?33:21))<3);// 外回りを写真の線へ寄せて(2027-01-02)、2500m の発走の向きが 21 度から 33 度前後に変わった
 const nearest=p=>outer.reduce((i,q,j)=>distance(q,p)<distance(outer[i],p)?j:i,0);
 const first=nearest(start),a=outer[first],b=outer[first+100];
 const long=api.makeCoursePath(d,'A',2600,'turf');
 assert.ok(Math.abs(long.total-2600)<.001);
 const j=nearest(long.points[0]);
 assert.ok(j>first&&j<first+100&&distance(outer[j],long.points[0])<1.5);
 for(let i=first+5;i<first+100;i++){
  const p=outer[i];
  const deviation=Math.abs((p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]))/distance(a,b);
  if(d.rail_photo)assert.ok(deviation<2.6&&Math.abs(heading(p,outer[i+1])-heading(outer[i-1],p))<1);else assert.ok(deviation<.35&&Math.abs(heading(p,outer[i+1])-heading(a,b))<1);
 }
 let prev;
 for(let m=0;m<=250;m++){
  const p=api.sampleRun(r,m/2500).xyz;
  const gap=Math.min(...outer.map(q=>distance(p,q)));
  assert.ok(gap>.85&&gap<5.5&&(!m?gap>4.5:true),m+'m '+gap);
  if(prev)assert.ok(distance(prev,p)>.99);
  prev=p;
 }
});
test('中山の障害コースの1周・大障害の発走が公表に合い、走る線が走路の中にある',{skip:!nakayama},()=>{
 const J=id=>nakayama.jumps.find(j=>j.id===id),len=a=>a.slice(1).reduce((t,p,i)=>t+distance(p,a[i]),0);
 const lap=['west','northwest','north','east','south','bend','fourth'].reduce((t,k)=>t+len(J(k).run),0);
 assert.ok(Math.abs(lap-1456.4)<4,'公表の1周 1456.4m と '+lap);
 // 発走は3コーナー手前の芝の上(ダートの外)。前はダートを渡ったあとの55m先が5号だった
 const r=nakayama.jump_routes[4100],inside=(p,o)=>{let c=false;for(let i=0,j=o.length-1;i<o.length;j=i++)if((o[i][1]>p[1])!==(o[j][1]>p[1])&&p[0]<(o[j][0]-o[i][0])*(p[1]-o[i][1])/(o[j][1]-o[i][1])+o[i][0])c=!c;return c};
 assert.ok(!inside(r.start,nakayama.dirt.outer)&&4100-r.flights[0].remain_m>120);
 // 急な折れが無い(8m ごとの向きの変わりから半径 30m 以上)
 for(const k of [2700,4100,4260])for(let m=8;m<k-8;m+=4){const [a,b,c]=[m-8,m,m+8].map(v=>jumpPosition(nakayama,k,v)),x=Math.atan2(b[1]-a[1],b[0]-a[0]),y=Math.atan2(c[1]-b[1],c[0]-b[0]);assert.ok(Math.abs(Math.atan2(Math.sin(y-x),Math.cos(y-x)))<8/30,k+' '+m)}
});
test('障害の試走: 距離は経路どおり、障害の上だけ高くなる。中山だけで選べる',{skip:!nakayama},()=>{
 const {jumpCoursePath,jumpRunDistances}=new Function(html.slice(html.indexOf('function jumpPosition('),html.indexOf('function setupJumpRoute('))+'return {jumpCoursePath,jumpRunDistances}')();
 assert.equal(jumpRunDistances(nakayama).length,12);
 assert.deepEqual(jumpRunDistances({name:'東京競馬場',jump_routes:{3000:{}}}),[]);
 assert.throws(()=>jumpCoursePath(nakayama,1800),/障害の経路/);
 for(const k of [2700,4100,4260]){
  const p=jumpCoursePath(nakayama,k);
  assert.ok(Math.abs(p.total-k)<.01&&p.points.length===p.lengths.length);
  let sum=0;for(let i=1;i<p.points.length;i++){assert.ok(p.lengths[i]>p.lengths[i-1]);sum+=distance(p.points[i],p.points[i-1])}
  assert.ok(Math.abs(sum-k)<.5,'座標から積んだ距離 '+sum);
  for(const f of nakayama.jump_routes[k].flights){const i=p.lengths.findIndex(v=>v>=k-f.remain_m-1e-6),up=p.points[i][2]-jumpPosition(nakayama,k,p.lengths[i])[2];assert.ok(Math.abs(up-nakayama.jump_obstacles[f.number-1].h)<.02)}
  const lift=p.points.filter((q,i)=>q[2]-jumpPosition(nakayama,k,p.lengths[i])[2]>.001).length;assert.ok(lift<=nakayama.jump_routes[k].flights.length*24);
 }
});
