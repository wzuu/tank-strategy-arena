import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createPracticeBatch} from '../src/practice-batches.mjs';
import {createSimulation} from '../src/simulation-jobs.mjs';
import {listTrainingMatches} from '../src/training.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {doubaoOpponent} from '../src/system-opponents.mjs';

export async function testBotLeaderTraining(api,player,other,leader) {
  const request={requestId:randomUUID()};
  const batch=await createPracticeBatch(api,player.id,request);
  const previous=await createPracticeBatch(api,player.id,request);
  assert.deepEqual([previous.id,previous.fallback,batch.fallback],[batch.id,false,false]);
  const replay=JSON.parse(gunzipSync(batch.replayGzip));
  assert.equal(replay.players.length,3);
  assert.deepEqual(replay.players.slice(0,2),[player.tank.name,leader.name]);
  assert.equal(replay.rounds.length,10);
  const history=await listTrainingMatches(api,player.id,new URLSearchParams({type:'practice'}));
  assert.deepEqual(history.matches.map(m=>[m.id,m.players]),[[batch.id,replay.players]]);
  for (const [source,owner,expected] of [['leader',player,leader],['system',other,doubaoOpponent]]) {
    const trial=await createSimulation(api,owner.id,{source:JSON.stringify(EXAMPLE),opponent:{type:source},rounds:1});
    assert.deepEqual([trial.opponent.type,trial.opponent.players[0].systemId,trial.opponent.players[0].name],[source,expected.id,expected.name]);
    assert.equal('strategy' in trial.opponent,false);
    assert.equal('rules' in trial.opponent,false);
  }
}
