import {parentPort, workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {simulateRound} from '../public/generated/engine.mjs';
import validate from '../public/generated/validate.mjs';

export function runMatch({entries, seed}) {
  if (entries.length !== 2 || !entries.every((entry,index) => entry.slot === index && validate(entry.strategy))) {
    throw new Error('Invalid pinned match entries');
  }
  const firstSeed = Number(seed);
  const thirdSeed = createHash('sha256').update('round-3:'+firstSeed).digest().readUInt32LE(0) || 1;
  const rounds = [
    simulateRound(entries, firstSeed, false),
    simulateRound(entries, firstSeed, true),
    simulateRound(entries, thirdSeed, Boolean(thirdSeed & 1))
  ];
  const score = [0,0];
  const summary = rounds.map(({winner,durationTicks}) => {
    if (winner !== null) score[winner]++;
    return {winner,durationTicks};
  });
  const replay = gzipSync(JSON.stringify({version:1,players:entries.map(({tank_name}) => tank_name),rounds}));
  if (replay.length > 12*1024*1024) throw new Error('Replay budget exceeded');
  return {winner:score[0] === score[1] ? null : score[0] > score[1] ? 0 : 1,summary,replay};
}
if (parentPort) parentPort.postMessage(runMatch(workerData));
