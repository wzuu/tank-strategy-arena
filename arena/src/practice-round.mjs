import {roundScores} from '../public/trio-score.mjs';
import {parentPort,workerData} from 'node:worker_threads';
import {simulateRound} from '../public/generated/engine.mjs';

function run({strategies,seed,swap=false,spawnOrder}){
  const entries=strategies.map((strategy,slot)=>({slot,strategy}));
  const round=simulateRound(entries,seed,spawnOrder??swap);
  if(entries.length===3){
    round.scores=roundScores(round.places,round.scoringVersion);
    round.spawnOrder=spawnOrder??[0,1,2];
  }
  parentPort.postMessage(round);
}
if(workerData)run(workerData);
else parentPort.on('message',run);
