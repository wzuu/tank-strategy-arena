import {HZ} from './frontline-engine-combat.mjs';
import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReplay,drainFrontlineSlice} from './frontline-engine.mjs';

function run({checkpoint,teams,seed,mapId,mapSnapshot,rulesSnapshot}){
  const pack=value=>gzipSync(JSON.stringify(value),{level:1});
  const state=checkpoint?JSON.parse(gunzipSync(checkpoint)):createFrontlineMatch({teams,seed:Number(seed),mapId,mapSnapshot,rulesSnapshot});
  // Publish a short opening quickly, then use the normal one-minute slices.
  advanceFrontlineMatch(state,(checkpoint?60:12)*HZ);
  const {rounds:frames,reviews}=drainFrontlineSlice(state);
  const chunk={frames:pack(frames),reviews:teams.map(t=>t.userId?pack(reviews[t.id]):null)};
  if(state.status==='completed'){
    const replay=frontlineReplay(state);
    const {version,score,winnerTeamId,map}=replay;
    const rounds=replay.rounds.map(({number,attackerId,defenderId,winnerTeamId,reason,duration,stats})=>({number,attackerId,defenderId,winnerTeamId,reason,duration,stats}));
    const {objectives,respawnSeconds,equipment}=replay;
    parentPort.postMessage({replay:pack(replay),summary:{version,score,winnerTeamId,mapId:map.id,rounds,
      mapVersion:map.version,objectives,respawnSeconds,equipment},
      chunk});
  }else{
    const {number,tick,overtime}=state.round;
    parentPort.postMessage({checkpoint:pack(state),chunk,progress:{round:number,seconds:tick/HZ,overtime:Boolean(overtime),score:state.score}});
  }
}
if(workerData)run(workerData);
else parentPort.on("message",run);
