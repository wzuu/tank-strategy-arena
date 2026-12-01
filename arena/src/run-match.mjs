import {parentPort, workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {simulateRound} from '../public/generated/engine.mjs';
import {simulateRound as simulateLegacyRound} from '../public/generated/engine-v1.mjs';
import {ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import validate from '../public/generated/validate.mjs';

export function runMatch({entries,seed,engine_version=ENGINE_VERSION,round_count=3}) {
  const legacy=PREVIOUS_ENGINE_VERSIONS.includes(engine_version);
  const previousV2=engine_version===PREVIOUS_V2_ENGINE_VERSION;
  if (!legacy && !previousV2 && engine_version!==ENGINE_VERSION) throw new Error('Unsupported pinned engine');
  if (entries.length !== 2 || !entries.every((entry,index) => entry.slot === index && validate(entry.strategy))) {
    throw new Error('Invalid pinned match entries');
  }
  const firstSeed = Number(seed);
  const derive=label=>createHash('sha256').update(label+':'+firstSeed).digest().readUInt32LE(0) || 1;
  const simulate=legacy?simulateLegacyRound:(entries,seed,swap)=>simulateRound(entries,seed,swap,{previousV2});
  let rounds;
  if (round_count===5 && !legacy) {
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
  const summary = rounds.map(({winner,durationTicks,outcome}) => {
    if (winner !== null) score[winner]++;
    return outcome?{winner,durationTicks,outcome}:{winner,durationTicks};
  });
  const decisions=legacy?null:rounds.map(round=>{
    const events=round.decisions;
    delete round.decisions;
    return events;
  });
  const replay = gzipSync(JSON.stringify({version:1,players:entries.map(({tank_name}) => tank_name),rounds}));
  if (replay.length > 12*1024*1024) throw new Error('Replay budget exceeded');
  return {winner:score[0] === score[1] ? null : score[0] > score[1] ? 0 : 1,summary,replay,decisions};
}
if (parentPort) parentPort.postMessage(runMatch(workerData));
