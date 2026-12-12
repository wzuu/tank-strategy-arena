// Run just the opening round of each fixed pairing on the specified build.
// Keep the same attacker, map, spawn slots and seed when reversing seats.
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const base=pathToFileURL(resolve(process.argv[2])+'/');
const load=name=>import(new URL('src/frontline-'+name+'.mjs',base));
const {createFrontlineMatch,advanceFrontlineMatch}=await load('engine');
const {drawFrontlineBot}=await load('bots');
const {FRONTLINE_MAPS}=await load('maps');
const {frontlineRules}=await load('rules');
const rulesSnapshot=process.argv.includes('--before-unjam')?{...frontlineRules,unjam:false}:frontlineRules;
const {HZ}=await load('engine-combat');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const roster=Array.from({length:6},(_,i)=>drawFrontlineBot(i));
function firstRound(input){
  const s=createFrontlineMatch({...input,rulesSnapshot});
  // A long overtime is unresolved, never an artificial win or a counted match.
  while(!s.rounds.length && s.round.tick<300*HZ)advanceFrontlineMatch(s,1);
  if(s.status!=='running')throw Error('Expected only an opening round');
  const r=s.rounds[0]??s.round;
  const frames=r.frames.map(f=>({t:f.t,objective:f.objective,packs:f.packs,
    tanks:f.tanks.toSorted((a,b)=>a.teamId===b.teamId?a.slot-b.slot:a.teamId===input.firstAttack?-1:1)}));
  const summary={reason:r.reason??null,winner:r.winnerTeamId??null,
    seconds:r.duration??r.tick/HZ,hash:hash(frames)};
  return {summary,frames};
}
function difference(a,b){
  const keys=['hp','shield','x','y','angle','turret','ammo','reloadIn','respawnIn'];
  for(let i=0;i<Math.min(a.length,b.length);i++){
    for(const [j,t] of a[i].tanks.entries()){
      const u=b[i].tanks[j];
      for(const key of keys)if(t[key]!==u[key])
        return {t:a[i].t,id:t.id,key,values:[t[key],u[key]]};
    }
    for(const key of ['objective','packs'])if(JSON.stringify(a[i][key])!==JSON.stringify(b[i][key]))
      return {t:a[i].t,key};
  }
  if(a.length!==b.length)return {t:Math.min(a.at(-1).t,b.at(-1).t),key:'length'};
  return null;
}
for(const [m,map] of FRONTLINE_MAPS.entries())for(let i=0;i<roster.length;i++)for(let j=i+1;j<roster.length;j++){
  const seed=857200+m*100+i*10+j,teams=[roster[i],roster[j]],firstAttack=teams[0].id;
  const regular=firstRound({seed,teams,firstAttack,mapId:map.id});
  const reverse=firstRound({seed,teams:teams.toReversed(),firstAttack,mapId:map.id});
  const first=difference(regular.frames,reverse.frames);
  if(Boolean(first)!==(regular.summary.hash!==reverse.summary.hash))throw Error('Unclassified frame change');
  console.log(JSON.stringify({map:map.id,version:map.version,seed,teams:teams.map(t=>t.botVersion),
    firstAttack,regular:regular.summary,reverse:reverse.summary,first}));
}
