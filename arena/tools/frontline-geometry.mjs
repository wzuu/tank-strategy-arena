// Independent geometry checks. Lane probes use a partial opening only.
import {pathToFileURL} from 'node:url';
import {canStand,nearestWall,inRect} from '../src/frontline-physics.mjs';
import {FRONTLINE_MAPS,distance} from '../src/frontline-maps.mjs';
import {createFrontlineMatch,advanceFrontlineMatch} from '../src/frontline-engine.mjs';
import {HZ} from '../src/frontline-engine-combat.mjs';
import {frontlineRules} from '../src/frontline-rules.mjs';
import {grid} from './frontline-coverage.mjs';

const anchors=({target,route})=>route.length?route:[target];
const sq=n=>n*n;
const pointDistance=(p,a,b)=>{
  const x=b.x-a.x,y=b.y-a.y,scale=sq(x)+sq(y);
  const f=scale?Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/scale)):0;
  return Math.hypot(p.x-a.x-f*x,p.y-a.y-f*y);
};
const turn=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(r.x-p.x)*(q.y-p.y);
function hitCourse(a,b,route,r){
  for(let i=0;i<route.length;i++){
    const p=route[i],q=route[i+1]??p;
    if(Math.max(a.x,b.x)+r<Math.min(p.x,q.x)||Math.max(p.x,q.x)+r<Math.min(a.x,b.x)||
       Math.max(a.y,b.y)+r<Math.min(p.y,q.y)||Math.max(p.y,q.y)+r<Math.min(a.y,b.y))continue;
    if(turn(a,b,p)*turn(a,b,q)<0&&turn(p,q,a)*turn(p,q,b)<0)return true;
    if(pointDistance(a,p,q)<=r||pointDistance(b,p,q)<=r||pointDistance(p,a,b)<=r||pointDistance(q,a,b)<=r)return true;
  }
  return false;
}
export function rays(map,side,spacing=.5,angles=720){
  const base=map.spawns[side],route=anchors(map);
  const radius=map.route.length?map.cartRadius:map.target.r;
  const hits=Array(frontlineRules.equipment.machinegun.bounces+1).fill(0);
  let shots=0,example;
  for(let y=base.y;y<=base.y+base.h;y+=spacing)for(let x=base.x;x<=base.x+base.w;x+=spacing){
    if(!canStand(map,{x,y}))continue;
    for(let n=0;n<angles;n++){
      const angle=n*2*Math.PI/angles;
      let p={x,y},d={x:Math.cos(angle),y:Math.sin(angle)};
      shots++;
      for(let i=0;i<hits.length;i++){
        const wall=nearestWall(map,p,d,map.width+map.height);
        if(!wall)throw Error('ray outside arena: '+JSON.stringify({p,d,x,y,n,i}));
        const q={x:p.x+wall.t*d.x,y:p.y+wall.t*d.y};
        if(hitCourse(p,q,route,radius)){
          hits[i]++;example??={x,y,degrees:n*360/angles,p,q};break;
        }
        const dot=d.x*wall.nx+d.y*wall.ny;
        d={x:d.x-2*dot*wall.nx,y:d.y-2*dot*wall.ny};
        // Stay on the reflected side of a boundary, without skipping a
        // neighbouring wall contact on an almost exact corner.
        p={x:q.x+d.x*1e-7,y:q.y+d.y*1e-7};
      }
    }
  }
  return {shots,hits,example};
}

// Test each navigable sample, including thin corridors that share a heat
// cell with a different street. Neighbouring samples must have BODY clearance.
export function connectivity(map){
  const points=new Map(),id=p=>p.y*map.width+p.x;
  for(let y=.5;y<map.height;y++)for(let x=.5;x<map.width;x++){
    if(canStand(map,{x,y}))points.set(id({x,y}),{x,y});
  }
  const mask=grid(map),queue=[...points.values()].filter(p=>inRect(p,map.spawns.red));
  const reached=new Set(queue.map(id));
  // Every wall is at least a unit wide. For horizontal or vertical steps
  // of length one, legal endpoints cannot jump over an entire wall.
  for(let n=0;n<queue.length;n++){
    const p=queue[n];
    for(const off of [1,-1,map.width,-map.width]){
      const k=id(p)+off,q=points.get(k);
      if(!q||reached.has(k)||distance(p,q)>1.01||!canStand(map,{x:(p.x+q.x)/2,y:(p.y+q.y)/2}))continue;
      reached.add(k);queue.push(q);
    }
  }
  const stranded=[...points.values()].filter(p=>!reached.has(id(p)));
  for(const p of queue)mask.delete(Math.floor(p.y/4)*25+Math.floor(p.x/4));
  return {cells:grid(map).size,unreachable:mask.size,points:points.size,isolated:stranded.length,sample:stranded.slice(0,2)};
}
// Follow only one probe vehicle at a time, using real chassis turning,
// collisions and the current rules. Stop once it reaches the last post.
export function lanes(map){
  const failures=[],times={};
  const teams=['red','blue'].map(id=>({id,slots:Array.from({length:5},()=>({
    weapon:'machinegun',strategy:{version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}}
  }))}));
  for(const side of Object.keys(map.spawns)){
    times[side]={};
    for(const [route,paths] of Object.entries(map.flanks[side])){
      times[side][route]=[];
      for(const [index,path] of paths.entries()){
        const s=createFrontlineMatch({mapSnapshot:map,seed:85,teams,firstAttack:'red'});
        const round=s.round,tank=round.tanks.find(t=>t.color===side);
        for(const t of round.tanks)if(t!==tank){t.hp=0;t.respawnTick=46*HZ;}
        for(const p of path){
          if(!canStand(map,p)){failures.push({side,route,index,p,invalid:true});break;}
          tank.strategy.fallback={move:'position',position:p,fire:false};
          while(round.tick<45*HZ && s.round===round && distance(tank,p)>2.35)advanceFrontlineMatch(s,1);
          if(distance(tank,p)>2.35){
            failures.push({side,route,index,p,x:tank.x,y:tank.y});break;
          }
        }
        times[side][route].push(round.tick/HZ);
      }
    }
  }
  return {times,failures};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  for(const map of FRONTLINE_MAPS){
    const result={map:map.id,...connectivity(map),...lanes(map)};
    if(!process.argv.includes('--fast')){
      result.red=rays(map,'red');result.blue=rays(map,'blue');
      if([...result.red.hits,...result.blue.hits].some(Boolean))process.exitCode=1;
    }
    if(result.unreachable||result.isolated||result.failures.length)process.exitCode=1;
    console.log(JSON.stringify(result));
  }
}
