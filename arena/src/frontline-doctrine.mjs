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
