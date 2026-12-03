import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ACTIVE_SEASON} from '../src/ranking-mode.mjs';
import {ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION} from '../public/generated/release.mjs';
import {rankedSystemOpponents} from '../src/system-opponents.mjs';
import {RULE_VERSION} from '../src/strategy-spec.mjs';
import {testLineupSelection} from './mixed-points-cases.mjs';

export async function testChallenges({admin,player,start,auto}) {
  testLineupSelection();
  // Standings from earlier real settlements are preserved in the fixture. This phase uses
  // controlled scores; the real ranked API transaction selects and reserves each set of entries.
  const archive='fixture:'+randomUUID(),seededIds=[];
  await admin.query('UPDATE season_points SET season=$2 WHERE season=$1',[ACTIVE_SEASON,archive]);
  const humans=[];
  for(const name of ['发起','乙','丙','丁','历史甲','历史乙','配额']) humans.push(await player('匹配'+name));
  const [mine,b,c,d,reserve,other,quota]=humans;
  const bots=rankedSystemOpponents.map(bot=>({key:bot.key,versionId:bot.id,name:bot.name}));
  const invalidate=ids=>admin.query("UPDATE matches SET status='invalid',completed_at=now() WHERE id=ANY($1::uuid[])",[ids]);
  const standing=(p,n)=>admin.query(`
    INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,1,0)
    ON CONFLICT(season,user_id) DO UPDATE SET points=excluded.points`,[ACTIVE_SEASON,p.id,n]);
  async function record(lineup,{count=1,old=false,kind='challenge',status='completed',hours=0}={}) {
    const ids=Array.from({length:count},()=>randomUUID());
    await admin.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,ranking_mode,status,queued_at,completed_at)
      SELECT id,$2,$3,$4,3,$5,$6,$7,now()-$8*interval '1 hour',CASE WHEN $7='completed' THEN now() END
      FROM unnest($1::uuid[]) ids(id)`,[ids,old?archive:ACTIVE_SEASON,old?PREVIOUS_DUEL_ENGINE_VERSION:ENGINE_VERSION,RULE_VERSION,
        kind,old?'elo':'trio',status,hours]);
    for(const [slot,p] of lineup.entries()) {
      await admin.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,bot_key,bot_version,tank_name)
        SELECT id,$2,$3,$4,$5,$6,$7,$8 FROM unnest($1::uuid[]) ids(id)`,
      [ids,slot,p.id ?? null,p.tank?.id ?? null,p.version?.id ?? null,p.key ?? null,p.versionId ?? null,p.tank?.name ?? p.name]);
    }
    seededIds.push(...ids);
    return ids;
  }
  async function opponents(match) {
    return (await admin.query(`SELECT coalesce(user_id::text,bot_key) AS id FROM entries
      WHERE match_id=$1 AND slot>0 ORDER BY slot`,[match.id])).rows.map(row=>row.id);
  }
  async function probe(p) {
    const match=await start(p);
    const selected=await opponents(match);
    await invalidate([match.id]);
    return selected;
  }
  const count=async()=>Number((await admin.query('SELECT count(*) FROM matches')).rows[0].count);
  try {
    await standing(mine,200); await standing(b,199); await standing(c,201); await standing(d,210);
    assert.deepEqual(await probe(mine),[b.id,c.id].sort());
    // Meeting history only ranks lineups; it never removes one from the pool.
    const duels=await record([b,c],{old:true,count:2});
    assert.deepEqual(await probe(mine),[b.id,c.id].sort());
    const reverse=await record([b,mine],{old:true,count:2});
    const forward=await record([mine,b],{old:true,status:'completed'});
    // Three settled games with b and two with c used to disqualify this lineup.
    assert.deepEqual(await probe(mine),[b.id,c.id].sort());
    await invalidate([...duels,...reverse,...forward]);
    // With identical total absolute difference, use the sum of all three encounter counts.
    await standing(d,201);
    const tied=[b.id,c.id,d.id].sort();
    assert.deepEqual(await probe(mine),tied.slice(0,2));
    const first=humans.find(p=>p.id===tied[0]),second=humans.find(p=>p.id===tied[1]);
    const prior=await record([reserve,first,second]);
    assert.deepEqual(await probe(mine),[tied[0],tied[2]]);
    // A meeting at either initiating edge also influences selection.
    await record([first,mine],{old:true});
    assert.deepEqual(await probe(mine),tied.slice(1));
    await invalidate(prior);
    // Accepted games count toward the window; settled games older than 24 hours do not.
    const stale=await record([mine,c],{old:true,count:9,hours:25});
    assert.deepEqual(await probe(mine),tied.slice(1));
    await invalidate(stale);
    // A distant real player still precedes a closer robot; then two robots fill all remaining seats.
    await admin.query('DELETE FROM season_points WHERE season=$1 AND user_id=ANY($2::uuid[])',[ACTIVE_SEASON,[c.id,d.id]]);
    await standing(b,-2000);
    const mixed=await probe(mine);
    assert.equal(mixed[0],b.id);
    assert.ok(bots.some(bot=>bot.key===mixed[1]));
    await admin.query('DELETE FROM season_points WHERE season=$1 AND user_id=$2',[ACTIVE_SEASON,b.id]);
    assert.ok((await probe(mine)).every(id=>bots.some(bot=>bot.key===id)));
    // Exhaust every bot pair many times over. Meeting counts only reorder the
    // candidates, so the arena keeps seating lineups instead of starving.
    const blocked=[];
    for(let i=0;i<bots.length;i++) for(const peer of bots.slice(i+1)) blocked.push(...await record([reserve,bots[i],peer],{count:9}));
    const before=await count(),idempotency=randomUUID();
    const saturated=await start(mine,idempotency);
    assert.equal(await count(),before+1);
    assert.equal(saturated.id,(await start(mine,idempotency)).id);
    const seeded=await opponents(saturated);
    assert.equal(seeded.length,2);
    assert.ok(seeded.every(id=>bots.some(bot=>bot.key===id)),'saturated board seats non-bots: '+seeded);
    assert.notEqual(seeded[0],seeded[1]);
    await invalidate([saturated.id,...blocked]);
    // Daily and busy checks bridge the cutover, including old legacy's two active slots.
    // An incoming old challenge or an accepted new passive slot does not consume either limit.
    await standing(quota,250);
    const withinWindow=await record([reserve,quota],{old:true,kind:'legacy',count:359});
    await record([quota,reserve,other],{hours:25});
    const busy=await record([other,quota],{old:true,kind:'legacy',status:'running'});
    await record([other,quota],{old:true,status:'queued'});
    await record([other,quota,reserve],{count:20});
    await assert.rejects(start(quota),{status:409});
    await invalidate(busy);
    const quotaRequest=randomUUID();
    const lastAllowed=await start(quota,quotaRequest);
    await assert.rejects(start(quota),{status:409});
    await admin.query("UPDATE matches SET status='completed',completed_at=now() WHERE id=$1",[lastAllowed.id]);
    await assert.rejects(start(quota),{status:429,message:'已达到 24 小时内主动发起 360 场的排位上限。'});
    assert.equal((await start(quota,quotaRequest)).id,lastAllowed.id);
    await invalidate([withinWindow[0]]);
    await probe(quota);
    // Robot activations count their own current-season slots. Twenty passive appearances are free.
    const robot=bots[0],active=await record([robot,other,reserve],{count:19});
    await record([other,robot,reserve],{count:20});
    const botMatch=await auto(robot.key);
    assert.ok(botMatch);
    assert.equal(await auto(robot.key),null);
    await admin.query("UPDATE matches SET status='completed',completed_at=now() WHERE id=$1",[botMatch]);
    assert.equal(await auto(robot.key),null);
    await invalidate([active[0]]);
    const released=await auto(robot.key);
    assert.ok(released);
    await invalidate([released]);
  } finally {
    await invalidate(seededIds);
    await admin.query('DELETE FROM season_points WHERE season=$1 AND user_id=ANY($2::uuid[])',[ACTIVE_SEASON,humans.map(p=>p.id)]);
    await admin.query('UPDATE season_points SET season=$2 WHERE season=$1',[archive,ACTIVE_SEASON]);
  }
}
