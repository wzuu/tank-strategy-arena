import {frontlineWeapons,frontlineSchema} from './frontline-strategy.mjs';
import {frontlineTalents,frontlineTalentVersion,talentThresholds} from './frontline-talents.mjs';
import {frontlineExample,frontlineSquadExample} from './frontline-bots.mjs';
import {frontlineCommandSchema,frontlineCommandExample,commandVersion} from './frontline-command.mjs';
export {frontlineCommandSchema,frontlineCommandExample,validateFrontlineCommand} from './frontline-command.mjs';
export {frontlineSchema,frontlineWeapons,validateFrontlineStrategy,decideFrontline} from './frontline-strategy.mjs';
export {frontlineEffects,frontlineTalentVersion,validateFrontlineTalents} from './frontline-talents.mjs';
export {drawFrontlineBot,frontlineExample,frontlineSquadExample} from './frontline-bots.mjs';

// Stored v4 matches and individually repaired v3 checkpoints share this policy.
export const detourPolicyV1={version:'objective-detour-v1',intervalSeconds:20,confirmations:3,pauseSeconds:600};
export const frontlineRules={
  mode:'frontline',name:'极地战线',version:'frontline-v8',cartCover:true,reliefSeconds:3,strategyVersion:'frontline-v1',
  overtimePolicy:{version:'rapid-fire-v1',intervalSeconds:20,rapidFireSeconds:240,limitSeconds:330,fireInterval:.5},
  projectilePaths:true,balanceVersion:2,speed:5.5,unjam:true,
  commandVersion,commandSchema:frontlineCommandSchema,commandExample:frontlineCommandExample,
  talentVersion:frontlineTalentVersion,talents:frontlineTalents,thresholds:talentThresholds,
  weapons:frontlineWeapons,schema:frontlineSchema,example:frontlineExample,squadExample:frontlineSquadExample,
  guideUrl:'/training-api/frontline',promptUrl:'/strategy-prompt/frontline',
  objectives:{captureSeconds:10,captureDecayPerSecond:1,captureOvertimeGrace:2,
    cartTravelSeconds:70,cartSpeedScale:[1,1.1,1.2,1.3,1.4],cartReverseScale:0.3,emptyCartDelay:5},
  rounds:{wins:2,seconds:120,hp:3,respawnSeconds:10},
  mapTuning:{
    'salt-court':{objectives:{captureSeconds:14}},
    'forge-lock':{objectives:{captureSeconds:12}},
    'frost-docks':{objectives:{cartTravelSeconds:70},rounds:{respawnSeconds:12},equipment:{shotgun:{interval:1}}},
    'tundra-rail':{objectives:{cartTravelSeconds:50}}
  },
  captureEquipment:{shotgun:{reload:1.5}},
  equipment:{
    shotgun:{capacity:2,interval:1.1,reload:1,pellets:5,bounces:3,range:9},
    laser:{capacity:1,interval:0,reload:1.5,bounces:2},
    homing:{capacity:2,interval:2,reload:2,life:3,bounces:0},
    machinegun:{capacity:8,interval:0.5,reload:5,bounces:6},
    shield:{blocks:5,cooldown:10}
  },healing:{small:{hp:1,respawn:10},large:{hp:2,respawn:20}},
  rewards:{active:{win:{coins:100,xp:120},loss:{coins:50,xp:72}},
    passive:{win:{coins:50,xp:60},loss:{coins:25,xp:36}}},
  elo:{initial:1000,windows:[100,200,400],k:24},
  visibility:'队友共享视野。视野外只保留上次观察的位置和模拟时间。护送车挡直射，不挡侦察。血包点位公开，刷新状态仅在视野内更新。'
};
