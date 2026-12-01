import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {transaction} from '../src/db.mjs';
import {INITIAL_POINTS,POINTS_SEASON} from '../src/ranking-mode.mjs';
import {createScheduledBotMatch,leaseMatch,settle} from '../src/ranking.mjs';
import {pointsDefender} from '../src/points.mjs';
import {listTrainingMatches} from '../src/training.mjs';
import {simulateJob} from '../src/worker.mjs';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {RULE_VERSION} from '../src/strategy-spec.mjs';

export async function testMixedPoints({admin,api,worker,player,start,finish}) {
  const season=POINTS_SEASON,previous='isolated-prior-season';
  const draw=Array(5).fill(null),loss=Array(5).fill(1);
  await admin.query('UPDATE season_points SET season=$2 WHERE season=$1',[season,previous]);
  await admin.query(`INSERT INTO season_bots(season,bot_key,version_id,name,points,games,wins)
    SELECT $2,bot_key,version_id,name,points,games,wins FROM season_bots WHERE season=$1`,[season,previous]);
  await admin.query('UPDATE season_bots SET points=$2,games=0,wins=0 WHERE season=$1',[season,INITIAL_POINTS]);
  const botRows=s=>admin.query('SELECT * FROM season_bots WHERE season=$1 ORDER BY bot_key',[s]).then(r=>r.rows);
  const archive=await botRows(previous);
  const botState=key=>admin.query('SELECT points,games,wins FROM season_bots WHERE season=$1 AND bot_key=$2',[season,key]).then(r=>r.rows[0]);
  const botPoints=(key,n)=>admin.query('UPDATE season_bots SET points=$3 WHERE season=$1 AND bot_key=$2',[season,key,n]);
  const userPoints=(id,n)=>admin.query('UPDATE season_points SET points=$3 WHERE season=$1 AND user_id=$2',[season,id,n]);
  const participants=id=>admin.query('SELECT * FROM entries WHERE match_id=$1 ORDER BY slot',[id]).then(r=>r.rows);
  const automatic=key=>transaction(worker,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    return createScheduledBotMatch(client,key,new Date());
  });

  // A qualification already accepted by the preceding release has only a human entry.
  const old=await player('升级前已受理'),oldId=randomUUID();
  await admin.query(`INSERT INTO matches(id,season,rule_version,engine_version,seed,kind,ranking_mode,system_opponent)
    VALUES($1,$2,$3,$4,4,'qualification','points','doubao2.1-v1')`,[oldId,season,RULE_VERSION,ENGINE_VERSION]);
  await admin.query('INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,0,$2,$3,$4,$5)',
    [oldId,old.id,old.tank.id,old.version.id,old.tank.name]);
  await finish({id:oldId},loss);
  const [oldSnapshot]=await participants(oldId);
  assert.deepEqual([oldSnapshot.rank_before,oldSnapshot.rank_after,oldSnapshot.points_before,oldSnapshot.points_after],[null,1,100,90]);
  assert.deepEqual(await botState('doubao2.1'),{points:INITIAL_POINTS,games:0,wins:0});

  const human=await player('混排选手'),qualifying=await start(human);
  await finish(qualifying,loss);
  const [h,qBot]=await participants(qualifying.id);
  assert.deepEqual([h.user_id,h.rank_before,h.rank_after,h.points_before,h.points_after],[human.id,null,5,100,90]);
  assert.deepEqual([qBot.bot_version,qBot.rank_before,qBot.rank_after,qBot.points_before,qBot.points_after],['doubao2.1-v1',1,1,100,110]);
  // Elo system appearances carry no mixed-season pair identity or points.
  for(let i=0;i<3;i++) {
    const id=randomUUID();
    await admin.query(`INSERT INTO matches(id,season,rule_version,engine_version,seed,kind,system_opponent,status,completed_at)
      VALUES($1,'old-elo',$2,$3,1,'system','doubao2.1-v1','completed',now())`,[id,RULE_VERSION,ENGINE_VERSION]);
    await admin.query('INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,0,$2,$3,$4,$5)',
      [id,human.id,human.tank.id,human.version.id,human.tank.name]);
  }
  await userPoints(human.id,110);await botPoints('doubao2.1',100);
  const passive=await automatic('doubao2.1');
  assert.ok(passive);
  assert.equal(await automatic('doubao2.1'),null,'one active queued match per bot');
  const job=await leaseMatch(worker);
  assert.deepEqual([job.id,job.entries[0].bot_key,job.entries[1].user_id],[passive,'doubao2.1',human.id]);
  const result=await simulateJob(job);
  assert.equal(await settle(worker,job,result),true);
  assert.equal(await settle(worker,job,result),false);
  const [botBefore,playerBefore]=await participants(passive);
  const margin=result.summary.reduce((n,r)=>n+(r.winner===0?1:r.winner===1?-1:0),0);
  assert.deepEqual([botBefore.points_before,botBefore.points_after,playerBefore.points_before,playerBefore.points_after],
    [100,Math.max(INITIAL_POINTS,100+2*margin),110,110-2*margin]);
  const exported=(await listTrainingMatches(api,human.id,new URLSearchParams())).matches.find(m=>m.id===passive);
  assert.deepEqual([exported.systemOpponent,exported.players,exported.viewerSlot,exported.pointsAfter,exported.opponentPointsAfter],
    ['doubao2.1-v1',['doubao2.1',human.tank.name],1,playerBefore.points_after,botBefore.points_after]);
  await userPoints(human.id,105);await botPoints('doubao2.1',106);
  const last=await start(human);
  assert.equal(last.opponent,'doubao2.1');
  await finish(last,draw);
  await assert.rejects(start(human),{status:409});
  await userPoints(human.id,110);await botPoints('doubao2.1',100);
  assert.equal(await automatic('doubao2.1'),null,'qualification and both directions exhaust the three meetings');
  await userPoints(human.id,-9);
  const belowZero=await start(human);
  await finish(belowZero,loss);
  assert.equal((await participants(belowZero.id))[0].points_after,-19);

  const grok='grok4.7',muse='muse1.3',deepseek='deepseek4.1flash';
  // Recent encounters from an older season consume neither this season's pair cap nor the bot's daily budget.
  await admin.query(`WITH previous_games AS (
    INSERT INTO matches(id,season,rule_version,engine_version,seed,kind,ranking_mode,mixed_points,status,completed_at)
    SELECT gen_random_uuid(),$1,$2,$3,1,'challenge','points',true,'completed',now() FROM generate_series(1,20) RETURNING id)
    INSERT INTO entries(match_id,slot,bot_key,bot_version,tank_name)
    SELECT g.id,b.slot,b.key,b.key||'-v1',b.key FROM previous_games g
    CROSS JOIN (VALUES (0,$4::text),(1,$5::text)) b(slot,key)`,[previous,RULE_VERSION,ENGINE_VERSION,grok,muse]);
  let sample;
  for(const [active,passive] of [[grok,muse],[muse,grok],[grok,muse]]) {
    await botPoints(active,100);await botPoints(passive,101);
    const id=await automatic(active);
    assert.ok(id);
    const [first,second]=await participants(id);
    assert.deepEqual([first.user_id,first.bot_key,first.bot_version,second.bot_key,second.bot_version],
      [null,active,active+'-v1',passive,passive+'-v1']);
    await finish({id},draw);
    sample=id;
  }
  assert.equal(await automatic(grok),null,'a bot cannot make a fourth mixed-direction meeting');
  const floor=await automatic(deepseek);
  assert.ok(floor);
  await finish({id:floor},loss);
  const [loser,winner]=await participants(floor);
  assert.deepEqual([loser.bot_key,loser.points_before,loser.points_after,winner.bot_key,winner.points_before,winner.points_after],
    [deepseek,INITIAL_POINTS,INITIAL_POINTS,muse,101,111]);
  assert.deepEqual(await botState(deepseek),{points:INITIAL_POINTS,games:1,wins:0});

  // Count an account's active entries only, independently of its available higher opponent.
  await admin.query(`WITH copied AS (
    INSERT INTO matches(id,season,rule_version,engine_version,seed,kind,ranking_mode,mixed_points,status,completed_at)
    SELECT gen_random_uuid(),season,rule_version,engine_version,seed,kind,ranking_mode,mixed_points,'completed',now()
    FROM matches CROSS JOIN generate_series(1,17) WHERE id=$1 RETURNING id)
    INSERT INTO entries(match_id,slot,bot_key,bot_version,tank_name)
    SELECT c.id,e.slot,e.bot_key,e.bot_version,e.tank_name FROM copied c CROSS JOIN entries e WHERE e.match_id=$1`,[sample]);
  await userPoints(human.id,140);
  assert.ok(await pointsDefender(worker,null,100,grok));
  await admin.query('UPDATE settings SET ranked_enabled=false');
  assert.equal(await automatic(grok),null);
  await admin.query('UPDATE settings SET ranked_enabled=true');
  const twentieth=await automatic(grok);
  assert.ok(twentieth);
  await finish({id:twentieth},draw);
  assert.equal(await automatic(grok),null,'20 active matches in 24 hours');
  await userPoints(human.id,100);await botPoints(grok,101);
  const defended=await start(human);
  assert.equal(defended.system_opponent,'grok4.7-v1');
  await finish(defended,draw);
  assert.deepEqual(await botRows(previous),archive);
}
