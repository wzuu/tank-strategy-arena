import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {digest} from '../src/validation.mjs';

export async function testAccountItems(db,request){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url'),cookie='arena_session='+secret;
  await db.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[user,'兑'+user.slice(0,5),'items:'+user]);
  await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  async function call(path,method='GET',body,status=200){
    const res=await request(path,{cookie,method,body}),data=await res.json();
    assert.equal(res.status,status,data.error);return data;
  }
  const redeem=(code,status)=>call('/api/account/redeem','POST',{code},status);
  await redeem('unconfigured',422);
  const attempts=await Promise.all([1,2].map(()=>request('/api/account/redeem',{method:'POST',cookie,body:{code:'ARENA-DEV-COINS'}})));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const purchase=randomUUID(),buy=()=>call('/api/shop/rename-cards','POST',{requestId:purchase});
  assert.ok((await Promise.all([buy(),buy()])).every(r=>r.coins===0 && r.renameCards===1));
  const rename=(name,id,status)=>call('/api/account/nickname','PATCH',{nickname:name,renameRequestId:id},status);
  const tag=user.slice(0,4);
  assert.equal((await rename('初'+tag,randomUUID())).renameCards,1);
  const change=randomUUID();
  assert.equal((await rename('新'+tag,change)).renameCards,0);
  assert.equal((await rename('新'+tag,change)).renameCards,0);
  const tank=await call('/api/collection/tanks','POST',{name:'领'+tag});
  const edit=(name,id,status)=>call('/api/collection/tanks/'+tank.id,'PATCH',{name,renameRequestId:id},status);
  await edit('领'+tag,randomUUID());await edit('改'+tag,randomUUID(),409);
  await redeem('ARENA-DEV-COINS-2');
  assert.equal((await call('/api/shop/rename-cards','POST',{requestId:randomUUID()})).renameCards,1);
  await call('/api/collection/tanks','POST',{name:'占'+tag});
  await edit('占'+tag,randomUUID(),409);
  assert.equal((await call('/api/account/inventory')).renameCards,1);
  const card=randomUUID();await edit('改'+tag,card);await edit('改'+tag,card);
  assert.equal((await call('/api/account/inventory')).renameCards,0);
  await call('/api/polar/state');
  const title='𠮷'.repeat(15);
  await call('/api/polar/pages/1','PATCH',{version:1,name:title});
  await call('/api/polar/pages/1','PATCH',{version:2,name:title+'长'},422);
  assert.equal((await call('/api/polar/state')).pages[0].name,title);
}
