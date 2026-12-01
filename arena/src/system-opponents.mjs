import crypto from 'node:crypto';
import {LEGACY_EXAMPLE} from './strategy-spec.mjs';
import doubao from './doubao2.1.json' with {type:'json'};
import muse from './muse1.3.json' with {type:'json'};

// A published ID always resolves to the same strategy. Publish edits under a new ID.
const example=Object.freeze({id:'builtin-example-v1',name:'系统示例',strategy:LEGACY_EXAMPLE});
export const doubaoOpponent=Object.freeze({id:'doubao2.1-v1',name:'doubao2.1',strategy:doubao});
const museOpponent=Object.freeze({id:'muse1.3-v1',name:'muse1.3',strategy:muse});
const eloOpponents=[doubaoOpponent,museOpponent];

export function systemOpponentInfo(kind,id) {
  if(kind==='placement') return example;
  if(kind==='qualification' && id===doubaoOpponent.id) return doubaoOpponent;
  if(kind==='system') return eloOpponents.find(opponent=>opponent.id===id) ?? null;
  return null;
}

export function selectSystemOpponent(kind) {
  if(kind==='qualification') return doubaoOpponent;
  if(kind==='system') return eloOpponents[crypto.randomInt(eloOpponents.length)];
  return null;
}
