// Produce the issue tables from immutable, completed BO3 records. Does not run matches.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {overview} from './frontline-coverage.mjs';
import {chart} from './frontline-heatmap.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import {frontlineRules} from '../src/frontline-rules.mjs';
import {FRONTLINE_MAPS} from '../src/frontline-maps.mjs';

const dir=new URL('../../docs/issue-85/',import.meta.url);
const read=f=>readFileSync(new URL(f,dir),'utf8'),save=(f,s)=>writeFileSync(new URL(f,dir),s+'\n');
const configs=JSON.parse(read('configs.json')),teams=JSON.parse(read('teams.json'));
const stages=['baseline','geometry','routes','lanes','timing','calibrate','equipment','final','control','hold','audit'];
const sets=Object.fromEntries(stages.map(g=>[g,read(g+'.jsonl').trim().split('\n').map(s=>({group:g,...JSON.parse(s)}))]));
const all=Object.values(sets).flat(),ids=[0,1,2,3];
const byMap=(rows,m)=>rows.filter(r=>r.m===m);
const rounds=rows=>rows.flatMap(g=>g.rounds),paired=rows=>rows.flatMap(g=>g.rounds.slice(0,2));
const red=r=>r.att===r.won;
const maps=ids.map(m=>configs[byMap(sets.final,m)[0].version].map);
const mean=(rows,f)=>rows.length?rows.reduce((a,r)=>a+Number(f(r)),0)/rows.length:0;
const fmt=x=>Number(x).toFixed(1),pct=x=>fmt(100*x)+'%';
const avg=(rows,f)=>fmt(mean(rows,f));
const redCount=rs=>rs.filter(red).length;
const first=rows=>pct(mean(rows,r=>r.win===r.first));
const ref=g=>g.group+'#'+g.id;
const hold=sets.hold;
const comparison=(m,fast)=>{
  if(!fast)return byMap(sets.final,m);
  const mirrors=[sets.calibrate.filter(g=>g.label==='cap16'),sets.lanes.filter(g=>g.label==='mirror'),
    sets.timing.filter(g=>g.label==='revive12'),sets.timing.filter(g=>g.label==='cart55')][m];
  return byMap([...sets.control,...mirrors],m);
};
const selected=ids.flatMap(m=>comparison(m,m===2)).sort((a,b)=>a.seed-b.seed);
const timing=(g,m)=>[g.patch.objectives?.captureSeconds??configs[g.version].mapTuning?.[maps[m].id]?.objectives?.captureSeconds??10,
  g.patch.objectives?.cartTravelSeconds??configs[g.version].mapTuning?.[maps[m].id]?.objectives?.cartTravelSeconds??70,
  g.patch.rounds?.respawnSeconds??configs[g.version].mapTuning?.[maps[m].id]?.rounds?.respawnSeconds??10,
  g.patch.equipment?.shotgun?.interval??configs[g.version].equipment.shotgun.interval];
assert.equal(all.length,1000);
const adopted=new Set(selected);
const seen=new Map(),single=new Map(),repeat=['run,first,trajectory'],metrics=[],matches=[];
const fields='run,m,seed,version,team0,team1,first,score0,score1,winner';
matches.push(fields+',adopted,duplicateOf,seconds,phase');
metrics.push(fields+',round,attacker,winnerRound,seconds,reason,trajectory,duplicateRound,redArrival,blueArrival,firstShot,firstPositive,peak,end,advance,reverse,contested,idle,bottom,blocked,empty,ot,quarter1,quarter2,quarter3,quarter4,redGate1,redGate2,blueGate1,blueGate2,redFirstExit,redFifthExit,blueFirstExit,blueFifthExit,redDistance,blueDistance,redSlowWall,blueSlowWall');
for(const g of all){
  assert.equal(Math.max(...g.score),2);assert.equal(g.score[g.win],2);
  assert.ok(g.rounds.length===2||g.rounds.length===3);
  assert.ok(configs[g.version]&&g.teams.every(k=>teams[k]));
  const fullKey=g.m+'/'+g.rounds.map(r=>r.hash).join('-');
  if(seen.has(fullKey))repeat.push([ref(g),seen.get(fullKey),fullKey].join(','));
  const base=[ref(g),g.m,g.seed,g.version,...g.teams,g.first,...g.score,g.win];
  matches.push([...base,+adopted.has(g),seen.get(fullKey)??'',g.seconds.toFixed(2),g.label].join(','));
  if(!seen.has(fullKey))seen.set(fullKey,ref(g));
  for(const [i,r] of g.rounds.entries()){
    const a=r.red,b=r.blue,key=g.m+'/'+r.hash;
    assert.equal(r.att,i%2?1-g.first:g.first);
    metrics.push([...base,i+1,r.att,r.won,r.duration,r.reason,r.hash,single.get(key)??'',a.touch,b.touch,r.fire,r.zero,r.peak,r.progress,
      ...['advance','reverse','contested','idle','bottom','blocked','empty','ot'].map(k=>r.time[k]??0),...r.stages,
      ...[a,b].flatMap(t=>[t.doors[0]??0,t.doors[1]??0]),...[a,b].flatMap(t=>[t.out[0],t.out[4]]),a.travel,b.travel,a.stuck,b.stuck].join(','));
    if(!single.has(key))single.set(key,ref(g)+'/'+(i+1));
  }
}
save('duplicates.csv',repeat.join('\n'));save('rounds.csv',metrics.join('\n'));save('games.csv',matches.join('\n'));
const fixedString=g=>[g.seed,...g.teams,g.first].join(',');
for(const m of ids){
  assert.equal(byMap(all,m).length,250);
  const keys=list=>byMap(list,m).map(fixedString).sort();
  assert.deepEqual(keys(selected),keys(sets.baseline));assert.deepEqual(keys(comparison(m,true)),keys(sets.baseline));
  assert.equal(keys(selected).length,21);
  assert.deepEqual(maps[m],FRONTLINE_MAPS[m]);
  const tuning=frontlineRules.mapTuning[maps[m].id];
  for(const g of byMap(selected,m)){
    assert.deepEqual(timing(g,m),[tuning.objectives.captureSeconds??10,tuning.objectives.cartTravelSeconds??70,
      tuning.rounds?.respawnSeconds??10,tuning.equipment?.shotgun.interval??frontlineRules.equipment.shotgun.interval]);
    assert.deepEqual(configs[g.version].map,maps[m]);
    for(const id of g.teams)assert.ok(ids.concat([4,5]).some(i=>drawFrontlineBot(i).botVersion===teams[id].botVersion));
  }
}
const doc=['# 逐图模拟与复核','','按完整结算统计 '+all.length+' 大场、'+rounds(all).length+' 小局。四图各 250 大场。换序、续算和单参数对照包含相同轨迹，按到访和战况摘要有 '+seen.size+' 种整场、'+single.size+' 种小局。比较新旧图和选参时只在同一组内配对，所有实验合计仅反映本轮工作量。','','[逐场输入索引](games.csv) · [逐小局指标](rounds.csv) · [重复轨迹](duplicates.csv) · [热力图](coverage.svg)'];
function table(title,head,rows){
  doc.push('','## '+title,'','| '+head.join(' | ')+' |','|'+head.map(()=>'---').join('|')+'|',
    ...rows.map(row=>'| '+row.join(' | ')+' |'));
}
const countRows=(rows,kind)=>ids.map(m=>{
  const games=byMap(rows,m),rs=rounds(games),n=redCount(rs);
  const map=configs[games[0].version].map;
  const h=overview(games,map);
  if(rows===all){
    const mask=new Set(),hits=new Set();
    for(const subset of Object.values(Object.groupBy(games,g=>g.version))){
      const test=overview(subset,configs[subset[0].version].map);
      for(const k of test.mask){mask.add(k);if(test.hits[k])hits.add(k);}
    }
    h.covered=hits.size;h.all=mask.size;h.pct=hits.size*100/mask.size;
  }
  return [kind,map.name,games.length,rs.length,n+' / '+pct(n/rs.length),rs.length-n+' / '+pct(1-n/rs.length),
    h.covered+'/'+h.all+' · '+fmt(h.pct)+'%',pct(mean(rs,r=>r.peak)),pct(mean(rs,r=>r.progress)),avg(rs,r=>r.duration),first(games)];
});
const columns=['阶段','地图','大场','小局','攻胜','守胜','覆盖','平均最高进度','平均结束进度','小局秒','先攻赢整场'];
table('全部实验合计',columns,countRows(all,'合计'));
doc.push('','合计表跨旧图与新图，覆盖按同地图编号历次实际到访格的并集和历次合法格的并集计算。下文分别用各自几何验收。');
table('新旧对照和留出复核',columns,[...countRows(sets.baseline,'旧版'),...countRows(selected,'上线'),...countRows(hold,'留出')]);
const ci=(p,n)=>{
  const z=1.96,q=z*z/n,c=(p+q/2)/(1+q),d=z*Math.sqrt((p*(1-p)+q/4)/n)/(1+q);
  return pct(Math.max(0,c-d))+'–'+pct(Math.min(1,c+d));
};
const roster=ids.flatMap(m=>[['旧版',sets.baseline],['定稿地图',sets.lanes],['全部 1.0 秒',comparison(m,true)],['全部 1.1 秒',sets.final],['上线',selected],['留出',hold]].map(([phase,set])=>{
  const games=byMap(set,m),rs=paired(games),mirror=paired(games.filter(g=>g.teams.some(id=>teams[id].id.endsWith('-mirror'))));
  const standard=rs.filter(r=>!mirror.includes(r));
  return [maps[m].name,phase,redCount(rs)+'/'+rs.length,pct(mean(rs,red)),ci(mean(rs,red),rs.length),
    redCount(mirror)+'/'+mirror.length,redCount(standard)+'/'+standard.length,rs.filter(r=>!r.peak).length,rs.filter(r=>r.time.ot).length,
    games.filter(g=>g.win===g.first).length+'/'+games.length];
}));
table('前两局对调攻守', ['地图','阶段','攻胜','比例','Wilson 95%','同配镜像','混合对阵','零进度','加时','先攻赢整场'],roster);
doc.push('','区间仅展示小样本误差量级，同一场两局、同一战队多次出场并不相互独立。留出阵容换了非盾车装备与对应天赋，每图 4 组镜像和 1 组混合。');
const stagesByMap=ids.flatMap(m=>[['旧版',sets.baseline],['上线',selected]].map(([phase,set])=>{
  const games=byMap(set,m),rs=paired(games);
  const at=k=>avg(rs.filter(r=>r[k]!=null),r=>r[k]);
  const h=overview(games,configs[games[0].version].map);
  if(phase==='上线')assert.ok(h.pct>=80);
  return [maps[m].name,phase,h.covered+'/'+h.all,fmt(h.pct)+'%',fmt(h.avg)+'%',h.once,h.single,
    at('fire'),at('zero'),...ids.map(i=>avg(rs,r=>r.stages[i]))];
}));
table('覆盖与目标各阶段平均秒数',['地图','版本','覆盖格','累计','单场均值','单次采样','单场到访','首次开火','首次推进','0–25%','25–50%','50–75%','75–100%'],stagesByMap);
doc.push('','首次事件的平均秒数只取有该事件的局。四段按每 0.25 秒当前进度计时，包含停滞、争夺和反复进退。单次采样格仅出现一次有效车心样本，单场到访格仅有一大场访问。');
const exits=ids.flatMap(m=>[['旧版',sets.baseline],['上线',selected]].flatMap(([phase,set])=>['red','blue'].map(side=>{
  const group=paired(byMap(set,m)).map(r=>r[side]);
  const flows=[0,1].map(i=>group.reduce((n,r)=>n+(r.doors[i]??0),0)),returns=group.flatMap(r=>r.returns);
  const event=f=>avg(group.filter(t=>f(t)!=null),f);
  return [maps[m].name,phase,side,...flows,pct(flows[0]/(flows[0]+flows[1])),event(t=>t.out[0]),event(t=>t.out[4]),event(t=>t.touch),
    returns.length,avg(returns,n=>n),avg(group,t=>t.travel),avg(group,t=>t.stuck)];
})));
table('出生出口和回防',['地图','阶段','阵营','横门','纵门','横门占比','首车','第五车','首次到圈','返场数','复活至到圈','队里程','近墙低速秒'],exits);
doc.push('','按每条生命第一次接近门心 2.7 单位计流量，含复活；首车、第五车仅看开局且实际出门。里程按存活的场内位移累加，近墙低速只统计圈外贴墙至少 2 秒移动不足 0.4 单位后的驻留，含主动站位。');
const trials=ids.flatMap(m=>{
  const rows=[...sets.lanes.filter(g=>g.label==='mirror'),...sets.timing,...sets.calibrate];
  return Object.entries(Object.groupBy(byMap(rows,m),g=>g.label)).map(([name,games])=>{
    const rs=paired(games);
    return [maps[m].name,name,redCount(rs)+'/'+rs.length,rs.filter(r=>!r.peak).length,rs.filter(r=>r.time.ot).length,pct(mean(rs,r=>r.peak)),
      ...['advance','contested','reverse','bottom','blocked','empty','engaged'].map(k=>avg(rs,r=>r.time[k]??0)),avg(rs,r=>r.duration)];
  });
});
table('同配置六队镜像调参',['地图','候选','攻胜','零进度','加时','峰值','推进秒','争夺秒','倒退秒','到底秒','受阻秒','空圈秒','有人参与秒','用时'],trials);
doc.push('','mirror 为定稿地图、旧时长与 1 秒散弹。revive 为双方复活秒数。slow 和 fast 分别为基础速度 4.95 和 6.05。cap 与 cart 为独占或单车护送秒数，后缀 r12 另改复活为 12 秒。空圈和有人参与是独立计数，与运动状态可能重叠。');
doc.splice(3,0,'','表中的「选定参数」取本轮固定阵容测试的原始结果。批跑完成后另修复了出生折角堵塞，未用局部测试回填整场胜负。详见[测试范围与堵门复核](README.md)。');
save('results.md',doc.join('\n').replaceAll('上线','选定参数'));
save('coverage.svg',chart(sets,selected,configs));
console.log(doc.slice(0,14).join('\n'));
console.log(stagesByMap,roster.filter(r=>['上线','留出'].includes(r[1])));
