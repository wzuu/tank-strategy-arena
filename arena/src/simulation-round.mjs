import {roundScores} from '../public/trio-score.mjs';
import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {simulateRound} from '../public/generated/engine.mjs';

import {ENGINE_VERSION,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';

const {candidate,opponent,seed,swapSpawns,spawnOrder,engineVersion=ENGINE_VERSION}=workerData;
if (![ENGINE_VERSION,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION].includes(engineVersion)) throw new Error('Unsupported pinned trial engine');
const runner=[ENGINE_VERSION,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION].includes(engineVersion)?simulateRound:simulateDuel;
const {decisions,...round}=runner([candidate,...(spawnOrder?opponent:[opponent])].map((strategy,slot)=>({slot,strategy})),seed,spawnOrder ?? swapSpawns,
  {legacyScoring:engineVersion!==ENGINE_VERSION,legacyCapture:engineVersion!==ENGINE_VERSION && engineVersion!==LAST_NET_ENGINE,previousV2:engineVersion===PREVIOUS_V2_ENGINE_VERSION,previousMap:engineVersion===PREVIOUS_TRIO_ENGINE_VERSION,
    connectedStreetMap:engineVersion===CONNECTED_STREET_ENGINE_VERSION});
if(spawnOrder) { round.spawnOrder=spawnOrder; round.scores=roundScores(round.places,round.scoringVersion); }
const replay=gzipSync(JSON.stringify(round));
if (replay.length>4*1024*1024) throw new Error('Round replay exceeds storage limit');
parentPort.postMessage({replay,events:decisions[0],winner:round.winner,...(spawnOrder?{places:round.places,scores:round.scores,scoringVersion:round.scoringVersion,honor:round.honor}:{}),durationTicks:round.durationTicks,outcome:round.outcome});
