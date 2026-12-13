import {commandVersion} from './frontline-command.mjs';

const eq=(field,value)=>({field,op:'eq',value});
const job=(task,prefer,route)=>({task,...(prefer?{prefer}:{}),...(route?{route}:{})});
const anchor=(slot,route)=>job('anchor',slot,route);
const post=(route,slot)=>job('guard',slot,route);
const screen=(slot,route)=>job('support',slot,route);
const advance=(slot,route)=>job('intercept',slot,route);
const push=(slot,route)=>job('push',slot,route);
const flank=(slot,route)=>({task:'flank',slot,route});
const capture=eq('mode','capture'),escort=eq('mode','escort'),defend=eq('role','defend'),attack=eq('role','attack');
const alarm=eq('objectiveAlarm',true);
const rule=(when,...orders)=>({when,orders});

// All formations are ordinary uploadable files. The engine never branches on a team identity.
export function doctrine(id){
  const iron=id==='iron-curtain',side=id==='side-gate',prism=id==='prism-crossfire',
    alley=id==='alley-assault',relay=id==='relay-watch';
  const lead=prism?5:alley?3:1;
  const base=anchor(lead),left=post('left',prism?1:2),right=post('right',prism?2:4);
  const rules=[
    rule([eq('overtime',true),attack],base,push(),push(),screen(5),advance(4)),
    rule([eq('needsRelief',true)],base,push(),left,right,advance()),
    rule([defend,alarm],base,push(),screen(),left,right)
  ];
  if(iron){
    rules.push(rule([attack,capture],base,screen(5),advance(3,'direct'),post('left',2),post('right',4)),
      rule([attack,escort],base,push(5),advance(3),advance(2,'left'),screen(4,'right')));
  }
  if(side){
    rules.push(rule([attack,eq('flankSeen',true)],base,screen(5),advance(2),post('direct',3),push(4)),
      rule([attack,capture],flank(5,'right'),base,screen(2),post('direct',3),advance(4)),
      rule([attack,escort],flank(5,'right'),base,push(2),advance(3),screen(4)));
  }
  if(prism)rules.push(rule([attack],base,left,right,advance(3),screen(4,'left')));
  if(id==='wind-shift'){
    rules.push(rule([defend,eq('frontBlocked',true)],base,post('direct',2),advance(4),left,right),
      rule([attack,escort,eq('flankSeen',true)],base,push(2),screen(3),advance(4),screen(5,'left')),
      rule([attack,capture,eq('frontBlocked',true)],base,flank(2,'left'),flank(4,'right'),advance(3),screen(5)),
      rule([attack,capture],base,screen(2),advance(3),post('right',4),post('left',5)),
      rule([attack,escort],base,push(2),advance(3),flank(4,'right'),post('left',5)));
  }
  if(alley)rules.push(rule([attack,capture],base,flank(1,'left'),flank(2,'right'),post('direct',4),advance(5)),
    rule([attack,escort],base,push(1),advance(2,'right'),advance(4,'left'),screen(5)));
  if(relay){
    rules.splice(2,0,rule([{field:'allyOnObjective',op:'gte',value:2},eq('objectiveAlarm',false)],base,job('heal'),screen(2),left,right));
    rules.push(rule([attack,escort],base,push(2),advance(3),screen(4,'right'),post('left',5)),
      rule([attack,capture],base,screen(2),post('direct',3),advance(4,'left'),post('right',5)));
  }
  rules.push(rule([defend,escort,eq('objectiveProgress',0)],base,left,right,advance(3),screen(5,'right')),
    rule([defend,capture],base,left,right,post('direct',3),iron?advance(5):screen(5,'left')));
  return {version:commandVersion,rules,fallback:[base,left,right,advance(3),screen(5)]};
}

// Start the escort handoff before overtime only if fewer than two allies
// are in contact. Keep the original overtime plan and each squad's routes
// outside an alarm. An anchor must be assigned before the two receivers.
export function reliefDoctrine(command,id,slots){
  const lead=id==='prism-crossfire'?5:id==='alley-assault'?3:1;
  const support=slots.find(s=>s.talents.tactic13)?.slot;
  const wing=['side-gate','alley-assault','relay-watch'].includes(id)?'right':'left';
  const contested=[anchor(lead),push(),push(),screen(support,wing),advance()];
  const overtime=command.rules[0];
  command.rules.unshift(rule([attack,escort,{field:'elapsed',op:'gte',value:108},
    eq('overtime',false),{field:'allyOnObjective',op:'lte',value:1}],...overtime.orders));
  command.rules.splice(2,0,rule([attack,alarm],...contested),rule([defend,alarm],...contested));
  return command;
}

// Once an ally is in the circle, cover from a clear firing line. Losing
// sight, losing contact or entering overtime restores movement immediately.
function coverHolder({strategy,weapon}){
  const gun=weapon!=='shield';
  strategy.rules=strategy.rules.filter(r=>r.do.move!=='order');
  strategy.rules.unshift({when:[eq('hasOrder',true)],do:{move:'order',target:'nearest',fire:gun,shield:!gun}});
  if(gun && weapon!=='shotgun'){
    strategy.rules.unshift({when:[eq('hasFiringLine',true),
      {field:'allyOnObjective',op:'gte',value:1},eq('overtime',false)],do:{move:'hold',target:'nearest',fire:true}});
  }
}

// The final leg leaves a fourth receiver near the cart, without giving up
// the outside screen. The two advanced teams commit sooner on contact.
export function objectiveRotation(command,id,slots){
  const relay=id==='relay-watch';
  if(!relay && id!=='wind-shift'){
    if(id==='side-gate'||id==='alley-assault'){
      for(const tank of slots)if(tank.weapon!=='shield')coverHolder(tank);
    }
    const lead=id==='prism-crossfire'?5:id==='alley-assault'?3:1;
    // The point holder gets first choice. Only send a wing once someone
    // is actually inside, and close ranks again if contact is lost.
    const route=id==='side-gate'||id==='alley-assault'?'right':'left';
    const scout=id==='side-gate'?5:id==='alley-assault'?1:3;
    command.rules.unshift(
      rule([attack,eq('overtime',false),{field:'allyOnObjective',op:'gte',value:1}],
        anchor(lead),push(),job('flank',scout,route),screen(null,route==='left'?'right':'left'),advance()),
      rule([escort,attack,{field:'objectiveProgress',op:'gte',value:.75}],
        anchor(lead),push(),push(),push(),screen()));
    return;
  }

  const covered={field:'allyOnObjective',op:'gte',value:2};
  const normal=eq('overtime',false),base=anchor(1);
  const receivers=[base,push(),push(),push(),push()];
  const priorities=relay?[
    rule([covered,eq('objectiveAlarm',false),normal],base,job('heal'),push(),push(),push()),
    rule([eq('needsRelief',true)],base,push(),screen(2),post('right'),advance()),
    rule([attack,capture,{field:'visibleCount',op:'gte',value:1}],...receivers),
    rule([defend,capture],...receivers)
  ]:[
    rule([attack,capture,eq('frontBlocked',true),eq('allyOnObjective',0),normal],
      base,push(),push(),push(),job('flank',2,'right'))
  ];
  command.rules.unshift(...priorities,rule([alarm],...receivers),rule([escort,attack],...receivers));

  for(const tank of slots)coverHolder(tank);
}

export function receiveOrders(strategy,id,slot,weapon){
  const follow={move:'order',target:weapon==='laser'?'weakest':id==='side-gate'?'nearest':'objective'};
  const has=eq('hasOrder',true),rules=[];
  if(weapon==='shield'){
    const ready=[has,eq('allyShieldActive',false)];
    if(id==='iron-curtain' && slot===5)ready.push({field:'elapsed',op:'gte',value:2});
    rules.push({when:ready,do:{...follow,shield:true}});
  }
  rules.push({when:[has],do:follow});
  return {...strategy,rules:[...rules,...strategy.rules]};
}

// Training variants change decisions only. A roster entry always pins a whole
// file and all five receivers, including independent rules without an order.
export function candidate(id,revision,slots){
  const command=doctrine(id);
  if(revision===1)return command;
  const wings={'iron-curtain':'left','side-gate':'right','prism-crossfire':'left',
    'alley-assault':'right','relay-watch':'right','wind-shift':'left'};
  const route=wings[id],other=route==='left'?'right':'left';
  const lead=id==='prism-crossfire'?5:id==='alley-assault'?3:1;
  const base=anchor(lead);
  const near={field:'visibleCount',op:'gte',value:revision===2?2:1};
  if(revision===2){
    // Reserve a single supply run when the formation is safe. Keep escort
    // speed when there is no contact, then break the second pair to screen.
    command.rules.splice(3,0,
      rule([eq('allyOnObjective',1),eq('visibleCount',0),{field:'hp',source:'ally',slot:4,op:'eq',value:1}],
        base,{task:'heal',prefer:4},screen(),advance(3),post(route,5)),
      rule([attack,escort,eq('visibleCount',0)],base,push(),push(),advance(4),post(route,5)),
      rule([attack,capture,near,eq('allyOnObjective',0)],base,push(),screen(2),advance(3),post(route,4)));
    for(const tank of slots){
      const {rules}=tank.strategy;
      if(tank.weapon!=='shield')rules.unshift({when:[eq('hasOrder',true),eq('hasFiringLine',true)],do:{move:'order',target:'weakest'}});
    }
  }else if(revision===4){
    // Preserve the scouting formation until the actual side door is watched.
    // On defence keep the mobile reserve between the approaches.
    if(!['side-gate','wind-shift'].includes(id))throw Error('No scout variant');
    command.rules.splice(3,0,rule([defend,near],base,screen(),advance(),post(route),post(other)));
    for(const tank of slots){
      if(tank.weapon!=='shield' && tank.slot!==5)tank.strategy.rules.unshift({when:[eq('hasOrder',true),near],
        do:{move:'order',target:tank.weapon==='shotgun'?'nearest':'weakest',fire:true}});
    }
  }else if(revision===3){
    // Keep the centre screen occupied while changing the exposed wing.
    const free=[1,2,3,4,5].filter(n=>n!==lead);
    const wing=free[(Object.keys(wings).indexOf(id)+1)%4];
    command.rules.splice(3,0,
      rule([attack,eq('flankSeen',true)],base,push(),advance(),post(route),screen(wing,other)),
      rule([attack,capture,near],base,flank(wing,other),advance(),screen(),post(route)),
      rule([defend,near],base,screen(),advance(),post(route),post(other)),
      rule([attack,escort,near],base,push(),screen(wing,other),advance(),advance(4,route)));
    for(const tank of slots){
      if(tank.weapon!=='shield')tank.strategy.rules.unshift({when:[eq('hasOrder',true),near],
        do:{move:'order',target:tank.weapon==='shotgun'?'nearest':'weakest',fire:true}});
    }
  }else throw new Error('Unknown training revision');
  return command;
}
