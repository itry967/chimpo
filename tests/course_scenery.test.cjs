const test=require('node:test');
const assert=require('node:assert/strict');
const html=require('node:fs').readFileSync(__dirname+'/../course.html','utf8');
const settings={showTrees:{checked:true},showBuildings:{checked:true}};
const api=new Function('document','push','base','zScale',
  html.slice(html.indexOf('const courseSites='),html.indexOf('function standSpec('))+
  'return {bindScenery,scenery}');
test('景色の初期値・一括切替・部分選択',()=>{
  for(const id of ['Scenery','Goals','Trees','Buildings','Towers','Jumps'])
    assert.ok(html.includes('id="show'+id+'" checked'));
  const parent={checked:true},children=Array.from({length:5},()=>({checked:true}));
  let count=0;
  api().bindScenery(parent,children,()=>count++);
  children[0].checked=false;
  children[0].onchange();
  assert.ok(parent.indeterminate);
  for(const state of [true,false]){
    parent.checked=state;
    parent.onchange();
    assert.ok(!parent.indeterminate&&children.every(c=>c.checked===state));
  }
  assert.equal(count,3);
});
test('5場の建物と植生は独立した三角形で走路データを変更しない',()=>{
  const vertices=[];
  const {scenery}=api({querySelector:id=>settings[id.slice(1)]},(p,c)=>vertices.push(...p,...c),0,1);
  for(const name of ['東京','京都','中山','中京','阪神']){
    const d={name:name+'競馬場',turf:{},jumps:[{rail:[[1,2,3]]}]},original=structuredClone(d);
    function render(buildings,trees){
      settings.showBuildings.checked=buildings;
      settings.showTrees.checked=trees;
      vertices.length=0;
      scenery(d,{rail:[[0,0,2]]});
      assert.ok(vertices.every(Number.isFinite));
      assert.equal(vertices.length%18,0);
      return vertices.length-36;
    }
    const a=render(true,false),b=render(false,true);
    assert.ok(a>0&&b>0);
    assert.equal(render(false,false),0);
    assert.equal(render(true,true),a+b);
    assert.deepEqual(d,original);
  }
});

const kyoto=require('node:path').resolve(__dirname,'../../keiba-data/work/kyoto_course.json');
test('京都の芝A〜D・ダートのゴール板はゴールラインの延長上で内ラチの内側、騎手目線と散策の視野内',{skip:!require('node:fs').existsSync(kyoto)},()=>{
  const d=JSON.parse(require('node:fs').readFileSync(kyoto,'utf8'));
  const line=name=>html.split('\n').find(s=>s.startsWith('function '+name+'('));
  const vertices=[];
  const api=new Function('push','base',`
    const zScale=1,canvas={width:1280,height:720},jockeyFov=60,lookYaw=0,lookPitch=0;
    const document={querySelector:()=>({value:'jockey'})};
    let walk,run;
    function sampleRun(){return {xyz:run.xyz}}
    function smoothPathDirection(){return run.dir}
    ${['smoothLoop','insideRail','goalStripe','lookDirection','smoothSimulationCamera','viewMatrix','walkMatrix'].map(line).join('\n')}
    ${html.slice(html.indexOf('function goalPosition('),html.indexOf('function tower('))}
    return {smoothLoop,goalPosition,goalStripe,goalModel,camera(xyz,dir,walking){
      run={xyz,dir};
      walk={active:walking,xyz,heading:Math.atan2(dir[0],dir[1]),lookYaw:0,lookPitch:0};
      return viewMatrix();
    }};
  `)((p)=>vertices.push(p),d.goal[2]);
  for(const key of ['A','B','C','D','dirt']){
    const dirt=key==='dirt',r=api.smoothLoop(dirt?d.dirt.rail:d.turf[key].inner_rail);
    const {inner,outer}=api.goalStripe(r,null,d.goal,25);
    const mid=inner[0].map((v,i)=>(v+inner[1][i])/2);
    const [nx,nz]=inner[0].map((v,i)=>(v-outer[0][i])/25);
    const dir=inner[1].map((v,i)=>(v-inner[0][i])/1.2);
    const p=api.goalPosition(d.goal,r,d.name);
    vertices.length=0;
    api.goalModel(p,r,d.name,dirt?'dirt':'turf');
    assert.ok(vertices.length>0);
    // 12/21 ユーザーの指示: 表(KYOTO の面)がコースとスタンドを向く = アーチの面はラチに沿い、厚みはラチと直角の向き
    const along=[],across=[];
    for(const [x,y,z] of vertices){
      const a=(x-mid[0])*nx+(z-mid[1])*nz, t=(x-mid[0])*dir[0]+(z-mid[1])*dir[1];
      assert.ok(a>.25);                       // 内ラチの内側
      assert.ok(Math.abs(t)<1.8);             // ゴールラインを中心に、進む向きにアーチの幅だけ
      along.push(t);across.push(a);
    }
    assert.ok(Math.max(...along)-Math.min(...along)>1.8);    // 面はラチに沿って広がる
    assert.ok(Math.max(...across)-Math.min(...across)<.9);   // ラチと直角の向きは厚みだけ
    const eye=[mid[0]-15*dir[0]-2*nx,mid[1]-15*dir[1]-2*nz,mid[2]];
    for(const walking of [false,true]){
      const m=api.camera(eye,dir,walking);
      for(const [x,y,z] of vertices){
        const clip=i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12];
        assert.ok([0,1,2].every(i=>Math.abs(clip(i))<clip(3)));
      }
    }
  }
});

test('京都の選択と公開版の模型ファイル検索',async()=>{
  assert.match(html,/<option value="kyoto">京都<\/option>/);
  const calls=[];
  const load=new Function('courseFind','COURSE_ROOT','COURSE_API','courseSession','fetch',
    html.slice(html.indexOf('async function fetchCourseData('),html.indexOf("document.querySelector('#courseLogin').onclick"))+
    'return fetchCourseData')(
    async(parent,name)=>{calls.push([parent,name]);return {id:name}},
    'root','mock',()=>({token:'test'}),async url=>({ok:true,json:()=>url}));
  assert.match(await load('kyoto'),/^mock\/kyoto_course\.json\?alt=media/);
  assert.deepEqual(calls,[['root','course_models'],['course_models','kyoto_course.json']]);
  assert.ok(require('../sim/race_sim.js').supportsRace('kyoto',{'芝ダ':'芝','距離':1600}));
});
