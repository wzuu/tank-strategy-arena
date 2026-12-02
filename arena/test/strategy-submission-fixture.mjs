import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';
import {digest} from '../src/validation.mjs';

export async function testSubmission({postgres,request,origin}) {
  const user=randomUUID(),session=randomBytes(32).toString('base64url');
  await postgres.query('INSERT INTO profiles(id,subject,nickname,tool_mode) VALUES($1,$2,$3,false)',[user,'publish:'+user,'首发玩家']);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(session),user]);
  const cookie='arena_session='+session;
  const web=(path,body)=>request(path,{cookie,method:body===undefined?'GET':'POST',body});
  const ai=(path,token,body)=>fetch(origin+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body)});
  async function read(call,status=200) {
    const res=await call;
    assert.equal(res.status,status,await res.clone().text());
    return res.json();
  }
  const current=()=>read(web('/api/loadout'));
  const source=JSON.stringify(LEGACY_EXAMPLE),nextSource=JSON.stringify(EXAMPLE);
  const {token}=await read(web('/api/ai-key/prepare',{}));
  await postgres.query('UPDATE ai_api_keys SET legacy_business=true WHERE user_id=$1',[user]);
  const official='/api/v1/strategies';
  await read(ai(official,token,{source}),403);
  const {draft}=await read(ai('/api/v1/strategy-drafts',token,{source}),201);
  assert.deepEqual(await current(),{tank:null,version:null,versions:[]});
  await read(web('/api/ai-key'));
  await read(web('/api/ai-key/prepare',{}));
  await read(ai(official,token,{source}),403);
  const uploadOnly='tsa_upload_'+randomBytes(32).toString('base64url');
  await postgres.query('INSERT INTO strategy_upload_keys(user_id,digest) VALUES($1,$2)',[user,digest(uploadOnly)]);
  await read(ai(official,uploadOnly,{source}),401);
  await read(ai('/api/v1/strategy-drafts',uploadOnly,{source}),201);
  assert.equal((await read(web('/api/ai-key/prepare',{enableSubmission:true}))).token,token);
  await read(ai(official,token,{source}),403);
  // Simulate a credential which had already received submission consent before the migration.
  await postgres.query('UPDATE ai_api_keys SET can_submit=true WHERE user_id=$1',[user]);
  await read(ai(official,token,{source:'{}'}),422);
  const requestId=randomUUID();
  const [first,clone]=await Promise.all([read(ai(official,token,{source,requestId}),201),read(ai(official,token,{source,requestId}),201)]);
  assert.deepEqual(clone,first);
  assert.equal(first.tank.name,'首发玩家');
  assert.equal((await current()).versions.length,1);
  assert.equal((await read(web('/api/challenges'))).match,null);
  const {match}=await read(web('/api/challenges',{}),202);
  assert.equal(match.strategy_id,first.version.id);
  const second=await read(web('/api/strategies',{source:nextSource,requestId:randomUUID()}),201);
  assert.deepEqual(second.tank,first.tank);
  assert.notEqual(second.version.id,first.version.id);
  assert.equal((await read(web('/api/challenges/'+match.id))).match.strategy_id,first.version.id);
  await read(ai(official,token,{source:nextSource,requestId}),409);
  assert.deepEqual(await read(ai(official,token,{source,requestId}),201),first);
  const after=await current();
  assert.equal(after.version.id,second.version.id);
  assert.equal(after.versions.length,2);
  assert.deepEqual(after.version.strategy,EXAMPLE);
  const versionList='/api/tanks/'+first.tank.id+'/strategies';
  const {versions}=await read(web(versionList));
  assert.deepEqual(versions.find(v=>v.id===first.version.id).strategy,LEGACY_EXAMPLE);
  assert.deepEqual(versions.find(v=>v.id===second.version.id).strategy,EXAMPLE);
  assert.equal((await request(versionList)).status,401);
  assert.equal((await request('/api/loadout')).status,401);
  const restored=await read(web('/api/strategy-drafts/'+draft.id+'/submit',{requestId:randomUUID()}),201);
  assert.deepEqual(restored,first);
  assert.equal((await current()).version.id,first.version.id);
  assert.equal((await read(web('/api/tanks'))).tanks.length,1);
  assert.equal((await read(web('/api/leaderboard?by=wins'))).standing.rank,null);
  const choice=await read(web('/api/loadout?summary=1'));
  assert.equal(choice.version.id,first.version.id);
  assert.ok(!Object.hasOwn(choice.version,'strategy'));
  assert.equal((await postgres.query('SELECT count(*)::int AS n FROM entries WHERE user_id=$1 AND slot=0',[user])).rows[0].n,1);
  for (const count of [4,5,7]) {
    const id=randomUUID(),token=randomBytes(32).toString('base64url');
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'garage:'+id,'玩家昵称']);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(token),id]);
    const otherCookie='arena_session='+token;
    assert.deepEqual(await read(request('/api/loadout',{cookie:otherCookie})),{tank:null,version:null,versions:[]});
    const denied=await read(request(versionList,{cookie:otherCookie}),404);
    assert.deepEqual(Object.keys(denied),['error']);
    const {rows:tanks}=await postgres.query(`INSERT INTO tanks(id,owner_id,name)
      SELECT gen_random_uuid(),$1,'旧车 '||n FROM generate_series(1,$2) n RETURNING id,name`,[id,count]);
    const original=tanks.sort((a,b)=>a.id.localeCompare(b.id))[0];
    const legacyVersion=randomUUID();
    await postgres.query("INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,'archived','old','{}')",[legacyVersion,original.id]);
    const body={source,requestId:randomUUID()};
    const send=()=>read(request('/api/strategies',{cookie:'arena_session='+token,method:'POST',body}),201);
    const result=await send();
    assert.deepEqual(await send(),result);
    if (count>=5) assert.deepEqual(result.tank,original);
    else assert.equal(result.tank.name,'玩家昵称');
    assert.equal((await postgres.query('SELECT 1 FROM tanks WHERE owner_id=$1',[id])).rowCount,Math.max(5,count));
    assert.equal((await postgres.query('SELECT 1 FROM strategies WHERE id=$1 AND tank_id=$2',[legacyVersion,original.id])).rowCount,1);
  }
}
