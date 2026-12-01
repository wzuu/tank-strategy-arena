import crypto from 'node:crypto';
import {LEGACY_EXAMPLE} from './strategy-spec.mjs';
import doubao from './doubao2.1.json' with {type:'json'};
import muse from './muse1.3.json' with {type:'json'};
import grok from './grok4.7.json' with {type:'json'};
import deepseek from './deepseek4.1flash.json' with {type:'json'};

// A published ID always resolves to the same strategy. Publish edits under a new ID.
const example=Object.freeze({id:'builtin-example-v1',name:'系统示例',strategy:LEGACY_EXAMPLE});
function freezeTree(value) {
  if(value && typeof value==='object' && !Object.isFrozen(value)) {
    for(const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}
export const doubaoOpponent=freezeTree({key:'doubao2.1',id:'doubao2.1-v1',name:'doubao2.1',strategy:doubao});
const publishedVersions=Object.freeze([
  doubaoOpponent,
  freezeTree({key:'muse1.3',id:'muse1.3-v1',name:'muse1.3',strategy:muse}),
  freezeTree({key:'grok4.7',id:'grok4.7-v1',name:'grok4.7',strategy:grok}),
  freezeTree({key:'deepseek4.1flash',id:'deepseek4.1flash-v1',name:'DeepSeek 4.1Flash',strategy:deepseek})
]);
// Append future versions to the archive. Only the newest version of each identity enters a new game.
export const rankedSystemOpponents=Object.freeze([...new Map(publishedVersions.map(bot=>[bot.key,bot])).values()]);
export function findSystemOpponent(versionId) {
  return publishedVersions.find(opponent=>opponent.id===versionId) ?? null;
}

export function systemOpponentInfo(kind,id) {
  if(kind==='placement') return example;
  if(kind==='qualification' && id===doubaoOpponent.id) return doubaoOpponent;
  if(kind==='system') return findSystemOpponent(id);
  return null;
}

export function selectSystemOpponent(kind) {
  if(kind==='qualification') return doubaoOpponent;
  if(kind==='system') return rankedSystemOpponents[crypto.randomInt(rankedSystemOpponents.length)];
  return null;
}
