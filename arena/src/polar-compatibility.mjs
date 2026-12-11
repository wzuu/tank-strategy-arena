const zoneFields=new Set(['objectiveActive','objectiveState','ownCaptureMs','enemyCaptureMs','objectiveCountdownMs',
  'objectiveEtaMs','enemyObjectiveEtaMs','resourceScore','enemyResourceScore']);

export const readsPolarZone=condition=>zoneFields.has(condition.field);

export function polarAction(action){
  return ['capture','guard','contest'].includes(action.move)?{...action,move:'pursue',moveTarget:'nearest'}:action;
}
