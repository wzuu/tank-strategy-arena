import {frontlineRules} from './frontline-rules.mjs';
import {FRONTLINE_MAPS} from './frontline-maps.mjs';

import legacyMaps from './frontline-legacy-maps.json' with {type:'json'};
import legacyRules from './frontline-legacy-rules.json' with {type:'json'};
import v2 from './frontline-v2.json' with {type:'json'};

// All releases share the slice protocol. Before its first slice, a job
// carries its own settings. Subsequent slices use only the saved state.
const runner=new URL('./frontline-run.mjs',import.meta.url);
// v3 and v4 have identical maps, tempo, talents and combat. Only new
// snapshots enable the contested-objective path review.
const {overtimePolicy,...previous}=frontlineRules;
export const frontlineVersions={
  'frontline-v1':{rules:legacyRules,maps:legacyMaps,runner},
  'frontline-v2':{...v2,runner},
  'frontline-v3':{rules:{...previous,version:'frontline-v3'},maps:FRONTLINE_MAPS,runner},
  'frontline-v4':{rules:frontlineRules,maps:FRONTLINE_MAPS,runner}
};
export function frontlineSettings(version){
  const {rules}=frontlineVersions[version];
  const {rounds,objectives,equipment,healing,rewards,elo,talentVersion}=rules;
  return {version,rounds,objectives,equipment,captureEquipment:rules.captureEquipment,healing,rewards,elo,talentVersion,projectilePaths:rules.projectilePaths,
    ...(rules.overtimePolicy?{overtimePolicy:rules.overtimePolicy}:{}),
    ...(rules.balanceVersion?{balanceVersion:rules.balanceVersion,speed:rules.speed,mapTuning:rules.mapTuning,unjam:rules.unjam}:{})};
}
