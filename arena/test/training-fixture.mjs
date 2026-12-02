import {grantToken} from './tool-token-fixture.mjs';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';

const api='/api/v1/training/matches';
const keyPath='/api/ai-key';
const id=index=>'00000000-0000-4000-8001-'+String(index).padStart(12,'0');
const timestamp=fraction=>'2002-03-04T01:02:03.'+fraction+'Z';

async function archivedMatches(postgres,{at,bt,av,bv},sample) {
  const boundary=Array.from({length:51},(_,i)=>id(i+10));
  const records=[
    {id:id(2),time:timestamp('123455')},
    ...boundary.map(key=>({id:key,time:timestamp('123456')})),
    {id:id(1),time:timestamp('123457')},
    {id:id(3),time:timestamp('123458')},
    {id:id(4),time:timestamp('123456'),blob:'missing'},
    {id:id(5),time:timestamp('123456'),blob:'empty'},
    {id:id(6),time:timestamp('123456'),status:'running',blob:'missing'},
    {id:id(7),time:timestamp('123456'),status:'invalid'}
  ];
  const players=['归档进攻方','归档防守方'];
  const winners=[1,0,1];
  const replay={version:1,players,rounds:sample.rounds.map((round,i)=>({
    ...round,winner:winners[i],frames:round.frames.slice(0,1)
  }))};
  const summary=replay.rounds.map(({winner,durationTicks})=>({winner,durationTicks}));
  const source='FROM jsonb_to_recordset($1::jsonb) AS f(id uuid,time timestamptz,status text,blob text)';
  await postgres.query(`
    INSERT INTO matches(id,season,kind,engine_version,rule_version,seed,status,queued_at,completed_at,winner_slot,rounds,replay)
    SELECT id,'archived-training','legacy','archived-engine','archived-rules',1,COALESCE(status,'completed'),
      CASE WHEN blob IS NOT NULL OR status IS NOT NULL THEN now() ELSE time-interval '1 second' END,
      CASE WHEN status='running' THEN NULL ELSE time END,1,$2::jsonb,
      CASE blob WHEN 'missing' THEN NULL WHEN 'empty' THEN ''::bytea ELSE $3::bytea END ${source}`,
    [JSON.stringify(records),JSON.stringify(summary),gzipSync(JSON.stringify(replay))]);
  for(const [slot,tank,version] of [[0,bt,bv],[1,at,av]]) {
    await postgres.query(`
      INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
      SELECT f.id,$2,t.owner_id,t.id,$4,$5 ${source} CROSS JOIN tanks t WHERE t.id=$3`,
      [JSON.stringify(records),slot,tank,version,players[slot]]);
  }
  return {boundary,replay};
}

export async function testTraining({postgres,request,origin,a,b,c,at,bt,av,bv,placement,systemMatch,museMatch,challengeId}) {
  // This shared account already made real game and replay requests in the preceding scenarios.
  await postgres.query(`DELETE FROM limits USING tanks t WHERE t.id=$1
    AND limits.bucket IN ('write:' || t.owner_id::text,'replay:' || t.owner_id::text)`,[at]);
  const machine=(path,token,options={})=>fetch(origin+path,{...options,headers:{
    ...(token?{Authorization:'Bearer '+token}:{}),...options.headers
  }});
  const key=(cookie,method='GET')=>request(keyPath,{cookie,method});
  async function issue(cookie,action='prepare') {
    const response=await request(keyPath+'/'+action,{cookie,method:'POST',body:{}});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.ok(data.token && data.createdAt);
    assert.equal(data.expiresAt,null);
    return data;
  }
  const query=(token,params={})=>machine(api+'?'+new URLSearchParams(params),token);
  async function page(token,params={}) {
    const response=await query(token,params);
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.formatVersion,1);
    return data;
  }
  const download=(match,token)=>machine(api+'/'+match+'/replay',token);
  const replayFor=async(match,cookie)=>(await request('/api/matches/'+match+'/replay',{cookie})).json();
  const actual=await replayFor(challengeId,a);
  const archive=await archivedMatches(postgres,{at,bt,av,bv},actual);

  assert.equal((await key()).status,401);
  await key(a,'DELETE');
  assert.equal((await (await key(a)).json()).key,null);
  assert.equal((await machine(api)).status,401);
  assert.equal((await request(api,{cookie:a})).status,401);
  async function authorize(cookie,master){
    return {token:await grantToken(origin,master.token,['history'],path=>request(path,{cookie,method:'POST',body:{}}))};
  }
  const first=await issue(a);
  const status=await (await key(a)).json();
  assert.deepEqual(status.key,{createdAt:first.createdAt,expiresAt:null});
  assert.ok(!JSON.stringify(status).includes(first.token));
  assert.ok((await issue(a)).token===first.token);
  const reader=await authorize(a,await issue(a,'rotate'));
  assert.ok(first.token!==reader.token);
  assert.equal((await machine(api,first.token)).status,401);
  assert.equal((await download(challengeId,first.token)).status,401);
  assert.equal((await machine(keyPath,reader.token)).status,401);
  assert.equal((await machine('/api/history',reader.token)).status,401);
  assert.equal((await machine('/api/challenges',reader.token,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({tank:at,version:av})})).status,403);
  const opponent=await authorize(b,await issue(b));
  const outsider=await authorize(c,await issue(c));
  assert.deepEqual((await page(outsider.token)).matches,[]);
  assert.equal((await download(challengeId,outsider.token)).status,404);
  assert.equal((await download(placement,opponent.token)).status,404);
  assert.equal((await download(id(999),reader.token)).status,404);

  const from=timestamp('123456'),to=timestamp('123458');
  const range={from:'2002-03-04T10:02:03.123456+09:00',to};
  const batch=await page(reader.token,range);
  assert.deepEqual(batch.matches.map(row=>row.id),archive.boundary.slice(0,50));
  assert.ok(batch.matches.every(row=>row.completedAt===from));
  assert.ok(batch.nextCursor);
  const next=await page(reader.token,{cursor:batch.nextCursor});
  assert.deepEqual(next.matches.map(row=>row.id),[archive.boundary[50],id(1)]);
  assert.equal(next.nextCursor,null);
  assert.deepEqual(await page(reader.token,{cursor:batch.nextCursor,from,to,limit:'100'}),next);
  const last=batch.matches.at(-1);
  const oldCursor=Buffer.from(JSON.stringify([1,from,to,last.completedAt,last.id])).toString('base64url');
  assert.deepEqual(await page(reader.token,{cursor:oldCursor}),next);
  assert.equal((await query(reader.token,{cursor:oldCursor,type:'all'})).status,422);
  assert.deepEqual((await page(reader.token,{from:timestamp('123457'),to})).matches.map(row=>row.id),[id(1)]);
  for(const params of [{limit:'0'},{limit:'101'},{from:'2002-02-30T00:00:00Z'},
    {from:'2002-03-04T01:02:03'},{from:timestamp('1234567')},{from:to,to:from},{cursor:'invalid'},
    {cursor:batch.nextCursor,from:timestamp('123457')}]) {
    assert.equal((await query(reader.token,params)).status,422);
  }

  const list=await page(reader.token,{limit:'100'});
  for(const unavailable of [id(4),id(5),id(6),id(7)]) {
    assert.ok(!list.matches.some(row=>row.id===unavailable));
    assert.equal((await download(unavailable,reader.token)).status,404);
  }
  const shown=[];
  let after='';
  do {
    const {matches}=await (await request('/api/history'+after,{cookie:a})).json();
    shown.push(...matches);
    const last=matches.at(-1);
    if (matches.length<25) break;
    after='?'+new URLSearchParams({before:last.id,beforeTime:last.cursor_time});
  } while (shown.length<200);
  assert.equal(new Set(shown.map(row=>row.id)).size,shown.length);
  for (let i=1;i<shown.length;i++) assert.ok(Date.parse(shown[i-1].cursor_time)>=Date.parse(shown[i].cursor_time));
  for(const empty of [id(4),id(5),id(6)]) assert.equal(shown.find(row=>row.id===empty)?.has_replay,false);
  const placed=list.matches.find(row=>row.id===placement);
  assert.deepEqual([placed.kind,placed.systemOpponent,placed.viewerSlot,placed.players[1],placed.result],
    ['placement','builtin-example-v1',0,'系统示例','loss']);
  const system=list.matches.find(row=>row.id===systemMatch);
  assert.deepEqual([system.kind,system.systemOpponent,system.players[1],system.result],['system','doubao2.1-v1','doubao2.1','loss']);
  const muse=list.matches.find(row=>row.id===museMatch);
  assert.deepEqual([muse.kind,muse.systemOpponent,muse.players[1],muse.result],['system','muse1.3-v1','muse1.3','win']);
  const passive=list.matches.find(row=>row.id===challengeId);
  assert.deepEqual([passive.kind,passive.systemOpponent,passive.viewerSlot,passive.players],['challenge',null,1,actual.players]);
  assert.equal(passive.players[0],system.players[1]);
  const archived=batch.matches[0];
  assert.deepEqual(archived,{
    strategyRef:{fileId:null,revisionId:null,tankVersionId:av},id:archive.boundary[0],type:'ranked',season:'archived-training',kind:'legacy',systemOpponent:null,ruleVersion:'archived-rules',engineVersion:'archived-engine',
    queuedAt:'2002-03-04T01:02:02.123456Z',completedAt:from,players:archive.replay.players,viewerSlot:1,
    score:[1,2],winnerSlot:1,result:'win',rankBefore:null,rankAfter:null,ratingBefore:null,ratingAfter:null
  });
  const otherView=(await page(opponent.token,{from,to,limit:'1'})).matches[0];
  assert.deepEqual(otherView,{...archived,strategyRef:{...archived.strategyRef,tankVersionId:bv},viewerSlot:0,result:'loss'});
  for(const [match,expected] of [[archived,archive.replay],[passive,actual],[placed,await replayFor(placement,a)],
    [system,await replayFor(systemMatch,a)],[muse,await replayFor(museMatch,a)]]) {
    const result=await download(match.id,reader.token);
    assert.equal(result.status,200);
    assert.match(result.headers.get('content-disposition'),/^attachment;/i);
    assert.equal(result.headers.get('set-cookie'),null);
    const data=await result.json();
    assert.deepEqual(data,{formatVersion:1,match,replay:expected});
    const text=JSON.stringify(data);
    assert.doesNotMatch(text,/enemyDistancePx|incomingImpactMs|"(?:strategy|source|token)"/);
    assert.ok(!expected.rounds.some(round=>Object.hasOwn(round,'decisions')));
    if (expected.review) {
      assert.equal(expected.review.slot,match.viewerSlot);
      assert.equal(expected.review.rounds.length,expected.rounds.length);
      assert.ok(expected.review.rounds.every(round=>Array.isArray(round.events)));
    }
    for(const secret of [reader.token,first.token,opponent.token,outsider.token,a.split('=')[1],bv]) assert.ok(!text.includes(secret));
  }
  assert.equal((await request('/api/auth/logout',{cookie:b,method:'POST',body:{}})).status,200);
  assert.equal((await machine(api,opponent.token)).status,200);
  assert.equal((await key(a,'DELETE')).status,200);
  assert.equal((await (await key(a)).json()).key,null);
  assert.equal((await machine(api,reader.token)).status,401);
  assert.equal((await download(challengeId,reader.token)).status,401);
}
