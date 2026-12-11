import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {digest} from '../src/validation.mjs';

export async function testChallengeRequests({postgres,origin,createTank,addVersion,completed,request}) {
  async function player(name) {
    const id=randomUUID(),token=randomBytes(32).toString('base64url');
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'rank-request:'+id,name]);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(token),id]);
    const cookie='arena_session='+token;
    const tank=await createTank(cookie,name),version=await addVersion(tank,cookie);
    return {id,cookie,name,tank,version};
  }
  function submit(p,key,selection={tank:p.tank,version:p.version}) {
    return fetch(origin+'/api/challenges',{method:'POST',headers:{
      Origin:origin,Cookie:p.cookie,'Content-Type':'application/json','Idempotency-Key':key
    },body:JSON.stringify(selection)});
  }
  async function accepted(p,key) {
    const response=await submit(p,key),data=await response.json();
    assert.equal(response.status,202,JSON.stringify(data));
    assert.equal(data.match.tank_name,p.name);
    return data.match;
  }
  const [a,b,observer]=await Promise.all(['并发甲','并发乙','旁观丙'].map(player));
  const key=randomUUID();
  // Independent HTTP connections compete for the first insert using one player-generated key.
  const [a1,a2,b1,a3,b2]=await Promise.all([a,a,b,a,b].map(p=>accepted(p,key)));
  assert.deepEqual([a2.id,a3.id],[a1.id,a1.id]);
  assert.equal(b2.id,b1.id);
  assert.notEqual(b1.id,a1.id);
  const {rows}=await postgres.query('SELECT user_id,match_id FROM entries WHERE slot=0 AND user_id=ANY($1)',[[a.id,b.id]]);
  assert.deepEqual(new Map(rows.map(row=>[row.user_id,row.match_id])),new Map([[a.id,a1.id],[b.id,b1.id]]));
  assert.equal(rows.length,2);
  const forbidden=await request('/api/challenges/'+a1.id,{cookie:observer.cookie});
  assert.equal(forbidden.status,404);
  const payload=await forbidden.text();
  assert.ok(!payload.includes(a1.id) && !payload.includes(a.name));

  const [result]=await Promise.all([completed(a1.id,a.cookie),completed(b1.id,b.cookie)]);
  assert.equal((await (await request('/api/challenges',{cookie:a.cookie})).json()).match,null);
  assert.equal(result.ranked_role,'active');assert.ok(result.ranked_coins>=20 && result.ranked_coins<=60);
  const history=(await (await request('/api/history?type=ranked',{cookie:a.cookie})).json()).matches.find(r=>r.id===a1.id);
  assert.ok(result.xp>=42 && result.xp<=50);assert.equal(history.xp,result.xp);
  assert.equal(history.ranked_coins,result.ranked_coins);assert.equal(history.ranked_role,'active');
  const receipts=await Promise.all([accepted(a,key),accepted(a,key.toUpperCase())]);
  for(const match of receipts) assert.deepEqual(match,result);
  assert.equal((await submit(a,key,{tank:b.tank,version:b.version})).status,409);
  assert.equal((await submit(a,'invalid')).status,422);

  // A rejected selection has no receipt. The corrected request can still use its key.
  const correction=randomUUID();
  assert.equal((await submit(observer,correction,{tank:a.tank,version:a.version})).status,404);
  const corrected=await accepted(observer,correction);
  assert.notEqual(corrected.id,a1.id);
  await completed(corrected.id,observer.cookie);
}
