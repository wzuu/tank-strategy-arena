import {parentPort, workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {simulateRound} from '../public/generated/engine.mjs';
import {simulateRound as simulateLegacyRound} from '../public/generated/engine-v1.mjs';
import {podiumEngine,ENGINE_VERSION,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import validate from '../public/generated/validate.mjs';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {trioResult,roundScores} from '../public/trio-score.mjs';
import {entryColors} from './player-colors.mjs';

export function runMatch({entries,seed,engine_version=ENGINE_VERSION,round_count=3},opening) {
  const legacy=PREVIOUS_ENGINE_VERSIONS.includes(engine_version);
  const previousV2=engine_version===PREVIOUS_V2_ENGINE_VERSION;
  const duel=previousV2 || engine_version===PREVIOUS_DUEL_ENGINE_VERSION;
  const trio=entries.length===3;
  const previousMap=engine_version===PREVIOUS_TRIO_ENGINE_VERSION;
  const connectedStreetMap=engine_version===CONNECTED_STREET_ENGINE_VERSION;
  const currentFamily=previousMap || connectedStreetMap || engine_version===PRE_HONOR_ENGINE_VERSION || engine_version===LAST_NET_ENGINE || podiumEngine(engine_version);
  if (!legacy && !duel && !currentFamily) throw new Error('Unsupported pinned engine');
  if ((entries.length!==2 && !(trio && currentFamily && round_count===3)) || !entries.every((entry,index) => entry.slot === index && validate(entry.strategy))) {
    throw new Error('Invalid pinned match entries');
  }
  const firstSeed = Number(seed);
  const derive=label=>createHash('sha256').update(label+':'+firstSeed).digest().readUInt32LE(0) || 1;
  const simulate=legacy?simulateLegacyRound:duel?(entries,seed,swap)=>simulateDuel(entries,seed,swap,{previousV2}):(entries,seed,swap)=>simulateRound(entries,seed,swap,{stableEvade:engine_version===ENGINE_VERSION,reviewSlots:trio && podiumEngine(engine_version)?entries.filter(e=>e.user_id).map(e=>e.slot):[],previousMap,connectedStreetMap,legacyScoring:!podiumEngine(engine_version),legacyCapture:!podiumEngine(engine_version) && engine_version!==LAST_NET_ENGINE});
  let rounds;
  if(trio) {
    rounds=[[0,1,2],[1,2,0],[2,0,1]].map(spawnOrder=>{
      const round=simulate(entries,firstSeed,spawnOrder);
      const scored={...round,scores:roundScores(round.places,round.scoringVersion),seed:firstSeed,spawnOrder};
      if(typeof opening==='function' && spawnOrder[0]===0){
        const {decisions,trainingReports,...visible}=scored;
        opening(gzipSync(JSON.stringify({players:entries.map(e=>e.tank_name),colors:entries.map(entryColors),rounds:[visible]})));
      }
      return scored;
    });
  } else if (round_count===5 && !legacy) {
    const used=new Set([firstSeed]);
    function distinct(label) {
      let map=derive(label);
      while (used.has(map)) map=(map+1)>>>0 || 1;
      used.add(map);
      return map;
    }
    const second=distinct('points-map-2'),last=distinct('points-map-3');
    rounds=[[firstSeed,false],[firstSeed,true],[second,false],[second,true],[last,Boolean(derive('points-spawn-5')&1)]]
      .map(([seed,swapSpawns])=>({...simulate(entries,seed,swapSpawns),seed,swapSpawns}));
  } else if (round_count===3) {
    const third=derive('round-3');
    rounds=[simulate(entries,firstSeed,false),simulate(entries,firstSeed,true),simulate(entries,third,Boolean(third&1))];
  } else throw new Error('Unsupported pinned round count');
  const score = [0,0];
  const reports=rounds.map(round=>{const report=round.trainingReports;delete round.trainingReports;return report;});
  const summary = rounds.map(({evidence,winner,durationTicks,outcome,places,scores,scoringVersion,honor,seed,spawnOrder}) => {
    if(trio) return {...(evidence?{evidence}:{}),winner,durationTicks,outcome,places,scores,...(scoringVersion?{scoringVersion,honor}:{}),seed,spawnOrder};
    if (winner !== null) score[winner]++;
    return outcome?{winner,durationTicks,outcome}:{winner,durationTicks};
  });
  const decisions=legacy?null:rounds.map(round=>{
    const events=round.decisions;
    delete round.decisions;
    return events;
  });
  const aggregate=trio?trioResult(summary):{winner:score[0]===score[1]?null:score[0]>score[1]?0:1};
  const colors=entries.map(entryColors);
  const replay = gzipSync(JSON.stringify({version:trio?2:1,players:entries.map(({tank_name})=>tank_name),
    ...(colors.some(Boolean)?{colors}:{}),...(trio?aggregate:{}),rounds}));
  if (replay.length > 12*1024*1024) throw new Error('Replay budget exceeded');
  return {...aggregate,summary,replay,decisions,reports};
}
if (parentPort) parentPort.postMessage(runMatch(workerData,workerData.preview?opening=>parentPort.postMessage({opening}):null));
