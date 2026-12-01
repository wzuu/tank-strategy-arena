import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {ENGINE_VERSION,SEASON} from '../public/generated/release.mjs';
import {EXAMPLE,RULE_VERSION} from '../src/strategy-spec.mjs';

export async function testChallenges({postgres,request}) {
  // Other scenarios retain their complete history. These accounts form a fresh leaderboard.
  await postgres.query('UPDATE profiles SET ranked_tank_id=NULL WHERE ranked_tank_id IS NOT NULL');
  async function player(name,rating) {
    const id=randomUUID(),tank=randomUUID(),played=randomUUID(),unused=randomUUID();
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'fixture:'+id,name]);
    await postgres.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[tank,id,name]);
    await postgres.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[tank,id]);
    for (const [version,strategy] of [[played,EXAMPLE],[unused,{...EXAMPLE,rules:[]}]]) {
      await postgres.query('INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5)',
        [version,tank,RULE_VERSION,version,JSON.stringify(strategy)]);
    }
    await postgres.query('INSERT INTO ratings(season,user_id,value) VALUES($1,$2,$3)',[SEASON,id,rating]);
    const token=randomBytes(32).toString('base64url');
    const digest=createHash('sha256').update(token).digest('hex');
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest,id]);
    return {id,tank,name,played,unused,cookie:'arena_session='+token};
  }
  let clock=Date.now()-60_000;
  async function record(kind,attacker,defender,{count=1,season=SEASON,rule=RULE_VERSION,status='completed',offense=attacker.played,defense=defender?.played}={}) {
    const ids=Array.from({length:count},()=>randomUUID());
    const timestamp=new Date(clock+=100);
    await postgres.query(`
      INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,status,queued_at,completed_at,system_opponent)
      SELECT id,$2,$3,$4,1,$5,$6,$7,$7,$8 FROM unnest($1::uuid[]) ids(id)`,
      [ids,season,ENGINE_VERSION,rule,kind,status,timestamp,kind==='system'?'doubao2.1-v1':null]);
    for (const [slot,entry,version] of [[0,attacker,offense],[1,defender,defense]]) {
      if (entry) await postgres.query(`
        INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
        SELECT id,$2,$3,$4,$5,$6 FROM unnest($1::uuid[]) ids(id)`,[ids,slot,entry.id,entry.tank,version,entry.name]);
    }
    return ids[0];
  }
  const submit=(p,version=p.played)=>request('/api/challenges',{method:'POST',cookie:p.cookie,body:{tank:p.tank,version}});
  async function accepted(p,kind='challenge',version=p.played) {
    const response=await submit(p,version);
    const data=await response.json();
    assert.equal(response.status,202,JSON.stringify(data));
    assert.equal(data.match.kind,kind);
    return data.match.id;
  }
  async function defense(id) {
    const {rows:[entry]}=await postgres.query('SELECT user_id,strategy_id FROM entries WHERE match_id=$1 AND slot=1',[id]);
    return entry;
  }
  const finish=(id,status)=>postgres.query('UPDATE matches SET status=$2,completed_at=now() WHERE id=$1',[id,status]);
  const lone=await player('跨赛季定级',1000);
  await record('placement',lone,null,{season:'archived'});
  await record('placement',lone,null,{status:'invalid'});
  await finish(await accepted(lone,'system'),'invalid');

  const active=await player('发起者',1000);
  const ordered=[await player('守方甲',995),await player('守方乙',1005)].sort((a,b)=>a.id<b.id?-1:1);
  const [lowId,highId]=ordered;
  const reserve=await player('非上榜陪练',1000);
  await postgres.query('UPDATE profiles SET ranked_tank_id=NULL WHERE id=$1',[reserve.id]);
  for (const p of [active,lowId,highId]) await record('placement',p,null,{offense:p===lowId?p.unused:p.played});
  const legacy=await record('legacy',reserve,lowId);
  const legacyRead=await request('/api/challenges/'+legacy,{cookie:lowId.cookie});
  assert.equal(legacyRead.status,200);
  const {match:old}=await legacyRead.json();
  assert.deepEqual([old.kind,old.slot,old.opponent],['legacy',1,reserve.name]);
  // Passive appearances and archived/invalid matches use another version, and are newer than the legacy outing.
  await record('challenge',reserve,lowId,{defense:lowId.unused});
  await record('legacy',reserve,lowId,{season:'archived',defense:lowId.unused});
  await record('legacy',reserve,lowId,{status:'invalid',defense:lowId.unused});
  const outdated=randomUUID();
  await postgres.query('INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5)',
    [outdated,lowId.tank,'archived-rules',outdated,JSON.stringify({...EXAMPLE,version:'archived-rules'})]);
  await record('legacy',reserve,lowId,{rule:'archived-rules',defense:outdated});
  const prior=await record('challenge',active,lowId,{defense:lowId.unused});
  const lessFrequent=await accepted(active);
  assert.equal((await defense(lessFrequent)).user_id,highId.id);
  await finish(lessFrequent,'invalid');

  await postgres.query("UPDATE matches SET queued_at=now()-interval '2 days' WHERE id=$1",[prior]);
  const byId=await accepted(active);
  assert.deepEqual(await defense(byId),{user_id:lowId.id,strategy_id:lowId.played});
  assert.equal((await submit(active)).status,409);
  assert.equal((await (await request('/api/challenges',{cookie:lowId.cookie})).json()).match,null);
  const reciprocal=await accepted(lowId,'challenge',lowId.unused);
  assert.equal((await defense(reciprocal)).user_id,active.id);
  await finish(reciprocal,'completed');
  assert.deepEqual(await defense(byId),{user_id:lowId.id,strategy_id:lowId.played});
  await finish(byId,'invalid');

  // Elo distance has priority over both meeting count and the lower UUID.
  await record('challenge',highId,active,{count:2});
  await postgres.query('UPDATE ratings SET value=1100 WHERE season=$1 AND user_id=$2',[SEASON,lowId.id]);
  const closer=await accepted(active);
  assert.equal((await defense(closer)).user_id,highId.id);
  await finish(closer,'invalid');

  await postgres.query('UPDATE profiles SET ranked_tank_id=NULL WHERE id=$1',[highId.id]);
  await record('challenge',active,lowId);
  // The completed reciprocal above and this forward game exhaust two of the three slots in either direction.
  const third=await accepted(active);
  assert.deepEqual(await defense(third),{user_id:lowId.id,strategy_id:lowId.unused});
  await finish(third,'completed');
  const capped=await accepted(lowId,'system');
  assert.equal(await defense(capped),undefined);
  await finish(capped,'completed');
  await postgres.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[highId.tank,highId.id]);
  await postgres.query('UPDATE ratings SET value=1000 WHERE season=$1 AND user_id=$2',[SEASON,lowId.id]);
  const uncapped=await accepted(lowId);
  assert.equal((await defense(uncapped)).user_id,highId.id);
  await finish(uncapped,'invalid');

  const frequent=await player('主动次数测试',1000);
  await record('challenge',frequent,reserve,{count:16});
  await record('placement',frequent,null);
  await record('system',frequent,null);
  await record('legacy',reserve,frequent);
  await record('challenge',reserve,frequent,{count:21});
  await record('challenge',frequent,reserve,{status:'invalid'});
  const twentieth=await accepted(frequent);
  await finish(twentieth,'completed');
  assert.equal((await submit(frequent)).status,429);

  await postgres.query('UPDATE profiles SET ranked_tank_id=NULL WHERE ranked_tank_id IS NOT NULL');
  assert.equal((await submit(frequent)).status,429);
  const outside=await player('第 101 名兼容选手',1000);
  await record('placement',outside,null);
  const newcomer=await player('新参赛者',1000);
  // All 100 winners still appear publicly, but their outings predate the current strategy rules.
  const winners=JSON.stringify(Array.from({length:100},(_,i)=>({
    id:randomUUID(),tank:randomUUID(),version:randomUUID(),game:randomUUID(),name:'旧规则选手 '+i
  })));
  const from=`FROM jsonb_to_recordset($1::jsonb) AS p(id uuid,tank uuid,version uuid,game uuid,name text)`;
  await postgres.query(`INSERT INTO profiles(id,subject,nickname) SELECT id,'board:'||id,name ${from}`,[winners]);
  await postgres.query(`INSERT INTO tanks(id,owner_id,name) SELECT tank,id,name ${from}`,[winners]);
  await postgres.query(`UPDATE profiles SET ranked_tank_id=p.tank ${from} WHERE profiles.id=p.id`,[winners]);
  await postgres.query(`INSERT INTO strategies(id,tank_id,rule_version,digest,strategy)
    SELECT version,tank,'archived-rules',version::text,$2::jsonb ${from}`,[winners,JSON.stringify({...EXAMPLE,version:'archived-rules'})]);
  await postgres.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,status,winner_slot,completed_at)
    SELECT game,$2,$3,'archived-rules',1,'placement','completed',0,now() ${from}`,[winners,SEASON,ENGINE_VERSION]);
  await postgres.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
    SELECT game,0,id,tank,version,name ${from}`,[winners]);
  const {rows:top}=await (await request('/api/leaderboard?by=wins')).json();
  assert.equal(top.length,100);
  assert.ok(top.every(row=>row.wins===1 && row.tank_name!==outside.name));
  await finish(await accepted(newcomer,'system'),'invalid');
}
