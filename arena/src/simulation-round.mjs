import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {simulateRound} from '../public/generated/engine.mjs';

import {ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';

const {candidate,opponent,seed,swapSpawns,engineVersion=ENGINE_VERSION}=workerData;
if (![ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION].includes(engineVersion)) throw new Error('Unsupported pinned trial engine');
const runner=[ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION].includes(engineVersion)?simulateRound:simulateDuel;
const {decisions,...round}=runner([{slot:0,strategy:candidate},{slot:1,strategy:opponent}],seed,swapSpawns,
  {previousV2:engineVersion===PREVIOUS_V2_ENGINE_VERSION,previousMap:engineVersion===PREVIOUS_TRIO_ENGINE_VERSION,
    connectedStreetMap:engineVersion===CONNECTED_STREET_ENGINE_VERSION});
const replay=gzipSync(JSON.stringify(round));
if (replay.length>4*1024*1024) throw new Error('Round replay exceeds storage limit');
parentPort.postMessage({replay,events:decisions[0],winner:round.winner,durationTicks:round.durationTicks,outcome:round.outcome});
