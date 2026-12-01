import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {simulateRound} from '../public/generated/engine.mjs';

const {candidate,opponent,seed,swapSpawns}=workerData;
const {decisions,...round}=simulateRound([{slot:0,strategy:candidate},{slot:1,strategy:opponent}],seed,swapSpawns);
const replay=gzipSync(JSON.stringify(round));
if (replay.length>4*1024*1024) throw new Error('Round replay exceeds storage limit');
parentPort.postMessage({replay,events:decisions[0],winner:round.winner,durationTicks:round.durationTicks,outcome:round.outcome});
