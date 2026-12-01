import {MOBILITY_POINTS,SCHEMA} from './strategy-spec.mjs';

// JSON Schema 2020-12 has no sum operator. Publish the finite set so ordinary
// validators enforce the same budget as the server's arithmetic check.
const {minimum,maximum,total}=MOBILITY_POINTS;
const allocations=[];
for (let forward=minimum;forward<=maximum;forward++) {
  for (let reverse=minimum;reverse<=maximum;reverse++) {
    const turn=total-forward-reverse;
    if (turn>=minimum && turn<=maximum) allocations.push({forward,reverse,turn});
  }
}
export const publishedSchema=structuredClone(SCHEMA);
publishedSchema.else.properties.mobility.enum=allocations;
