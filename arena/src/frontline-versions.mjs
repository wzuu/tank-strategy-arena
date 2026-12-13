import {frontlineRules,detourPolicyV1} from './frontline-rules.mjs';
import {sharedTurnVersion} from './frontline-talents.mjs';
import {FRONTLINE_MAPS} from './frontline-maps.mjs';

import legacyMaps from './frontline-legacy-maps.json' with {type:'json'};
import legacyRules from './frontline-legacy-rules.json' with {type:'json'};
import v2 from './frontline-v2.json' with {type:'json'};

// All releases share the slice protocol. Before its first slice, a job
// carries its own settings. Subsequent slices use only the saved state.
const runner=new URL('./frontline-run.mjs',import.meta.url);
// Only simulation settings are used when replaying an archived rule set.
const {cartCover,...v7}=frontlineRules;
const {overtimePolicy,equipment,talents,reliefSeconds,...common}=v7;
const oldEquipment={...equipment,machinegun:{capacity:10,interval:.5,reload:5,bounces:6}};
const previous={...common,talentVersion:sharedTurnVersion,equipment:{...oldEquipment,
  shotgun:{capacity:2,interval:1.1,reload:1,pellets:5,bounces:3,range:12}}};
export const frontlineVersions={
  'frontline-v1':{rules:legacyRules,maps:legacyMaps,runner},
  'frontline-v2':{...v2,runner},
  'frontline-v3':{rules:{...previous,version:'frontline-v3'},maps:FRONTLINE_MAPS,runner},
  'frontline-v4':{rules:{...previous,version:'frontline-v4',overtimePolicy:detourPolicyV1},maps:FRONTLINE_MAPS,runner},
  'frontline-v5':{rules:{...previous,version:'frontline-v5',overtimePolicy},maps:FRONTLINE_MAPS,runner},
  'frontline-v6':{rules:{...common,version:'frontline-v6',equipment:oldEquipment,overtimePolicy},maps:FRONTLINE_MAPS,runner},
  'frontline-v7':{rules:{...v7,version:'frontline-v7'},maps:FRONTLINE_MAPS,runner},
  'frontline-v8':{rules:frontlineRules,maps:FRONTLINE_MAPS,runner}
};
export function frontlineSettings(version){
  const {rules}=frontlineVersions[version];
  const {rounds,objectives,equipment,healing,rewards,elo,talentVersion}=rules;
  return {version,rounds,objectives,equipment,captureEquipment:rules.captureEquipment,healing,rewards,elo,talentVersion,projectilePaths:rules.projectilePaths,
    ...(rules.cartCover?{cartCover:true}:{}),
    ...(rules.reliefSeconds?{reliefSeconds:rules.reliefSeconds}:{}),
    ...(rules.overtimePolicy?{overtimePolicy:rules.overtimePolicy}:{}),
    ...(rules.balanceVersion?{balanceVersion:rules.balanceVersion,speed:rules.speed,mapTuning:rules.mapTuning,unjam:rules.unjam}:{})};
}
