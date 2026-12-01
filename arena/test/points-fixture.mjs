import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {pool as api} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {strategyData} from '../src/validation.mjs';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';
import {createChallenge,leaderboard,leaseMatch,practiceOpponent,settle} from '../src/ranking.mjs';
import {INITIAL_POINTS,RANKED_MODE,POINTS_SEASON} from '../src/ranking-mode.mjs';
import {rankedSystemOpponents} from '../src/system-opponents.mjs';
import {pointsDefender} from '../src/points.mjs';
import {submitStrategy} from '../src/garage.mjs';
import {runMatch} from '../src/run-match.mjs';
import {listPersonalHistory} from '../src/personal-history.mjs';
import {testBotLeaderTraining} from './bot-leader-training.mjs';

const admin=new pg.Pool({connectionString:process.env.TEST_ADMIN_URL});
const worker=new pg.Pool({connectionString:process.env.TEST_WORKER_URL});
async function player(name) {
  const id=randomUUID();
  await admin.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'points:'+id,name]);
  const loadout=await submitStrategy(api,id,{source:JSON.stringify(LEGACY_EXAMPLE)});
  return {id,...loadout};
}
async function start(player,key) {
  return createChallenge(api,player.id,null,null,key);
}
function outcomes(winners) {
  const net=winners.reduce((s,w)=>s+(w===0?1:w===1?-1:0),0);
  return {summary:winners.map(winner=>({winner,durationTicks:5400})),winner:net===0?null:net>0?0:1,replay:Buffer.alloc(0)};
}
async function finish(match,winners) {
  const job=await leaseMatch(worker);
  assert.equal(job.id,match.id);
  const result=outcomes(winners);
  assert.equal(await settle(worker,job,result),true);
  assert.equal(await settle(worker,job,result),false);
  return job;
}
const noOpponent=error=>error.status===409 && error.message==='暂无可挑战的更高积分对手';
try {
  assert.equal(RANKED_MODE,'points');
  await migrate(admin);
  await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
  const initialBoard=await leaderboard(api,'points');
  const orderedBots=[...rankedSystemOpponents].sort((a,b)=>a.key<b.key?-1:1);
  assert.deepEqual(initialBoard.rows.map(r=>[r.type,r.bot_key,r.tank_name,r.points,r.rank,r.games,r.wins]),
    orderedBots.map(bot=>['system',bot.key,bot.name,INITIAL_POINTS,1,0,0]));
  const initialLeader=await practiceOpponent(api);
  assert.equal(initialLeader.bot_version,orderedBots[0].id);
  assert.deepEqual(initialLeader.strategy,orderedBots[0].strategy);
  const a=await player('低分'),b=await player('同分甲'),c=await player('同分乙'),d=await player('较高');
  await testBotLeaderTraining(api,a,b,orderedBots[0]);
  const retryAfterQualification=randomUUID();
  for (const [p,winners] of [[a,[1,1,1,1,1]],[b,[0,1,null,null,null]],[c,[null,null,null,null,null]],[d,[0,0,0,1,null]]]) {
    const placement=await start(p);
    assert.deepEqual([placement.kind,placement.opponent,placement.round_count],['qualification','doubao2.1',5]);
    await assert.rejects(start(p),{status:409});
    const job=await finish(placement,winners);
    if (p===a) {
      const sampled=runMatch({...job,seed:17});
      assert.deepEqual(runMatch({...job,seed:17}),sampled);
      const {rounds}=JSON.parse(gunzipSync(sampled.replay));
      assert.equal(rounds.length,5);
      assert.equal(new Set(rounds.map(r=>r.seed)).size,3);
      for (const i of [0,2]) {
        assert.equal(rounds[i].seed,rounds[i+1].seed);
        assert.deepEqual(rounds[i].walls,rounds[i+1].walls);
        const spawn=(r,slot)=>r.frames[0].tanks.find(t=>t[0]===slot).slice(1,4);
        assert.deepEqual(spawn(rounds[i],0),spawn(rounds[i+1],1));
        assert.deepEqual(spawn(rounds[i],1),spawn(rounds[i+1],0));
      }
      assert.deepEqual([job.entries[1].bot_key,job.entries[1].bot_version],['doubao2.1','doubao2.1-v1']);
      assert.equal((await pointsDefender(api,a.id,90)).bot_key,orderedBots[0].key);
    }
  }
  const board=await leaderboard(api,'points',a.id);
  assert.deepEqual(board.rows.map(r=>[r.points,r.rank]),[[106,1],[104,2],...Array.from({length:5},()=>[100,3]),[90,8]]);
  assert.deepEqual(board.standing,{rank:8,points:90});
  const openingBot=board.rows.find(r=>r.bot_key==='doubao2.1');
  assert.deepEqual([openingBot.games,openingBot.wins],[4,1]);
  await admin.query('UPDATE season_bots SET points=$1 WHERE season=$2',[INITIAL_POINTS,POINTS_SEASON]);
  await assert.rejects(start(d,retryAfterQualification),noOpponent);
  const stable=b.id<c.id ? b : c,other=stable===b?c:b;
  const predicted=await submitStrategy(api,stable.id,{source:JSON.stringify(EXAMPLE)});
  const picked=await start(a);
  assert.equal(picked.opponent,stable.tank.name);
  const latest=await submitStrategy(api,stable.id,{source:JSON.stringify({...EXAMPLE,rules:[]})});
  const first=await finish(picked,[null,null,null,null,null]);
  assert.equal(first.entries[1].strategy_id,predicted.version.id);
  assert.notEqual(first.entries[1].strategy_id,latest.version.id);
  const lessRecent=await start(a);
  assert.equal(lessRecent.opponent,other.tank.name);
  await finish(lessRecent,[0,0,0,1,null]);
  const history=(await listPersonalHistory(api,a.id,new URLSearchParams())).matches;
  const settled=history.find(m=>m.id===lessRecent.id);
  assert.deepEqual([settled.points_before,settled.points_after,settled.opponent_points_before,settled.opponent_points_after],[90,94,100,96]);
  assert.equal(settled.rounds.length,5);
  assert.equal(settled.rating_after,null);
  assert.equal((await admin.query('SELECT 1 FROM ratings')).rowCount,0);
  const leaderVersion=(await practiceOpponent(api)).strategy_id;
  assert.equal(leaderVersion,d.version.id);
  await submitStrategy(api,d.id,{source:JSON.stringify(EXAMPLE)});
  assert.equal((await practiceOpponent(api)).strategy_id,leaderVersion);

  // Existing Elo meetings count in both directions even though their scores never enter points matching.
  for (let i=0;i<2;i++) {
    const id=randomUUID();
    await admin.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,status,completed_at)
      VALUES($1,'elo-old','old','old',1,'challenge','completed',now())`,[id]);
    for (const [slot,p] of [other,a].entries()) await admin.query(
      'INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,$2,$3,$4,$5,$6)',
      [id,slot,p.id,p.tank.id,p.version.id,p.tank.name]);
  }
  const skipped=await start(a);
  assert.equal(skipped.opponent,orderedBots[0].name);
  await finish(skipped,[null,null,null,null,null]);
  await admin.query('UPDATE season_points SET points=104 WHERE user_id=$1 AND season=$2',[stable.id,POINTS_SEASON]);
  await assert.rejects(start(stable),noOpponent);
  await assert.rejects(start(d),noOpponent);
  await admin.query('UPDATE season_points SET points=-9 WHERE user_id=$1 AND season=$2',[a.id,POINTS_SEASON]);
  await finish(await start(a),[1,1,1,1,1]);
  assert.equal((await leaderboard(api,'points',a.id)).standing.points,-19);

  // A defender outside the displayed top 100 can still be the nearest eligible higher player.
  await admin.query(`WITH inserted AS (
    INSERT INTO profiles(id,subject,nickname) SELECT gen_random_uuid(),'filler-'||i,'占位' FROM generate_series(1,101)i RETURNING id)
    INSERT INTO season_points(season,user_id,points,games,wins) SELECT $1,id,900,1,0 FROM inserted`,[POINTS_SEASON]);
  assert.equal((await leaderboard(api,'points',a.id)).rows.length,100);
  const outside=await start(a);
  assert.ok(orderedBots.some(bot=>bot.name===outside.opponent));
  assert.ok(!(await leaderboard(api,'points')).rows.some(r=>r.tank_name===outside.opponent));
  await finish(outside,[null,null,null,null,null]);
  await admin.query('UPDATE season_bots SET points=105 WHERE season=$1 AND bot_key=$2',[POINTS_SEASON,orderedBots[0].key]);
  assert.equal((await finish(await start(d,retryAfterQualification),[null,null,null,null,null])).entries[1].bot_key,orderedBots[0].key);
  const {testMixedPoints}=await import('./mixed-points-cases.mjs');
  await testMixedPoints({admin,api,worker,player,start,finish});
  const {testBotSchedule}=await import('./bot-schedule-fixture.mjs');
  await testBotSchedule({admin,worker,api});
  await assert.rejects(worker.query('UPDATE strategies SET digest=$1',[strategyData(JSON.stringify(EXAMPLE)).hash]),{code:'42501'});
} finally {
  await Promise.all([admin.end(),api.end(),worker.end()]);
}
