import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {getLoadout,submitStrategy} from '../src/garage.mjs';
import {strategyData} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function prepareStrategyReceiptUpgrade(db) {
  const user=randomUUID(),tank=randomUUID(),versions=[];
  await db.query("INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,'归档账号')",[user,'receipt:'+user]);
  await db.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'归档坦克')",[tank,user]);
  for (let i=0;i<11;i++) {
    const id=randomUUID(),requestId=randomUUID(),source=JSON.stringify({...EXAMPLE,
      fallback:{...EXAMPLE.fallback,minDurationMs:100+i*20}});
    const {hash,strategy,ruleVersion}=strategyData(source);
    await db.query(`INSERT INTO strategies(id,tank_id,digest,strategy,rule_version,created_at)
      VALUES($1,$2,$3,$4,$5,'2020-01-01'::date+$6::int)`,[id,tank,hash,strategy,ruleVersion,i]);
    await db.query('INSERT INTO strategy_submissions VALUES($1,$2,$3,$4)',[user,requestId,tank,id]);
    versions.push({id,requestId,source,hash});
  }
  await db.query('UPDATE tanks SET active_strategy_id=$2 WHERE id=$1',[tank,versions.at(-1).id]);
  for (const [i,status] of ['queued','completed'].entries()) {
    const id=randomUUID();
    await db.query("INSERT INTO matches(id,season,engine_version,rule_version,seed,status) VALUES($1,'old','old','old',1,$2)",[id,status]);
    await db.query("INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,0,$2,$3,$4,'归档坦克')",
      [id,user,tank,versions[i].id]);
  }
  await db.query(`INSERT INTO practice_batches(id,user_id,request_id,tank_id,strategy_id,tank_name,opponent_name,season,
    engine_version,rule_version,queued_at,rounds,replay) VALUES($1,$2,$3,$4,$5,'归档坦克','系统','past','old','old',now(),$6,$7)`,
    [randomUUID(),user,randomUUID(),tank,versions[2].id,JSON.stringify(Array(10).fill({})),Buffer.from('old replay')]);
  await db.query(`INSERT INTO simulations(id,user_id,request_id,request_digest,candidate,candidate_digest,opponent,
    opponent_strategy,engine_version,rule_version,plan,status) VALUES($1,$2,$3,'receipt','{}','hash',$4,$5,'old','old','[{}]','completed')`,
    [randomUUID(),user,randomUUID(),{type:'self',versionId:versions[3].id},versions[3].source]);
  return async()=>{
    const found=(await db.query('SELECT id FROM strategies WHERE tank_id=$1 ORDER BY created_at',[tank])).rows;
    assert.deepEqual(found.map(v=>v.id),versions.filter((_,i)=>i!==4).map(v=>v.id));
    await assert.rejects(db.query('DELETE FROM strategies WHERE id=$1',[versions[3].id]),{code:'23503'});
    const reclaimed=versions[4],retry=await submitStrategy(db,user,{source:reclaimed.source,requestId:reclaimed.requestId});
    assert.deepEqual(retry,{tank:{id:tank,name:'归档坦克'},version:{id:reclaimed.id,digest:reclaimed.hash}});
    await assert.rejects(submitStrategy(db,user,{source:versions[5].source,requestId:reclaimed.requestId}),{status:409});
    const loadout=await getLoadout(db,user);
    assert.deepEqual(loadout.versions.map(v=>v.id),versions.slice(-6).reverse().map(v=>v.id));
    assert.equal((await db.query('SELECT FROM strategies WHERE id=$1',[reclaimed.id])).rowCount,0);
  };
}
