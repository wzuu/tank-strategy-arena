import {matches} from './frontline-strategy.mjs';
import {canStand,waypoint} from './frontline-physics.mjs';
import {distance,cartPosition,routeLength} from './frontline-maps.mjs';

const moves={anchor:'objective',push:'objective',flank:'flank',guard:'cover',support:'cover',intercept:'intercept',heal:'health',position:'position'};
const point=(x,y)=>({x,y});
const around=(p,a,r)=>point(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r);
const angleTo=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const occupied=(chosen,p)=>chosen.some(t=>distance(t,p)<2.35);
function station(view,tank,spec,chosen,used){
  const {map,objective:{pos,progress}}=view;
  const {task,route='direct'}=spec;
  if(task==='heal'){
    return view.packs.filter(p=>p.available!==false && !used.has(p.id) && canStand(map,p) &&
      (distance(p,tank)<1.5 || waypoint(map,tank,p)!==tank))
      .sort((a,b)=>distance(tank,a)-distance(tank,b))[0];
  }
  if(task==='position')return canStand(map,spec.position) && !occupied(chosen,spec.position)?spec.position:null;
  const inner=['anchor','push','flank'].includes(task);
  const cart=map.mode==='escort';
  let radius=cart?map.cartRadius*.72:map.target.r*.64;
  let angle=2*Math.PI*(tank.slot-1)/5+(view.role==='defend'?Math.PI/5:0);
  if(!inner){
    if(cart){
      const advance=cartPosition(map.route,Math.min(1,progress+.09)*routeLength(map.route));
      angle=angleTo(pos,task==='intercept'?advance:map.spawns.red);
      if(route!=='direct')angle+=route==='left'?-1.16:1.16;
    }else{
      const gate=map.approaches?.[route]?.at(-1)??map.lanes[route]??map.spawns.red;
      angle=angleTo(pos,gate);
    }
    radius=(cart?map.cartRadius:map.target.r)+(task==='support'?1.35:task==='guard'?4:7.2);
  }
  // Keep distinct stations, even for a deliberate five-car acceleration.
  for(const delta of [0,.31,-.31,.62,-.62,1,-1,1.5,-1.5,2.1,-2.1,2.6,-2.6,Math.PI]){
    const p=around(pos,angle+delta,radius);
    if(canStand(map,p) && !occupied(chosen,p))return p;
  }
  return null;
}
function released(spec,view,tank,age){
  if(spec.seconds!=null && age>=spec.seconds)return 'expired';
  if(spec.until==='alarm' && view.objectiveAlarm || spec.until==='clear'&&!view.objectiveAlarm ||
    spec.until==='arrived' && tank.onObjective ||
    spec.until==='relieved' && view.allies.some(a=>a.slot!==tank.slot && a.onObjective && a.hp>0))return 'released';
}
// The only input from the simulation is the shared observation. Memory belongs
// to one team in one round and is serialized with the regular checkpoint.
export function assignOrders(file,view,memory){
  const {elapsed,allies,visibleEnemies:enemies,objective:{pos},map}=view;
  const living=allies.filter(a=>a.hp>0),inside=living.filter(a=>a.onObjective);
  const prev=memory.orders??{},gates=map.approaches;
  const blockedUntil=memory.avoid??={};
  const spotted=living.some(t=>{
    const old=prev[t.slot],lane=old?.route;
    if(old?.task!=='flank'||t.onObjective || !map.lanes[lane])return false;
    const path=gates?.[lane]??[map.lanes[lane]];
    return enemies.some(e=>distance(t,e)<14 && path.some(p=>distance(e,p)<12));
  });
  const blocked=enemies.filter(e=>distance(e,gates?.direct.at(-1)??pos)<13).length>=2 ||
    living.some(t=>prev[t.slot]?.blocked && prev[t.slot].route!=='left' && prev[t.slot].route!=='right');
  if(spotted)memory.spottedUntil=elapsed+4;
  if(blocked)memory.blockedUntil=elapsed+5;
  const info={...view,flankSeen:spotted||elapsed<(memory.spottedUntil??0),frontBlocked:blocked||elapsed<(memory.blockedUntil??0),
    needsRelief:inside.length===1 && inside[0].hp===1,shieldInUse:living.some(a=>a.shieldActive)};
  const plan=file.rules.findIndex(r=>r.when.every(c=>matches(c,info)));
  const specs=plan<0?file.fallback:file.rules[plan].orders;
  if(memory.plan!==plan){memory.plan=plan;memory.since=elapsed;}
  const jobs=specs.map((spec,index)=>({spec,index})).sort((a,b)=>(b.spec.priority??0)-(a.spec.priority??0)||
    Number(!!b.spec.slot)-Number(!!a.spec.slot)||a.index-b.index);
  const chosen=[],used=new Set(),orders={},skips={};
  for(const {spec,index} of jobs){
    const {task,slot,prefer}=spec;
    const candidates=living.filter(t=>!orders[t.slot] && (!slot||slot===t.slot) && (task!=='heal'||t.hp<3));
    function cost(t){
      const old=prev[t.slot],same=old?.task===task && old.route===spec.route && old.index===index;
      let score=distance(t,pos)+(prefer===t.slot?-85:0)-(same?125:0);
      if(task==='anchor'){
        // Lock the last occupant until someone actually reaches the circle.
        if(t.onObjective)score-=300;
        if(t.onObjective && t.hp===1 && inside.some(a=>a.hp>1))score+=225;
        if(view.objectiveAlarm && !inside.length)score=distance(t,pos);
      }
      if(task==='push')score+=t.hp===1?50:0;
      if(task==='heal')score=t.hp*120-(same?40:0)+distance(t,pos);
      if(blockedUntil[t.slot]>elapsed && !t.onObjective)score+=500;
      return score;
    }
    candidates.sort((a,b)=>cost(a)-cost(b)||a.slot-b.slot);
    for(const t of candidates){
      const old=prev[t.slot];
      const reason=released(spec,info,t,elapsed-memory.since);
      if(reason){skips[t.slot]=reason;continue;}
      const goal=station(info,t,spec,chosen,used);
      if(!goal){skips[t.slot]=task==='heal'?'no-pack':'unreachable';continue;}
      const keep=old?.task===task && old.route===spec.route && old.index===index;
      const sample=keep?old.sample:null;
      const check=sample && elapsed-sample.t>=2;
      const blocked=Boolean(check && distance(sample,t)<.65 && distance(goal,t)>3 && !t.onObjective);
      if(blocked)blockedUntil[t.slot]=elapsed+4;
      const order={plan,index,task,move:moves[task],priority:spec.priority??0,
        ...(spec.route?{route:spec.route}:{}),point:point(goal.x,goal.y),
        ...(goal.id?{packId:goal.id}:{}),blocked,
        sample:!sample||check?{x:t.x,y:t.y,t:elapsed}:sample};
      if(goal.id)used.add(goal.id);
      chosen.push(goal);orders[t.slot]=order;break;
    }
  }
  memory.orders=orders;
  return {orders,skips,plan};
}
