import {HZ} from './frontline-engine-combat.mjs';
import {parentPort,workerData} from 'node:worker_threads';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReplay,drainFrontlineSlice} from './frontline-engine.mjs';
import {activateRecovery} from './frontline-overtime.mjs';

function run({checkpoint,teams,seed,mapId,mapSnapshot,rulesSnapshot,repair,segment}){
  const pack=value=>gzipSync(JSON.stringify(value),{level:1});
  const state=checkpoint?JSON.parse(gunzipSync(checkpoint)):createFrontlineMatch({teams,seed:Number(seed),mapId,mapSnapshot,rulesSnapshot});
  if(repair){
    if(!checkpoint || repair.afterSegment!==segment)throw Error('Stale overtime repair');
    activateRecovery(state,repair);
  }
  // Only an operator can return a paused row to the claimable queue.
  // Start a new observation window without discarding the match or score.
  if(state.status==='paused'){
    state.status='running';
    delete state.stopReason;
    delete state.round.standoff;
    state.round.events.push({type:'overtimeResume',t:(state.round.tick+1)/HZ});
  }
  if(state.status!=='running')throw Error('Not a resumable match');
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
      ...(state.recovery?{recovery:state.recovery}:{}),
      ...(state.rules.overtimePolicy?{overtimePolicy:state.rules.overtimePolicy}:{}),
      mapVersion:map.version,objectives,respawnSeconds,equipment},
      chunk});
  }else{
    const {number,tick,overtime}=state.round;
    parentPort.postMessage({status:state.status,checkpoint:pack(state),chunk,
      progress:{round:number,seconds:tick/HZ,overtime:Boolean(overtime),score:state.score,
        ...(state.stopReason?{reason:state.stopReason}:{}),...(state.recovery?{recovery:state.recovery}:{})}});
  }
}
if(workerData)run(workerData);
else parentPort.on("message",run);
