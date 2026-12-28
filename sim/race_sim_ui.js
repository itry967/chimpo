/* コース模型のレース再現画面。計算は race_sim.js に任せ、ここは CSV 読込と表示だけを担当する。 */
(function () {
  'use strict';
  const query = new URLSearchParams(location.search), raceId = query.get('race'), day = query.get('day') || raceId?.slice(0, 8);
  const inferredVenue = ({'05':'tokyo','06':'nakayama','07':'chukyo','08':'kyoto','09':'hanshin','10':'kokura','03':'fukushima','04':'niigata','02':'hakodate','01':'sapporo'})[raceId?.slice(8,10)], requestedVenue = query.get('venue');
  const venue = ['tokyo','nakayama','chukyo','kyoto','hanshin','kokura','fukushima','niigata','hakodate','sapporo'].includes(requestedVenue) ? requestedVenue : inferredVenue;
  if (!raceId || !day || !window.RaceSim) return;
  const $ = id => document.getElementById(id), capColors = ['#fff','#111','#d22','#2684d8','#e7c62c','#49a64b','#ef8e31','#ef8ec0'];
  if (!venue) { $('status').textContent='この競馬場には模型がありません'; return; }
  const csv = text => {
    const out=[], rows=[]; let row=[], cell='', quoted=false;
    for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++}else if(c==='"')quoted=false;else cell+=c}else if(c==='"')quoted=true;else if(c===','){row.push(cell);cell=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);cell='';if(row.length>1||row[0])rows.push(row);row=[]}else cell+=c}if(cell||row.length){row.push(cell);rows.push(row)}if(!rows.length)return out;const head=rows.shift().map(x=>x.replace(/^\uFEFF/,''));return rows.map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
  };
  const state = { plan:null, path:null, input:null, time:0, endTime:0, last:0, paused:true, selected:null, rows:new Map(), mode:'prediction' };
  const regularAdvance = advanceRun;
  function simulationFiles(list, date, rid) {
    const jyo = {'05':'東京','06':'中山','07':'中京','08':'京都','09':'阪神','10':'小倉','03':'福島','04':'新潟','02':'函館','01':'札幌'}[rid.slice(8,10)], raceNo=String(Number(rid.slice(-2))).padStart(2,'0');
    const dayPrefix=`${date}/`, racePrefix=`${date}/${jyo}_${raceNo}R/`;
    const inDay = f => f.path.replace(/\\/g,'/').startsWith(dayPrefix);
    const inRace = f => f.path.replace(/\\/g,'/').startsWith(racePrefix);
    const info=list.find(f=>inDay(f)&&/(?:^|\/)レース情報(?:_|\.csv)/.test(f.path));
    const pred=list.find(f=>inRace(f)&&/(?:^|\/)予想_[^/]+\.csv$/.test(f.path));
    const time=list.find(f=>inRace(f)&&/(?:^|\/)タイム_[^/]+\.csv$/.test(f.path));
    const result=list.find(f=>inRace(f)&&/(?:^|\/)結果_[^/]+\.csv$/.test(f.path));
    const review=list.find(f=>inRace(f)&&/(?:^|\/)回顧_[^/]+\.csv$/.test(f.path));
    const pace=list.find(f=>inRace(f)&&/(?:^|\/)各馬のペース_[^/]+\.csv$/.test(f.path));   // 結果の再現の隊列(1Fごとの先頭との差、12/28)
    return [info,pred,time,result,review,pace].filter(Boolean);
  }
  function lateralPosition(path, s, distance, lat, direction='左') {
    const q = racePathSample(path, s, distance), d=q.direction, n=Math.hypot(d[0],d[1])||1;
    // 走行線は内ラチから約1m。外側は左回りでは進行方向の右、右回りでは左。
    const outside=String(direction).includes('右')?-1:1;
    return { xyz:[q.xyz[0]+outside*d[1]/n*(lat-1), q.xyz[1]-outside*d[0]/n*(lat-1), q.xyz[2]], direction:d };
  }
  // ゴール(s = distance)までは経路を distance に合わせて伸び縮みさせ、ゴールの先は延ばした経路(extendRacePath)の上をそのまま進む。
  function racePathSample(path, s, distance) {
    const raceLength=path.raceLength||path.total, target=s<=distance ? raceLength*Math.max(0,s)/distance : raceLength+(s-distance);
    return sampleRun(path, Math.max(0,Math.min(1,target/path.total)));
  }
  function racePathDirection(path, s, distance) {
    const before=racePathSample(path,s-12,distance).xyz, after=racePathSample(path,s+12,distance).xyz;
    return [after[0]-before[0],after[1]-before[1],after[2]-before[2]];
  }
  function smoothRaceDirection(s) { return racePathDirection(state.path, s, state.plan.distance); }
  // 2026-12-06 ユーザーの指示「各馬のその時点・レース通して走行距離（m）と現在・平均速度を表示して」。
  // 走った道のりは、計算の刻みごとの位置(走行線 + 内ラチからの横の位置。外を回れば長くなる)を積み上げる。
  // 横の向きは画面の馬の向きと同じ滑らかな向き(12m の幅)を使い、折れ線の角での飛びを数えない。ゴールの後は数えない。
  function travelPoint(s, lat, D, direction, path=state.path) {
    const q=racePathSample(path,Math.min(s,D),D).xyz, d=racePathDirection(path,Math.min(s,D),D), n=Math.hypot(d[0],d[1])||1, outside=String(direction).includes('右')?-1:1;
    return [q[0]+outside*d[1]/n*(lat-1), q[1]-outside*d[0]/n*(lat-1), q[2]];
  }
  function travelTable(plan, direction, path=state.path) {
    const D=plan.distance, out=new Map();
    // 時間刻みの間でも走行線の各頂点を通過する。横位置は描画と同じ線形補間。
    const scale=(path.raceLength||path.total)/D;
    const frames=path.points.map((q,i)=>{
      const d=racePathDirection(path,path.lengths[i]/scale,D),n=Math.hypot(d[0],d[1])||1;
      const side=String(direction).includes('右')?-1:1;
      return [side*d[1]/n,-side*d[0]/n];
    });
    for (const h of plan.horses) {
      const cum=new Float64Array(h.s.length), finish=h.finishTime/plan.dt;
      let prev=travelPoint(h.s[0],h.lat[0],D,direction,path), total=0, j=1;
      const add=p=>{total+=Math.hypot(p[0]-prev[0],p[1]-prev[1],p[2]-prev[2]);prev=p};
      for(let k=1;k<h.s.length;k++){
        if(k-1<finish){
          const a=h.s[k-1],b=h.s[k],end=k>=finish?D:Math.min(b,D);
          const lat=u=>h.lat[k-1]+u*(h.lat[k]-h.lat[k-1]);
          while(j<path.lengths.length&&path.lengths[j]<=a*scale)j++;
          while(j<path.lengths.length&&path.lengths[j]<end*scale){
            const q=path.points[j],f=frames[j],offset=lat((path.lengths[j]/scale-a)/(b-a))-1;
            add([q[0]+f[0]*offset,q[1]+f[1]*offset,q[2]]);
            j++;
          }
          add(travelPoint(end,lat(Math.min(1,finish-k+1)),D,direction,path));
        }
        cum[k]=total;
      }
      out.set(h.umaban,{cum,finishTime:h.finishTime,total});
    }
    return out;
  }
  function travelAt(cum,x,finish) {
    if(x>=finish)return cum.at(-1);
    const k=Math.max(0,Math.min(cum.length-2,Math.floor(x)));
    const u=Math.max(0,Math.min(1,(x-k)/Math.min(1,finish-k)));
    return cum[k]+(cum[k+1]-cum[k])*u;
  }
  // 時刻 t の走行距離(m)・今の速度(前後 0.5 秒の平均、m/秒)・ここまでの平均(m/秒)・レース全体の距離と平均
  function travelState(tr, t, dt) {
    const tt=Math.max(0,Math.min(t,tr.finishTime)), dist=travelAt(tr.cum,tt/dt,tr.finishTime/dt), half=0.5;
    const a=Math.max(0,tt-half), b=Math.min(tr.finishTime,tt+half), speed=tt>0&&b>a?(travelAt(tr.cum,b/dt,tr.finishTime/dt)-travelAt(tr.cum,a/dt,tr.finishTime/dt))/(b-a):0;
    return { dist, speed, avg: tt>0?dist/tt:0, total: tr.total, totalAvg: tr.finishTime>0?tr.total/tr.finishTime:0, finished: t>=tr.finishTime };
  }
  const kmh = v => (v*3.6).toFixed(1);
  function current() { return state.plan ? RaceSim.state(state.plan, state.time) : []; }
  function speedTarget(horses, view, selected) {
    const own=view==='selected'||view==='jockey' ? horses.find(h=>h.umaban===selected) : null, h=own||horses.slice().sort((a,b)=>b.s-a.s)[0];
    return h ? { umaban:h.umaban, chosen:!!own } : null;
  }
  function updateOverlay() {
    // 今何を再生しているか(レース予想・結果・My予想)を画面の左上に出す(12/17 ユーザーの指示)
    let badge=$('simModeBadge');
    if(!badge&&$('scene')){badge=document.createElement('div');badge.id='simModeBadge';badge.setAttribute('aria-label','再生している内容');
      badge.style.cssText='position:absolute;top:12px;left:12px;z-index:2;pointer-events:none;background:rgba(12,22,30,.82);color:#fff;border:1px solid rgba(255,255,255,.24);border-radius:8px;padding:6px 11px;font-size:14px;font-weight:bold';
      $('scene').appendChild(badge);}
    if(badge){badge.hidden=!state.plan;badge.textContent=state.modeLabel||'';badge.style.borderColor=state.mode==='result'?'#e7c62c':state.modeLabel==='My予想'?'#ef8ec0':'rgba(255,255,255,.24)';}
    const hud=$('simOverlay'); if(!hud)return;
    hud.hidden=!state.plan||!$('showRunHud').checked;
    if(hud.hidden)return;
    const a=state.splits?.first600, b=state.splits?.first1000;
    const seen600=Number.isFinite(a)&&state.time>=a, seen1000=Number.isFinite(b)&&state.time>=b;
    $('simOverlayTime').textContent=formatRunTime(state.time);
    // その時点の速度(12/26 ユーザーの指示)。馬を選んで追う視点ではその馬、ほかは先頭の馬
    const target=speedTarget(current(),$('simView').value,state.selected), tr=target&&state.travel?.get(target.umaban), now=tr?travelState(tr,state.time,state.plan.dt):null;
    $('simOverlaySpeed').textContent=!now||now.finished?'—':kmh(now.speed)+' km/h';
    $('simOverlaySpeedWho').textContent=target?`（${target.chosen?'':'先頭 '}${target.umaban}番）`:'';
    $('simOverlay600').textContent=seen600?a.toFixed(1)+'秒':'—';
    $('simOverlay1000').textContent=seen1000?b.toFixed(1)+'秒':'—';
    $('simOverlayPace').textContent=seen600&&seen1000?(RaceSim.replayPace(a,b)||'判定不可'):'判定待ち';
  }
  function updateUi() {
    const horses=current(), byNo=new Map(horses.map(h=>[h.umaban,h])), standing=state.plan ? RaceSim.standings(state.plan,state.time) : [];
    const lead=horses.slice().sort((a,b)=>b.s-a.s)[0], names=no=>{const r=state.rows.get(String(no));return r?.horse_name||r?.['馬名']||'';};
    $('simHud').textContent=lead ? `経過 ${state.time.toFixed(1)}秒 ・ 先頭の残り ${Math.max(0,lead.remain).toFixed(0)}m ・ ${standing.slice(0,5).map((n,i)=>`${i+1}位 ${n}番 ${names(n)}`).join(' / ')}` : '';
    updateOverlay();
    for (const li of $('simRoster').children) { const h=byNo.get(+li.dataset.umaban); if(!h) continue; const tr=state.travel?.get(h.umaban), x=tr?travelState(tr,state.time,state.plan.dt):null, row=state.rows.get(String(h.umaban))||{}; const label=h.status==='中止' ? '競走中止' : state.mode==='result' ? `${h.order}着 ${h.umaban}番` : `${h.order}着予想　${h.umaban}番`; const detail=state.mode==='result'&&h.status!=='中止' ? `　${row['走破タイム']||''}${row['タイム差'] ? `　${row['タイム差']}` : ''}` : ''; li.textContent=`${label}　${row.horse_name||row['馬名']||''}${detail}${h.finished?'　ゴール':''}`+(x?`
走行 ${Math.round(x.dist).toLocaleString()}m（全体 ${Math.round(x.total).toLocaleString()}m）・速度 ${x.finished?'—':kmh(x.speed)+'km/h'}・平均 ${kmh(x.avg)}km/h（全体 ${kmh(x.totalAvg)}km/h）`:''); }
  }
  // 2026-12-08 ユーザーの指示「最終入線の3秒後くらいにシミュレーションレースは止まるようにして」「巻き戻しや早送り…シークバーで」。
  function updateSimulationSeek() {
    if (!state.plan) return;
    const bar=$('simSeek'); bar.max=state.endTime.toFixed(1); if(document.activeElement!==bar) bar.value=Math.min(state.endTime,state.time).toFixed(1);
    $('simSeekTime').textContent=`${state.time.toFixed(1)} / ${state.endTime.toFixed(1)} 秒`;
  }
  function setSimulationTime(t) {
    if (!state.plan) return;
    state.time=Math.max(0,Math.min(state.endTime,Number(t)||0)); state.last=performance.now();
    if (run?.simulation) { run.countdownActive=false; run.elapsed=state.time; run.finished=state.time>=state.endTime; }
    if (state.time<state.endTime && !state.paused) { $('simStart').disabled=true; $('simPause').disabled=false; }
    updateUi(); updateSimulationSeek();
  }
  function playerAdvance(r, now) {
    if (!r.simulation) return regularAdvance(r, now, Number($('runPace').value));
    const wasCounting=!!r.countdownActive, countdown = raceSimulationCountdown(r, now);
    if (countdown) {
      state.last=now; r.elapsed=state.time; r.fraction=0; r.finished=false;
      updateUi(); return {countdown};
    }
    if (wasCounting) state.last=now;
    if (!state.last) state.last=now;
    if (!state.paused && !r.finished) state.time=Math.min(state.endTime, state.time+(now-state.last)/1000*Number($('simSpeed').value));
    state.last=now;
    const horses=current(), lead=horses.slice().sort((a,b)=>b.s-a.s)[0];
    r.elapsed=state.time; r.fraction=lead ? Math.max(0,Math.min(1,lead.s/state.plan.distance)) : 0; r.finished=state.time>=state.endTime;
    if (r.finished && !state.paused) { state.paused=true; $('simStart').disabled=false; $('simPause').disabled=true; }
    updateUi(); updateSimulationSeek(); return {countdown:0};
  }
  advanceRun = playerAdvance;
  // frames: レース情報.csv の「枠番」("馬番:枠番 …"、出走表の値)。取消の馬の行が抜けていてもずれないよう、いちばん先に使う
  function raceCapColors(predictions, results, frames) {
    const entries = [...predictions, ...(results || [])];
    const numberOf = row => Number(row.umaban || row['馬番']);
    const fieldSize = Math.max(0, ...entries.map(numberOf).filter(Number.isInteger));
    const colors = new Map();
    let number = 1;
    for (let frame = 1; frame <= 8; frame++) {
      const count = fieldSize <= 8 ? Number(frame <= fieldSize)
        : Math.floor(fieldSize / 8) + Number(frame > 8 - fieldSize % 8);
      for (let i = 0; i < count; i++) colors.set(number++, capColors[frame - 1]);
    }
    for (const row of entries) {
      const frame = Number(row['枠'] || row['枠番'] || row.wakuban);
      if (Number.isInteger(frame) && frame >= 1 && frame <= 8)
        colors.set(numberOf(row), capColors[frame - 1]);
    }
    for (const pair of String(frames || '').split(' ')) {
      const [number, frame] = pair.split(':').map(Number);
      if (number >= 1 && frame >= 1 && frame <= 8) colors.set(number, capColors[frame - 1]);
    }
    return colors;
  }
  window.getRaceSimHorses = () => current().map(h => ({...h, ...lateralPosition(state.path,h.s,state.plan.distance,h.lat,data?.direction), direction:smoothRaceDirection(h.s), color:state.capByNumber.get(h.umaban), coat:state.coats?.[String(h.umaban)]||null, selected:h.umaban===state.selected}));
  window.getRaceSimCameraHorse = () => {
    if (!$('simView') || ['all','top'].includes($('simView').value)) return null;
    const horses = window.getRaceSimHorses(), target = $('simView').value === 'leader'
      ? horses.slice().sort((a,b)=>b.s-a.s)[0] : horses.find(h=>h.umaban===state.selected);
    return target || null;
  };
  function labelTextColor(color) {
    const raw=color.replace('#',''), hex=raw.length===3?raw.split('').map(x=>x+x).join(''):raw, rgb=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));
    return (rgb[0]*299+rgb[1]*587+rgb[2]*114)/1000 < 145 ? '#fff' : '#111';
  }
  // WebGLの馬体とは別に2Dで投影するため、遠近に関わらず読み取れる大きさになる。
  window.drawRaceSimLabels = (ctx, m, ratio, overlay) => {
    if (!state.plan) return;
    const labels=[];
    for (const horse of window.getRaceSimHorses()) {
      const x=horse.xyz[0], y=(horse.xyz[2]-base)*zScale+2.3, z=horse.xyz[1], cw=m[3]*x+m[7]*y+m[11]*z+m[15];
      if (cw<=0) continue;
      const px=(m[0]*x+m[4]*y+m[8]*z+m[12])/cw*overlay.width/2+overlay.width/2, py=(1-(m[1]*x+m[5]*y+m[9]*z+m[13])/cw)*overlay.height/2;
      if (px < -30*ratio || px > overlay.width+30*ratio || py > overlay.height+30*ratio) continue;
      labels.push({horse,px,py:Math.max(radiusForLabel(ratio)+4*ratio,py),cw});
    }
    labels.sort((a,b)=>b.cw-a.cw); // 奥から描き、重なった時は手前の馬番を優先する。
    const radius=radiusForLabel(ratio);
    ctx.font=`bold ${Math.round(radius*1.15)}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';
    for (const {horse,px,py} of labels) {
      ctx.beginPath();ctx.arc(px,py,radius,0,Math.PI*2);ctx.fillStyle=horse.color;ctx.fill();
      ctx.strokeStyle=horse.selected?'#ffdf45':'#111';ctx.lineWidth=(horse.selected?4:2)*ratio;ctx.stroke();
      ctx.fillStyle=labelTextColor(horse.color);ctx.fillText(String(horse.umaban),px,py+ratio*.5);
    }
  };
  function radiusForLabel(ratio) { return Math.max(10*ratio,Math.min(16*ratio,12*ratio)); }
  function start(reset=false) {
    if (!state.plan || !data) return;
    if (!reset && state.time>=state.endTime) state.time=0;   // 終わりまで行った後の「再生」は最初から(カウントダウンなし)
    if (reset) { state.time=0; resetSimulationCamera(); }
    if (!run || !run.simulation) {
      run={simulation:true,path:state.path,distance:state.plan.distance,surface:state.input.surface==='ダート'?'dirt':'turf',started:performance.now(),last:null,elapsed:state.time,fraction:0,finished:false,countdownStarted:performance.now(),countdownActive:true};
      resetSimulationCamera();
      build(data);
    } else if (!reset) {
      run.finished=false; run.countdownActive=false;
    } else {
      run.elapsed=0; run.fraction=0; run.finished=false; run.countdownStarted=performance.now(); run.countdownActive=true; state.last=run.countdownStarted;
    }
    state.last=performance.now(); state.paused=false; $('simStart').disabled=true; $('simPause').disabled=false; $('simPause').textContent='一時停止'; updateSimulationSeek();
  }
  function pause() { state.paused=!state.paused; state.last=performance.now(); $('simPause').textContent=state.paused?'再開':'一時停止'; }
  function changeView() {
    const v=$('simView').value; $('runView').value=v==='all'?'normal':v==='jockey'||v==='top'?v:'tps';
    state.selected=Number($('simHorse').value)||state.plan.order[0];
    resetSimulationCamera();
    updateOverlay();
  }

  async function publicSimulationRecords(date, rid) {
    const session=courseSession();
    if(!session?.email) throw Error('Googleログイン後、予想ビューアで対象日のデータを更新してください');
    const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('predictions-drive-transfer',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('payload'))req.result.createObjectStore('payload')};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
    const cache=await new Promise((resolve,reject)=>{const tx=db.transaction('payload','readonly'),req=tx.objectStore('payload').get('bundle-cache:'+session.email);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});db.close();
    const bundles=cache?.days?.[date];if(!bundles) return [];
    const all=[], generations=new Map();
    for(const [kind,item] of Object.entries(bundles)){
      if(!item?.b64)continue;
      const bytes=Uint8Array.from(atob(item.b64),c=>c.charCodeAt(0));
      const text=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      const bundle=JSON.parse(text);if(bundle.date!==date||bundle.kind!==kind)throw Error('保存データの日付・種類が一致しません');
      generations.set(kind,bundle.generation||null);
      for(const f of bundle.files||[])all.push({path:date+'/'+f.p,content:f.c});
    }
    if([...generations.values()].some(Boolean)){const main=generations.get('main'),odds=generations.get('odds');if(!/^[0-9a-f]{64}$/.test(main||'')||main!==odds)throw Error('予想とオッズの更新が揃っていません。予想ビューアで再取得してください');}
    return simulationFiles(all,date,rid).map(f=>({path:f.path,rows:csv(f.content)}));
  }

  async function loadRace() {
    try {
      const records=await publicSimulationRecords(day,raceId);
      if(records.length<2) throw Error('予想ビューアで対象日のデータを更新してください');
      let info, preds, times=[], result, review, paceRows=[];
      for(const item of records){const rows=item.rows;if(!rows.length)continue;if(!('ラップ' in rows[0]) && rows[0].race_id!==raceId && !rows.some(r=>r.race_id===raceId))continue;
        if('レースの状態' in rows[0]) info=rows.find(r=>r.race_id===raceId);
        else if('平均_勝率' in rows[0]) preds=rows.filter(r=>r.race_id===raceId);
        else if('秒差_下' in rows[0]&&'秒差_上' in rows[0]) times=rows.filter(r=>r.race_id===raceId);
        else if('着順' in rows[0]&&'走破タイム' in rows[0]) result=rows.filter(r=>r.race_id===raceId);
        else if('前半_残り600まで' in rows[0]) paceRows=rows.filter(r=>r.race_id===raceId);
        else if('ラップ' in rows[0]) review=rows.filter(r=>!r.race_id||r.race_id===raceId);
      }
      if(!info||!preds?.length) throw Error('このレースの予想またはレース情報 CSV が見つかりません');
      // 表示専用の毛色。対応するデータが無ければ従来の模型のまま表示する。
      const coatCodes={'栗毛':'01','栃栗毛':'02','鹿毛':'03','黒鹿毛':'04','青鹿毛':'05','青毛':'06','芦毛':'07','白毛':'11'};
      state.coats=Object.fromEntries(preds.map(r=>[String(+(r.umaban??r['馬番'])),coatCodes[r['毛色']]||r.keiro_cd||''])); // 情報が無い馬は従来の色。
      for(let tries=0;tries<600&&!data;tries++) await new Promise(r=>setTimeout(r,50));
      if(!data) throw Error('コース模型を読み込めません');
      if(venue!==inferredVenue || !RaceSim.supportsRace(venue,info)) throw Error('この競馬場・馬場・距離は3D再生の対象外です');
      // その日の仮柵(A〜D)で走らせる(12/22 セルフRv)。画面のコース設定を合わせ、あとで選び直せばそちらで描き直す
      const raceSetting=RaceSim.raceSetting(data,info,preds);
      if([...$('setting').options].some(o=>o.value===raceSetting))$('setting').value=raceSetting;
      const hasResult=!!result?.some(r=>Number(r['着順'])>0);
      $('simModeResult').disabled=!hasResult;
      state.capByNumber=raceCapColors(preds,result,info['枠番']);
      const setMode = mode => {
        const mine=mode==='mine' ? RaceSim.savedPrediction(raceId) : null;
        const msg=$('simResultMessage');
        if(mode==='mine'&&!mine){
          if(!state.plan)setMode('prediction');
          $('simMode').value=state.mode;
          msg.textContent='My予想が見つかりません。予想ビューアで入力・保存してください。';
          msg.hidden=false;
          return;
        }
        // 京都の芝1400・1600・2000m、新潟の芝2000m はレースの内外で走路を選ぶ(画面で京都の内外を選んだときはそちら、12/22)
        const side=RaceSim.courseSide(venue,info);
        if(side&&data.turf_course_by_distance&&!(venue==='kyoto'&&$('kyotoSide')?.value)){data.turf_course_by_distance[Number(info['距離'])]=side;data.coursePaths?.clear();}
        const opts={homeStraight:RaceSim.homeStraight(data,venue,info['芝ダ'],info['距離'],$('setting').value)};
        let input=mode==='result' ? RaceSim.fromResult(info,preds,result,review,{...opts,paceRows}) : RaceSim.fromCsv(info,preds,times,opts);
        if(!input.horses.length) throw Error('再生できる出走馬がいません');
        if(mine) input=MyPredSim.apply(input,mine);
        // U77: 芝の開催が進んで傷んだ内を避ける幅(m、レース情報.csv の列)。無ければ今までどおり
        const shift=Number(info['芝の傷んだ内を避ける幅']);
        if(input.surface==='芝' && shift>0) input={...input,params:{...(input.params||{}),homeRail:RaceSim.DEFAULTS.railGap+shift}};
        const plan=RaceSim.buildPlan(input);
        const surface=input.surface==='ダート'?'dirt':'turf';
        const path=extendRacePath(makeCoursePath(data,$('setting').value,input.distance,surface),150);
        const travel=travelTable(plan,data.direction,path);
        state.mode=mode; state.modeLabel=mode==='result'?'結果':mine?'My予想':'レース予想';
        state.time=0; state.last=0; state.paused=true; run=null;
        $('countdown').style.display='none'; $('simPause').textContent='一時停止';
        $('simMode').value=mode;
        msg.textContent='結果がまだありません'; msg.hidden=hasResult;
        Object.assign(state,{input,plan,path,travel});
        state.splits={first600:RaceSim.leaderSplit(plan,600),first1000:RaceSim.leaderSplit(plan,1000)};
        state.endTime=Math.min(plan.times.at(-1),Math.max(...plan.horses.map(h=>h.finishTime))+3);
        state.rows=new Map((mode==='result'?result:preds).map(r=>[String(+(r.umaban ?? r['馬番'])),r]));
        state.selected=plan.order[0];
        window.raceSimGateHorseCount=plan.horses.length; window.setGateHorseCount?.(plan.horses.length);
        $('runSurface').value=surface; updateRunDistances(input.distance); $('runDistance').value=String(input.distance);
        // U77: 芝の傷んだ内(直線で避ける帯)を、映像で測った色で薄く描く。build の中で模型の芝の上に重ねる(高さは元の標高のまま、build で持ち上げる)
        window.raceSimWornBand=(()=>{const band=RaceSim.wornBand(plan);if(!band.length)return null;
          const at=(q,lat)=>{const p=lateralPosition(path,q.s,plan.distance,lat,data.direction).xyz;return p};
          return {inner:band.map(q=>at(q,0)),outer:band.map(q=>at(q,q.width)),color:RaceSim.WORN_COLOR};})();
        build(data);
        $('simRaceTitle').textContent=`${mine?'【My予想】':''}${info['競馬場名']||data.name} ${Number(raceId.slice(-2))}R・${state.input.surface}${state.input.distance}m${surface==='turf'?`（${$('setting').value}コース）`:''}　${state.plan.horses.length}頭`; $('simApprox').hidden=!state.plan.approx;
        $('simHorse').innerHTML=state.plan.horses.map(h=>{const r=state.rows.get(String(h.umaban))||{};return `<option value="${h.umaban}">${h.umaban}番 ${r.horse_name||r['馬名']||''}</option>`}).join('');
        $('simRoster').innerHTML=state.plan.horses.slice().sort((a,b)=>a.order-b.order).map(h=>`<li data-umaban="${h.umaban}"></li>`).join(''); $('simStart').disabled=false; $('simPause').disabled=true; changeView(); updateUi(); updateSimulationSeek();
      };
      state.setMode=mode=>{
        try {setMode(mode)}
        catch(e){
          $('simMode').value=state.mode;
          $('simResultMessage').hidden=false;
          $('simResultMessage').textContent='再生できません: '+e.message;
        }
      };
      const first=query.get('mode')==='result'&&hasResult?'result':query.get('mine')==='1'?'mine':'prediction';
      setMode(first);
      $('raceSim').hidden=false; $('runControls').hidden=true; if($('showHorseMarkerRow'))$('showHorseMarkerRow').hidden=true;   // 黄色い点は試走だけ
    } catch(e) { $('status').textContent='レース再現を準備できません: '+e.message; }
  }
  $('simStart').onclick=()=>start(false); $('simPause').onclick=pause; $('simReset').onclick=()=>{state.time=0;start(true)}; $('simView').onchange=changeView;
  $('simSeek').oninput=e=>setSimulationTime(e.target.value); $('simBack').onclick=()=>setSimulationTime(state.time-5); $('simForward').onclick=()=>setSimulationTime(state.time+5); $('simHorse').onchange=changeView;
  $('showRunHud').addEventListener('change', updateOverlay);
  for(const id of ['setting','kyotoSide'])$(id)?.addEventListener('change',()=>{if(state.plan)state.setMode(state.mode)});
  $('simMode').onchange=e=>state.setMode?.(e.target.value);
  $('venue').value=venue;
  window.addEventListener('course-data-ready',()=>{if(data && document.querySelector('#venue').value===venue)loadRace();});
  load(venue);
})();
