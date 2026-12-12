import {createHash} from 'node:crypto';
import {canStand,inRect} from '../src/frontline-physics.mjs';
import {distance} from '../src/frontline-maps.mjs';
const outside=(map,p)=>!Object.values(map.spawns).some(b=>inRect(p,b));
const key=p=>Math.floor(p.y/4)*25+Math.floor(p.x/4);
export function grid(map){
  const cells=new Set();
  for(let y=.5;y<map.height;y++)for(let x=.5;x<map.width;x++){
    if(outside(map,{x,y})&&canStand(map,{x,y}))cells.add(key({x,y}));
  }
  return cells;
}
const near=(a,b)=>distance(a,b)<2.7;
const blue=[{x:78,y:1.75},{x:98.25,y:17}];
const old={blue,red:blue.map(p=>({x:100-p.x,y:64-p.y}))};
export function measure(state,r){
  const {map,teams,rules}=state;
  const hash=createHash('sha256'),visits=Buffer.alloc(400);
  const side=()=>({doors:[],out:[],touch:null,returns:[],stuck:0,steps:0,travel:0});
  const red=side(),def=side(),history=new Map();
  const stages=[0,0,0,0],time={};
  let peak=0,zero=null,fire=r.events.find(e=>e.type==='fire'||e.type==='laser')?.t??null;
  const amount=o=>o.progress/(map.mode==='capture'?rules.objectives.captureSeconds:1);
  for(const f of r.frames){
    const shot=f.shotChanges?.find(c=>c.type==='start');
    if(shot&&(fire==null||shot.t+.05<fire))fire=+(shot.t+.05).toFixed(2);
    const o=f.objective,progress=amount(o);
    const sorted=f.tanks.slice().sort((a,b)=>(a.teamId===r.attackerId?0:10)+a.slot-(b.teamId===r.attackerId?0:10)-b.slot);
    hash.update(JSON.stringify([f.t,o.pos.x,o.pos.y,o.progress,o.red,o.blue,...sorted.flatMap(a=>[a.x,a.y,a.hp,a.shield,a.ammo])]));
    peak=Math.max(progress,peak);
    if(progress>0)zero??=f.t;
    if(o.red)red.touch??=f.t;
    if(o.blue)def.touch??=f.t;
    if(!Number.isInteger(f.t*4))continue;
    if(f.t>0){
      const status=o.direction==='reverse'&&!progress?'bottom':o.direction;
      time[status]=(time[status]??0)+.25;
      if(!o.red&&!o.blue)time.empty=(time.empty??0)+.25;
      if(o.overtime)time.ot=(time.ot??0)+.25;
      if(o.red||o.blue)time.engaged=(time.engaged??0)+.25;
      stages[Math.min(3,Math.floor(progress*4))]+=.25;
    }
    for(const a of sorted){
      const attack=a.teamId===r.attackerId,col=attack?'red':'blue',s=attack?red:def;
      const h=history.get(a.id)??{life:0,from:0};
      history.set(a.id,h);
      if(!a.hp){if(h.p){h.life++;h.p=null;h.exit=null;h.at=null;h.station=null;}continue;}
      if(!h.p)h.from=f.t;
      if(outside(map,a)){
        const k=key(a);
        if(visits[k]<255)visits[k]++;
        if(h.p)s.travel+=distance(a,h.p);
        s.steps++;
        if(h.exit==null){
          const doors=(map.exits??old)[col],i=doors.findIndex(p=>near(a,p));
          if(i>=0){
            h.exit=f.t;s.doors[i]=(s.doors[i]??0)+1;
            if(!h.life)s.out.push(f.t);
          }
        }
        const inZone=distance(a,o.pos)<=(map.mode==='capture'?map.target.r:map.cartRadius)+.001;
        if(inZone&&h.at==null){h.at=f.t;if(h.life)s.returns.push(f.t-h.from);}
        if(!inZone && (!h.station||distance(a,h.station)>.4))h.station={x:a.x,y:a.y,t:f.t};
        if(inZone)h.station=null;
        if(h.station&&f.t-h.station.t>=2&&map.walls.some(w=>Math.hypot(a.x-Math.max(w.x,Math.min(a.x,w.x+w.w)),a.y-Math.max(w.y,Math.min(a.y,w.y+w.h)))<1.4))s.stuck+=.25;
      }
      h.p=a;
    }
  }
  for(const s of [red,def])s.travel=+s.travel.toFixed(2);
  return {att:teams.findIndex(t=>t.id===r.attackerId),won:teams.findIndex(t=>t.id===r.winnerTeamId),
    duration:r.duration,reason:r.reason,hash:hash.digest('hex').slice(0,24),peak:+peak.toFixed(4),
    progress:+amount(r.frames.at(-1).objective).toFixed(4),zero,fire,time,stages,red,blue:def,heat:visits.toString('base64')};
}
export function overview(rows,map){
  const mask=grid(map),hits=new Uint32Array(400),games=new Uint16Array(400);
  let avg=0;
  for(const row of rows){
    const drawn=new Set();
    for(const r of row.rounds){
      const counts=Buffer.from(r.heat,'base64');
      for(const i of mask)if(counts[i]){drawn.add(i);hits[i]+=counts[i];}
    }
    for(const i of drawn)games[i]++;
    avg+=drawn.size;
  }
  const covered=games.filter(n=>n>0).length;
  return {covered,all:mask.size,pct:100*covered/mask.size,avg:100*avg/mask.size/rows.length,once:hits.filter(n=>n===1).length,
    single:games.filter(n=>n===1).length,mask,games,hits};
}
