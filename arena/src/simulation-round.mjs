import {roundScores} from '../public/trio-score.mjs';
import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {simulateRound} from '../public/generated/engine.mjs';

import {podiumEngine,ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';

const {candidate,opponent,seed,swapSpawns,spawnOrder,engineVersion=ENGINE_VERSION}=workerData;
if (![ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION].includes(engineVersion)) throw new Error('Unsupported pinned trial engine');
const runner=[ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION].includes(engineVersion)?simulateRound:simulateDuel;
const startedAt=performance.timeOrigin+performance.now();
const {decisions,trainingReports,...round}=runner([candidate,...(spawnOrder?opponent:[opponent])].map((strategy,slot)=>({slot,strategy})),seed,spawnOrder ?? swapSpawns,
  {stableEvade:engineVersion===ENGINE_VERSION,reviewSlots:podiumEngine(engineVersion)?[0]:[],fullTrace:workerData.dryRun===true,legacyScoring:!podiumEngine(engineVersion),legacyCapture:!podiumEngine(engineVersion) && engineVersion!==LAST_NET_ENGINE,previousV2:engineVersion===PREVIOUS_V2_ENGINE_VERSION,previousMap:engineVersion===PREVIOUS_TRIO_ENGINE_VERSION,
    connectedStreetMap:engineVersion===CONNECTED_STREET_ENGINE_VERSION});
const execution={startedAt,finishedAt:performance.timeOrigin+performance.now()};
if(spawnOrder) { round.spawnOrder=spawnOrder; round.scores=roundScores(round.places,round.scoringVersion); }
if(workerData.dryRun){
  parentPort.postMessage({trace:gzipSync(JSON.stringify({engineVersion,seed,opponent:workerData.opponentInfo,slot:0,round,events:decisions[0],analysis:trainingReports[0]}))});
}else{
  const replay=gzipSync(JSON.stringify(round));
  if (replay.length>4*1024*1024) throw new Error('Round replay exceeds storage limit');
  parentPort.postMessage({replay,execution,events:decisions[0],analysis:trainingReports?.[0],evidence:round.evidence,winner:round.winner,...(spawnOrder?{places:round.places,scores:round.scores,scoringVersion:round.scoringVersion,honor:round.honor}:{}),durationTicks:round.durationTicks,outcome:round.outcome});
}
