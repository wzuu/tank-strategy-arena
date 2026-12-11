import {frontlineRules} from './frontline-rules.mjs';
import {FRONTLINE_MAPS} from './frontline-maps.mjs';

// Add a separate entry and runner when changing the engine contract. Accepted
// jobs keep their runner as well as their original geometry and tuning.
export const frontlineVersions={
  'frontline-v1':{rules:frontlineRules,maps:FRONTLINE_MAPS,runner:new URL('./frontline-run.mjs',import.meta.url)}
};
export function frontlineSettings(version){
  const {rules}=frontlineVersions[version];
  const {rounds,objectives,equipment,healing,rewards,elo,talentVersion}=rules;
  return {version,rounds,objectives,equipment,captureEquipment:rules.captureEquipment,healing,rewards,elo,talentVersion,projectilePaths:rules.projectilePaths};
}
