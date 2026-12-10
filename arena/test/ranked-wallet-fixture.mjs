import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {settle} from '../src/ranking.mjs';
import {PODIUM,trioResult} from '../public/trio-score.mjs';
import {inventory,purchaseDownload} from '../src/account-items.mjs';

export async function testRankedWallet({admin,worker,api,template}){
  const {rows:seats}=await admin.query('SELECT slot,user_id FROM entries WHERE match_id=$1 ORDER BY slot',[template]);
  assert.ok(seats.every(e=>e.user_id));
  const owner=seats[0].user_id;
  const balances=()=>Promise.all(seats.map(p=>inventory(api,p.user_id).then(r=>r.coins)));
  async function fixedResult(places,expected){
    const id=randomUUID(),lease=randomUUID();
    await admin.query(`INSERT INTO matches(id,kind,season,engine_version,rule_version,seed,ranking_mode,initiator_id,status,lease_token,lease_until)
      SELECT $2,kind,season,engine_version,rule_version,seed,ranking_mode,initiator_id,'running',$3,now()+interval '5 minutes'
      FROM matches WHERE id=$1`,[template,id,lease]);
    await admin.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
      SELECT $2,slot,user_id,tank_id,strategy_id,tank_name FROM entries WHERE match_id=$1`,[template,id]);
    const before=await balances(),summary=Array.from({length:3},()=>({places,scoringVersion:PODIUM}));
    const result={summary,winner:trioResult(summary).winner,replay:Buffer.from('test')},job={id,lease_token:lease,entries:seats};
    assert.equal(await settle(worker,job,result),true);
    assert.equal(await settle(worker,job,result),false);
    assert.deepEqual((await balances()).map((coins,i)=>coins-before[i]),[expected,10,10]);
    assert.deepEqual((await admin.query('SELECT ranked_coins FROM entries WHERE match_id=$1 ORDER BY slot',[id])).rows.map(r=>r.ranked_coins),[expected,10,10]);
  }
  for(const [places,amount] of [
    [[1,2,3],60],[[2,1,3],40],[[3,2,1],20],[[1,1,3],50],[[2,1,2],30],[[1,1,1],40]
  ])await fixedResult(places,amount);
  while((await inventory(api,owner)).coins<648)await fixedResult([1,2,3],60);
  assert.equal((await admin.query('SELECT FROM polar_pages WHERE user_id=$1',[owner])).rowCount,0);
  const balance=(await inventory(api,owner)).coins;
  const bought=await purchaseDownload(api,owner,randomUUID());
  assert.equal(bought.coins,balance-648);assert.equal(bought.downloadCredits,1);
}
