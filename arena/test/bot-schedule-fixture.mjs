import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {nextBotSlot,dispatchBotSlot,runBotSchedule} from '../src/bot-schedule.mjs';

// Keep the real worker role, transaction, ranking lock, FK and uniqueness.
// Substitute the database clock so the suite can run between the actual slots.
function atTime(pool,now) {
  return {connect:async()=>{
    const client=await pool.connect();
    return {release:()=>client.release(),query:(sql,args)=>
      sql==='SELECT clock_timestamp() AS now'?client.query('SELECT $1::timestamptz AS now',[now]):client.query(sql,args)};
  }};
}

export async function testBotSchedule({admin,worker,api}) {
  const hour=new Date('2031-04-12T12:00:00.000Z');
  const minute=n=>new Date(hour.getTime()+n*60000);
  const botNames=['doubao2.1','muse1.3','grok4.7','deepseek4.1flash'];
  const bots=Array.from({length:7},(_,i)=>({key:'bot-'+i}));
  for (const [i,name] of botNames.entries()) {
    assert.deepEqual(nextBotSlot(new Date(minute(i*10).getTime()-1)),{at:minute(i*10),botKey:name});
  }
  assert.deepEqual(nextBotSlot(minute(30)),{at:minute(60),botKey:botNames[0]});
  assert.deepEqual(nextBotSlot(minute(7)),{at:minute(10),botKey:botNames[1]});
  assert.deepEqual(nextBotSlot(minute(48)),{at:minute(60),botKey:botNames[0]});
  assert.deepEqual(nextBotSlot(minute(30),bots.slice(0,5)),{at:minute(40),botKey:'bot-4'});
  assert.deepEqual(nextBotSlot(minute(40),bots.slice(0,6)),{at:minute(50),botKey:'bot-5'});
  assert.equal(nextBotSlot(hour,[]),null);
  const rotation=Array.from({length:14},(_,i)=>nextBotSlot(minute(i*10-1),bots));
  assert.equal(new Set(rotation.slice(0,7).map(s=>s.botKey)).size,7);
  for (let i=0;i<rotation.length;i++) {
    assert.equal(rotation[i].at.getTime(),minute(i*10).getTime());
    if (i>=7) assert.equal(rotation[i].botKey,rotation[i-7].botKey);
    if (i) assert.equal(rotation[i].botKey,bots[(bots.findIndex(b=>b.key===rotation[i-1].botKey)+1)%7].key);
  }
  const clockRead=Promise.withResolvers(),stop=new AbortController();
  const idle=runBotSchedule({query:async()=>{
    clockRead.resolve();
    return {rows:[{now:minute(41)}]};
  }},stop.signal,()=>assert.fail('a started worker must wait for the next slot'));
  await clockRead.promise;
  stop.abort();
  await idle;

  const season='scheduler-test-'+randomUUID();
  const slot={at:hour,botKey:botNames[0]};
  const onTime=atTime(worker,new Date(hour.getTime()+20));
  const dispatch=(pool,fn,selected=slot)=>dispatchBotSlot(pool,selected,fn,season);
  const receipts=async()=> (await admin.query('SELECT bot_key,match_id FROM bot_challenge_slots WHERE season=$1 ORDER BY slot_at',[season])).rows;
  const insertMatch=async client=>{
    const id=randomUUID();
    await client.query('INSERT INTO matches(id,season,engine_version,rule_version,seed) VALUES($1,$2,$3,$3,1)',[id,season,'scheduler-test']);
    return id;
  };
  try {
    await dispatch(atTime(worker,new Date(hour.getTime()-1)),()=>assert.fail('early slot'));
    await dispatch(atTime(worker,minute(1)),()=>assert.fail('obsolete slot'));
    assert.deepEqual(await receipts(),[]);
    await assert.rejects(dispatch(onTime,async client=>{
      await insertMatch(client);throw new Error('fixture rollback');
    }),/fixture rollback/);
    assert.deepEqual(await receipts(),[]);
    assert.equal((await admin.query('SELECT id FROM matches WHERE season=$1',[season])).rowCount,0);
    let attempts=0,match;
    const create=async(client,key,at)=>{
      attempts++;
      assert.equal(key,slot.botKey);assert.deepEqual(at,slot.at);
      match=await insertMatch(client);
      return match;
    };
    await Promise.all(Array.from({length:8},()=>dispatch(onTime,create)));
    await dispatch(onTime,()=>assert.fail('redelivery'));
    assert.equal(attempts,1);
    assert.deepEqual(await receipts(),[{bot_key:slot.botKey,match_id:match}]);
    const skipped={at:minute(10),botKey:botNames[1]};
    await dispatch(atTime(worker,skipped.at),async()=>null,skipped);
    await dispatch(atTime(worker,skipped.at),()=>assert.fail('skipped slot was replayed'),skipped);
    assert.deepEqual((await receipts())[1],{bot_key:skipped.botKey,match_id:null});
    await assert.rejects(api.query('SELECT * FROM bot_challenge_slots LIMIT 1'),{code:'42501'});
  } finally {
    await admin.query('DELETE FROM bot_challenge_slots WHERE season=$1',[season]);
    await admin.query('DELETE FROM matches WHERE season=$1',[season]);
  }
}
