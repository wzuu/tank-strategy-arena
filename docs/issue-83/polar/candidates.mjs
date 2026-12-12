// Frozen 12/12 roster as shipped before #83. Keep the 21+9 talents fixed.
import prior from './baseline.json' with {type:'json'};
const eq=(field,value)=>({field,op:'eq',value});
const max=(field,value)=>({field,op:'lte',value});
const min=(field,value)=>({field,op:'gte',value});
const near=px=>max('enemyDistancePx',px);
const far=px=>min('enemyDistancePx',px);
const visible=eq('enemyVisible',true),low=eq('hp',1);
const action=(move,extra)=>({move,aim:'enemy',shoot:'safe',...extra});
const rule=(when,move,extra)=>({when,do:action(move,extra)});
const collect=(powerup,value,...conditions)=>rule([...conditions,{...max('powerupEtaMs',value),powerup}],'collect',{powerup});
const swap=(weapon,...conditions)=>rule([eq('reserveWeapon',weapon),...conditions],'pursue',{switchWeapon:true});
const heal=(limit=2000)=>[
  collect('largeHealth',limit,low),collect('smallHealth',limit,max('hp',2)),collect('largeHealth',limit,max('hp',2))
];
const followLeader=(lives=8)=>rule([{...min('enemyLives',lives),target:'leader'}],'pursue',{moveTarget:'leader',aimTarget:'leader'});
const finish=range=>rule([eq('enemyHp',1),near(range),eq('enemyShielded',false)],'pursue');
const hit=rule([eq('directShot',true)],'hold');
const cover=rule([eq('ammo',0),eq('coverNearby',true)],'cover');
const bounce=rule([eq('bounceShot',true)],'hold',{aim:'bounce'});
const fallback=move=>action(move);
const escape=range=>rule([low,near(range)],'retreat',{minDurationMs:290});
const takeBreak=(range,delay)=>rule([near(range),min('cooldownMs',delay)],'retreat');
const flank=rule([visible],'flank');
const reengage=delay=>rule([min('noEngagementMs',delay)],'pursue',{minDurationMs:500});
const press=range=>rule([max('enemyHp',2),near(range),min('hp',2)],'pursue');

// Pass A: end universal two-HP pursuit. Keep a signature move and let
// injured tanks take short supply detours before returning to their route.
const supply=[
  [finish(175),...heal(1400),rule([visible],'pursue')],
  [...heal(2100),bounce,finish(160),flank],
  [...heal(1750),cover,hit],
  [escape(140),...heal(2500),collect('shotgun',1700),finish(210),rule([near(140)],'junction')],
  [...heal(1400),rule([visible],'cover'),finish(130)],
  [rule([near(170)],'retreat'),...heal(2400),bounce,rule([visible],'seekBounce',{aim:'bounce'})],
  [...heal(3000),finish(145),flank],
  [escape(235),...heal(2600),finish(195),flank],
  [swap('laser',visible,far(225)),swap('shotgun',near(145)),...heal(2800),collect('laser',1800),finish(150)],
  [...heal(2300),swap('missile'),rule([visible,near(170)],'flank'),finish(200)],
  [...heal(1900),swap('gatling'),finish(165),followLeader()],
  [swap('shotgun',near(130)),...heal(1700),collect('missile',2200),finish(160)]
];
const supplyFallback=['flank','seekBounce','pursue','pursue','junction','junction','collect','pursue','collect','collect','junction','flank'];
const evadeA=[220,300,245,340,275,245,300,325,330,300,340,235];

// Pass B: the first 25 supply games showed low kills for the two
// hull defenders, high self-KOs for White Heat and very early losses
// for Red Line. Re-engage after a lull; time short evasions to cooldowns.
const timing=[
  [finish(160),...heal(1600),press(235),rule([visible],'pursue'),collect('gatling',1500,eq('weapon','normal'))],
  [bounce,escape(160),...heal(2300),reengage(4200),press(190),flank],
  [cover,takeBreak(120,250),...heal(1900),press(175),hit,reengage(3800)],
  [escape(165),...heal(2400),collect('shotgun',2050,eq('weapon','normal')),rule([eq('weapon','shotgun')],'pursue'),
    takeBreak(110,200),press(245),reengage(3300),rule([near(155)],'flank')],
  [...heal(1850),press(185),reengage(4900),rule([visible],'cover')],
  [escape(190),...heal(2300),takeBreak(160,180),bounce,press(190),reengage(4500),
    rule([visible],'seekBounce',{aim:'bounce'})],
  [finish(165),...heal(3200),collect('laser',1600,eq('weapon','normal')),cover,reengage(3900),flank],
  [escape(235),...heal(2750),rule([eq('deadEnd',true)],'junction'),takeBreak(155,230),
    reengage(3400),press(220),flank],
  [swap('laser',visible,far(225)),swap('shotgun',near(145)),...heal(3350),escape(145),
    collect('laser',2300,eq('reserveWeapon','none')),finish(165),reengage(5300)],
  [...heal(2200),swap('missile'),takeBreak(135,240),press(170),
    rule([visible,near(230)],'flank'),reengage(4500)],
  [escape(145),...heal(2500),swap('gatling'),press(215),followLeader(),reengage(4400),flank],
  [swap('shotgun',near(130)),...heal(1900),collect('missile',2400,eq('reserveWeapon','none')),finish(165),reengage(3900)]
];
const timingFallback=['flank','seekBounce','flank','pursue','junction','junction','collect','collect','collect','collect','collect','collect'];
const evadeB=[245,340,280,350,290,325,315,380,360,340,355,260];

export function candidates(stage){
  if(stage==='baseline')return prior;
  if(stage!=='supply' && stage!=='timing')throw Error(stage);
  const second=stage==='timing';
  return prior.map((b,i)=>{
    const evade=rule([max('incomingImpactMs',second?evadeB[i]:evadeA[i])],'evade');
    const rules=[evade,...(second?timing:supply)[i]];
    return {...b,strategy:{version:'polar-v1',rules,fallback:fallback((second?timingFallback:supplyFallback)[i])}};
  });
}
