import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {digest} from '../src/validation.mjs';

export async function testPolarHttp({postgres,request}){
  const id=randomUUID(),secret=randomBytes(32).toString('base64url'),cookie='arena_session='+secret;
  await postgres.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[id,'冰原验收','polar:'+id]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),id]);
  const web=(path,method='GET',body,headers)=>request(path,{cookie,method,body,headers});
  async function expect(response,status=200){
    const r=await response,data=await r.json();
    assert.equal(r.status,status,data.error);
    return data;
  }
  const rules=await expect(web('/api/polar/rules'));
  assert.equal(rules.talents.length,39);
  assert.equal(rules.base.slots,6);
  const source=JSON.stringify(rules.example);
  const file=await expect(web('/api/collection/files','POST',{name:'冰原先遣',source}));
  const tank=await expect(web('/api/collection/tanks','POST',{name:'冰原座驾'}));
  const state=await expect(web('/api/polar/state'));
  assert.deepEqual([state.level,state.xp,state.coins,state.pages.length],[1,0,0,3]);
  await expect(web('/api/polar/config','POST',{desktopWidth:1440,tankId:tank.id,fileId:file.id,pageId:1,passive:true}));
  const key=await expect(web('/api/personal-keys','POST',{name:'冰原教练'}),201);
  const {token}=await expect(web('/api/personal-keys/'+key.id+'/copy','POST',{}));
  const headers={authorization:'Bearer '+token};
  const ai=(path,method='GET',body)=>request('/api/v1/account/polar/'+path,{method,body,headers});
  const formal='/api/polar/matches';
  const start={desktopWidth:1440,requestId:randomUUID()};
  await expect(ai('matches','POST',start),403);
  await expect(web(formal,'POST',start,headers),403);
  await expect(web(formal,'POST',start,{'sec-ch-ua-mobile':'?1'}),403);
  await expect(web(formal,'POST',{...start,desktopWidth:390}),403);
  assert.equal((await postgres.query('SELECT FROM polar_matches WHERE owner_id=$1',[id])).rowCount,0);
  await expect(ai('pages/2','PATCH',{version:1,name:'抢点生存',nodes:{body1:1}}));
  await expect(ai('pages/2','PATCH',{version:1,nodes:{}}),409);
  const snapshot=async()=>(await postgres.query('SELECT coin_units,xp_units,elo FROM polar_accounts WHERE user_id=$1',[id])).rows[0];
  const before=await snapshot();
  async function completed(read){
    for(let i=0;i<180;i++){
      const record=await expect(read());
      if(record.status==='completed')return record;
      assert.notEqual(record.status,'invalid');
      await delay(500);
    }
    assert.fail('大乱斗未在预期时间内结算');
  }
  const trial=await expect(ai('training','POST',{requestId:randomUUID(),seed:42}),202);
  const tested=await completed(()=>ai('training/'+trial.id));
  assert.equal(tested.participants.length,6);
  assert.equal(tested.standings.length,6);
  assert.ok(tested.decisions.length>0);
  assert.doesNotMatch(JSON.stringify(tested.participants),/strategy|talents|elo/);
  assert.deepEqual(await snapshot(),before);
  assert.equal((await expect(ai('history'))).stats.polar.games,0);
  const match=await expect(web(formal,'POST',start),202);
  // Only the worker runs from this point until the result exists.
  for(let attempt=0;attempt<180;attempt++){
    const {rows:[job]}=await postgres.query('SELECT status FROM polar_matches WHERE id=$1',[match.id]);
    if(job.status==='completed')break;
    assert.notEqual(job.status,'invalid');
    await delay(500);
  }
  const result=await expect(ai('matches/'+match.id));
  assert.equal(result.status,'completed');
  assert.ok(result.coins>0 && result.xp>0);
  assert.deepEqual((await expect(web(formal,'POST',start),202)).id,match.id);
  const after=await snapshot();
  assert.equal(Number(after.coin_units),result.coins*120);
  assert.equal(Number(after.xp_units),result.xp*120);
  await expect(ai('training/'+match.id),404);
  await expect(ai('matches/'+trial.id),404);
  assert.equal((await expect(ai('history?sameLoadout=true&limit=30'))).matches.length,1);
  assert.deepEqual(await snapshot(),after);
}
