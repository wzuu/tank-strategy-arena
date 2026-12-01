import {parentPort, workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {simulateRound} from '../public/generated/engine.mjs';
import {simulateRound as simulateLegacyRound} from '../public/generated/engine-v1.mjs';
import {ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS} from '../public/generated/release.mjs';
import validate from '../public/generated/validate.mjs';

export function runMatch({entries, seed,engine_version=ENGINE_VERSION}) {
  const legacy=PREVIOUS_ENGINE_VERSIONS.includes(engine_version);
  if (!legacy && engine_version!==ENGINE_VERSION) throw new Error('Unsupported pinned engine');
  if (entries.length !== 2 || !entries.every((entry,index) => entry.slot === index && validate(entry.strategy))) {
    throw new Error('Invalid pinned match entries');
  }
  const firstSeed = Number(seed);
  const thirdSeed = createHash('sha256').update('round-3:'+firstSeed).digest().readUInt32LE(0) || 1;
  const simulate=legacy?simulateLegacyRound:simulateRound;
  const rounds = [
    simulate(entries, firstSeed, false),
    simulate(entries, firstSeed, true),
    simulate(entries, thirdSeed, Boolean(thirdSeed & 1))
  ];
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
