// Rebuild the illustrations from recorded frames. No match simulation.
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {cartPosition,routeLength,distance} from '../src/frontline-maps.mjs';
import v2 from '../src/frontline-v2.json' with {type:'json'};

const file=name=>new URL('../../docs/issue-85/'+name,import.meta.url);
function read(id,round,side){
  const name='trace-'+id+'.csv';
  const csv=existsSync(file(name))?readFileSync(file(name),'utf8'):gunzipSync(readFileSync(file(name+'.gz'))).toString();
  const map=v2.maps[Math.floor(id/1000)],frames=new Map();
  assert.equal(map.version,'frontline-map-v5');
  for(const line of csv.trim().split(/\r?\n/).slice(1)){
    const [n,t,p,r,b,team,slot,x,y,hp,reset]=line.split(',').map(v=>isNaN(v)?v:Number(v));
    if(n!==round)continue;
    if(!frames.has(t))frames.set(t,{t,p,r,b,count:0,alive:0});
    const f=frames.get(t);
    f.count++;
    if(team[0]!==side[0])continue;
    if(hp)f.alive++;
    if(slot===Number(side[1]))Object.assign(f,{x,y,hp,reset});
  }
  for(const f of frames.values())assert.ok(f.count===10&&f.x!=null);
  return {map,side,id,round,frames};
}

const flank=read(1,1,'r5'),escort=read(2000,3,'r3');
const guard=read(2001,1,'b1'),push=read(2001,1,'r1');
function check(run,values){
  const result=[];
  for(const [time,progress,red,blue] of values){
    const f=run.frames.get(time);assert.deepEqual([f.p,f.r,f.b],[progress,red,blue]);
    result.push(f);
  }
  console.log(run.id,run.round,run.side);
  console.table(result);
}
check(flank,[[0,0,0,0],[16.75,0,1,1],[21.75,1.75,2,0],[32.25,12.25,1,0],[33,12.95,1,1],[120,0,0,2]]);
check(escort,[[91.75,.836,3,2],[101.75,.836,3,2],[104.5,.836,3,1],[107,.838,2,0],[108,.847,2,1],[118.55,1,2,0]]);
check(guard,[[14.75,.038,3,0],[19.5,.099,2,0],[26.75,.213,2,0],[32,.295,2,0],[34.75,.337,2,1],[36.75,.335,0,2]]);
check(push,[[35.5,.337,1,1],[45.25,.299,0,3],[47.5,.289,0,2],[56,.253,0,1],[62.5,.227,1,0],[64,.228,1,1],[132.45,.337,0,2]]);
for(const [run,death,clear,spawn,returnAt] of [[guard,14.75,19.5,26.75,34.75],[push,35.5,45.25,47.5,62.5]]){
  const steps=[...run.frames.values()];
  assert.equal(run.frames.get(death).hp,0);
  assert.equal(steps.find(f=>f.t>=death&&f.alive===0).t,clear);
  assert.equal(steps.find(f=>f.t>death&&f.hp>0).t,spawn);
  assert.equal(steps.find(f=>f.t>clear&&f[run.side[0]]>0).t,returnAt);
  assert.equal(spawn-death,12);
}

const sx=5.4,ink='#152e40',gold='#ae7106';
const xy=p=>[p.x*sx,p.y*sx].map(v=>v.toFixed(2));
const text=(x,y,label,size=17,color=ink,weight=500,right=false)=>
  '<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+color+'" font-weight="'+weight+'" text-anchor="'+(right?'end':'start')+'">'+label+'</text>';
const box=(x,y,w,h,fill,r=0)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'"/>';
const dot=(p,r,fill,stroke='#fff')=>'<circle cx="'+xy(p)[0]+'" cy="'+xy(p)[1]+'" r="'+r+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="1.8"/>';
const line=(path,color,width,dash='')=>'<polyline points="'+path.map(xy).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="'+(dash||'none')+'"/>';
function panel({run,marks},i){
  const {map,side,frames,round}=run;
  const points=marks.map(([t])=>frames.get(t));
  const end=points.at(-1),route=map.route;
  const position=route.length?cartPosition(route,routeLength(route)*end.p):map.target;
  const radius=route.length?map.cartRadius:map.target.r;
  const track=[...frames.values()].filter(f=>f.t>=points[0].t&&f.t<=end.t);
  assert.ok(distance(end,position)<radius && track.every(f=>f.hp>0));
  for(let j=1;j<track.length;j++)assert.equal(track[j].t-track[j-1].t,.25);
  const red=side[0]==='r',color=red?'#bf352e':'#1659af';
  const label=(red?'红方 ':'蓝方 ')+side[1]+' 号';
  const content=['<g transform="translate('+(22+i*576)+' 0)">',
    box(0,84,564,526,'#fff',12),
    text(12,116,map.name+' · 第 '+round+' 局',22,ink,700),text(552,116,label,20,color,700,true),
    '<g transform="translate(12 132)">',box(0,0,540,64*sx,'#e5ecec')];
  for(const {x,y,w,h} of map.walls)content.push(box(x*sx,y*sx,w*sx,h*sx,'#6b8186'));
  for(const [side,{x,y,w,h}] of Object.entries(map.spawns))content.push(box(x*sx,y*sx,w*sx,h*sx,side==='red'?'#f2b9ae':'#b3d3fe'));
  if(route.length)content.push(line(route,gold,2,'6 5'),dot(position,5,gold));
  content.push(dot(position,radius*sx,'#f3c74d42',gold),line(track,'#fff',7),line(track,color,4));
  for(const [j,p] of points.entries()){
    const [x,y]=xy(p);
    content.push(dot(p,11,color),text(x,Number(y)+5,String(j+1),14,'#fff',700).replace('anchor="start"','anchor="middle"'));
  }
  content.push('</g>');
  for(const [j,[t,msg]] of marks.entries()){
    const y=508+38*j;
    content.push(dot({x:26/sx,y:(y-5)/sx},11,color),text(26,y,String(j+1),14,'#fff',700).replace('anchor="start"','anchor="middle"'),
      text(49,y,t.toFixed(2)+' 秒',17,color,700),text(150,y,msg));
  }
  return content.join('')+'</g>';
}
function chart(name,title,panels){
  const html=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1184 630" width="1184" height="630" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">',
    '<title>'+title+'</title>',box(0,0,1184,630,'#f3f6f6'),text(32,39,title,25,ink,700),
    text(32,67,'实线连接每 0.25 秒的车心采样。金圈标出第 3 个时点的目标范围，虚线为护送路线。',16,'#465c66'),
    ...panels.map(panel),'</svg>'];
  writeFileSync(file(name+'.svg'),html.join('\n')+'\n');
}
chart('wings','从外翼进入争夺区',[
  {run:flank,marks:[[0,'从西南出生区出发'],[16.75,'沿南侧抵达东南角，点内双方各 1 辆'],[21.75,'从南门入点，红方独占已达 1.75 秒']]},
  {run:escort,marks:[[91.75,'在西南出生区复活'],[101.75,'绕到西北弯，护送进度停在 83.6%'],[104.5,'从前方入圈，圈内红方 3 辆、蓝方 1 辆']]}
]);
chart('returns','冻港货线 · 同一局两次清场后的返场路径',[
  {run:guard,marks:[[26.75,'在出生区复活，进度 21.3%'],[32,'穿过东侧出口，进度 29.5%'],[34.75,'返场后首次争车，进度停在 33.7%']]},
  {run:push,marks:[[47.5,'在出生区复活，进度 28.9%'],[56,'沿南路赶往车旁，进度回退到 25.3%'],[62.5,'重新进圈推进，进度 22.7%']]}
]);
