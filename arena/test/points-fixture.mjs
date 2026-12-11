import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {pool as api,transaction} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {createChallenge,createScheduledBotMatch,leaderboard,leaseMatch,settle} from '../src/ranking.mjs';
import {ACTIVE_SEASON,RANKED_MODE} from '../src/ranking-mode.mjs';
import {rankedSystemOpponents} from '../src/system-opponents.mjs';
import {PREVIOUS_DUEL_ENGINE_VERSION} from '../public/generated/release.mjs';
import {submitStrategy} from '../src/garage.mjs';
import {runMatch} from '../src/run-match.mjs';
import {trioResult,seasonAwards} from '../public/trio-score.mjs';
import {listPersonalHistory} from '../src/personal-history.mjs';
import {listTrainingMatches} from '../src/training.mjs';
import {testBotLeaderTraining} from './bot-leader-training.mjs';
import {testChallenges} from './challenge-fixture.mjs';
import {testBotSchedule} from './bot-schedule-fixture.mjs';
import {testRankedWallet} from './ranked-wallet-fixture.mjs';

const admin=new pg.Pool({connectionString:process.env.TEST_ADMIN_URL});
const worker=new pg.Pool({connectionString:process.env.TEST_WORKER_URL});
async function player(name) {
  const id=randomUUID();
  await admin.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'three:'+id,name]);
  return {id,...await submitStrategy(api,id,{source:JSON.stringify(EXAMPLE)})};
}
const start=(p,key)=>createChallenge(api,p.id,null,null,key);
async function finish(match) {
  const job=await leaseMatch(worker);
  assert.equal(job.id,match.id);
  const result=runMatch(job);
  assert.equal(await settle(worker,job,result),true);
  assert.equal(await settle(worker,job,result),false);
  return {job,result};
}
const auto=bot=>transaction(worker,async client=>{
  await client.query('SELECT pg_advisory_xact_lock(812036)');
  return createScheduledBotMatch(client,bot);
});
try {
  assert.equal(RANKED_MODE,'trio');
  await migrate(admin);
  await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
  const initial=await leaderboard(api,'points');
  assert.deepEqual(initial.rows.map(r=>[r.type,r.points,r.rank]),Array(4).fill(['system',100,1]));
  const players=[];
  for (const name of ['甲','乙','丙','丁']) players.push(await player(name));
  const bots=[...rankedSystemOpponents].sort((a,b)=>a.key.localeCompare(b.key));
  await testBotLeaderTraining(api,players[0],players[1],bots[0]);
  // Four players qualify on the same pair of baselines. Their two opponents never spend a mutual meeting.
  for (const p of players) {
    const key=randomUUID(),match=await start(p,key);
    assert.equal((await start(p,key)).id,match.id);
    await assert.rejects(start(p),{status:409});
    assert.deepEqual(match.participants.map(v=>v.systemId),[null,'doubao2.1-v1','muse1.3-v1']);
    const {job,result}=await finish(match);
    assert.equal(job.round_count,3);
    const replay=JSON.parse(gunzipSync(result.replay));
    assert.equal(replay.version,2);
    assert.deepEqual(trioResult(replay.rounds).scores,result.scores);
    assert.deepEqual(replay.rounds.map(r=>r.spawnOrder),[[0,1,2],[1,2,0],[2,0,1]]);
    const history=(await listPersonalHistory(api,p.id,new URLSearchParams('type=ranked'))).matches[0];
    assert.equal(history.points_after,100+seasonAwards(result.places)[0]);
    assert.equal(history.ranked_role,'active');assert.ok(history.ranked_coins>=20 && history.ranked_coins<=60);
    assert.equal((await admin.query('SELECT FROM entries WHERE match_id=$1 AND user_id IS NULL AND (ranked_coins IS NOT NULL OR ranked_xp_units IS NOT NULL)',[job.id])).rowCount,0);
    assert.deepEqual(history.participants.map(v=>v.place),result.places);
    for (const v of history.participants.slice(1)) assert.ok(v.pointsAfter>=100);
  }
  // Prefer two compatible real players even when a bot's score is closer.
  const selected=await start(players[0]);
  assert.equal(selected.kind,'challenge');
  assert.deepEqual(selected.participants.map(p=>p.type),['player','player','player']);
  const {job,result}=await finish(selected);
  const seen=[];
  for (const e of job.entries) {
    const row=(await listTrainingMatches(api,e.user_id,new URLSearchParams())).matches.find(r=>r.id===selected.id);
    assert.equal(row.formatVersion,2);
    assert.equal(row.viewerSlot,e.slot);
    assert.deepEqual(row.places,result.places);
    assert.deepEqual(row.score,result.scores);
    assert.equal(row.participants.length,3);
    seen.push(row.viewerSlot);
  }
  assert.deepEqual(seen,[0,1,2]);
  const robot=await auto('grok4.7');
  assert.ok(robot);
  assert.equal(await auto('grok4.7'),null);
  const botJob=(await finish({id:robot})).job;
  assert.equal(botJob.entries.length,3);
  assert.deepEqual(botJob.entries.map(p=>p.bot_key),['grok4.7',null,null]);
  assert.deepEqual((await admin.query('SELECT ranked_coins FROM entries WHERE match_id=$1 ORDER BY slot',[robot])).rows.map(r=>r.ranked_coins),[null,10,10]);
  await admin.query('UPDATE settings SET ranked_enabled=false');
  assert.equal(await auto('deepseek4.1flash'),null);
  await assert.rejects(start(players[2]),{status:503});
  await admin.query('UPDATE settings SET ranked_enabled=true');

  // A pre-cutover mixed-points match is still a five-round match, settled into its old season only.
  const old=randomUUID(),p=players[0],season='points-five-archive';
  await admin.query(`INSERT INTO matches(id,kind,ranking_mode,season,engine_version,rule_version,seed,system_opponent,mixed_points)
    VALUES($1,'qualification','points',$2,$3,'tank-ranked-v2',7,'doubao2.1-v1',true)`,[old,season,PREVIOUS_DUEL_ENGINE_VERSION]);
  await admin.query(`INSERT INTO season_bots(season,bot_key,name,version_id,points) VALUES($1,'doubao2.1','doubao2.1','doubao2.1-v1',100)`,[season]);
  await admin.query(`INSERT INTO entries(match_id,slot,tank_name,user_id,tank_id,strategy_id,bot_key,bot_version)
    VALUES($1,0,$2,$3,$4,$5,NULL,NULL),($1,1,'doubao2.1',NULL,NULL,NULL,'doubao2.1','doubao2.1-v1')`,
    [old,p.tank.name,p.id,p.tank.id,p.version.id]);
  const before=(await leaderboard(api,'points',p.id)).standing;
  assert.equal((await finish({id:old})).result.summary.length,5);
  assert.deepEqual((await leaderboard(api,'points',p.id)).standing,before);
  assert.notEqual((await leaderboard(api,'points',p.id,season)).standing.points,null);
  assert.notEqual(ACTIVE_SEASON,season);
  await testChallenges({admin,player,start,auto});
  await testBotSchedule({admin,worker,api});
  await testRankedWallet({admin,worker,api,template:selected.id});
} finally {
  await Promise.all([admin.end(),api.end(),worker.end()]);
}
