import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testPersonalization({postgres,request,origin}) {
  const user=randomUUID(),token=randomBytes(32).toString('base64url'),cookie='arena_session='+token;
  await postgres.query("INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,'配色验收')",[user,'colors:'+user]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(token),user]);
  async function web(path,body,expected=200) {
    const response=await request(path,{cookie,method:body===undefined?'GET':'POST',body});
    assert.equal(response.status,expected,path+': '+(response.ok?'':await response.clone().text()));
    return response.json();
  }
  const first={tank:'#0ba987',bullet:'#c31ad5'},next={tank:'#223344',bullet:'#aa8811'};
  assert.equal((await request('/api/history/stats')).status,401);
  assert.equal((await request('/api/colors',{method:'POST',body:first})).status,401);
  await web('/api/colors',{...first,bullet:'red'},422);
  assert.equal((await web('/api/me')).user.colors,null);
  assert.deepEqual((await web('/api/colors',{...first,tank:first.tank.toUpperCase()})).colors,first);
  assert.deepEqual((await web('/api/me')).user.colors,first);
  const empty={games:0,wins:0,draws:0,losses:0};
  assert.deepEqual(await web('/api/history/stats'),{totals:empty,months:[]});
  for(const endpoint of ['/api/history','/api/history/stats']){
    await web(endpoint+'?type=all&polar=true&frontline=true',undefined,422);
    await web(endpoint+'?type=ranked&type=practice',undefined,422);
  }
  await web('/api/history/stats?type=wrong',undefined,422);
  const one=await web('/api/practice',{source:JSON.stringify(EXAMPLE)});
  assert.deepEqual(one.replay.colors[0],first);
  const source=i=>JSON.stringify({...EXAMPLE,fallback:{...EXAMPLE.fallback,minDurationMs:100+i*20}});
  const keys=Array.from({length:9},()=>randomUUID());
  const publish=(i,key=randomUUID())=>web('/api/strategies',{source:source(i),requestId:key},201);
  const original=await publish(0),tank=original.tank.id;
  const {match}=await web('/api/challenges',{},202);
  const requestId=randomUUID(),batch=await web('/api/practice/batches',{requestId});
  assert.deepEqual(batch.replay.colors[0],first);
  await web('/api/colors',next);
  assert.deepEqual((await web('/api/practice/batches',{requestId})).replay.colors,batch.replay.colors);
  const versionIds=[original.version.id];
  for (let i=1;i<=8;i++) versionIds.push((await publish(i,keys[i])).version.id);
  const loadout=await web('/api/loadout');
  assert.equal(loadout.version.id,versionIds[8]);
  assert.deepEqual(loadout.versions.map(v=>v.id),versionIds.slice(3).reverse());
  assert.deepEqual((await web('/api/tanks/'+tank+'/strategies')).versions.map(v=>v.id),loadout.versions.map(v=>v.id));
  const archived=await postgres.query('SELECT id FROM strategies WHERE id=ANY($1)',[versionIds.slice(0,3)]);
  assert.deepEqual(archived.rows.map(row=>row.id),[original.version.id]);
  const retried=await publish(1,keys[1]);
  assert.equal(retried.version.id,versionIds[1]);
  assert.equal((await web('/api/loadout?summary=1')).version.id,versionIds[8]);
  assert.equal((await postgres.query('SELECT id FROM strategies WHERE id=$1',[retried.version.id])).rowCount,0);
  await web('/api/strategies',{source:source(2),requestId:keys[1]},409);
  assert.equal((await publish(0)).version.id,original.version.id);
  assert.deepEqual((await web('/api/loadout')).versions.map(v=>v.id),
    [original.version.id,...versionIds.slice(-5).reverse()]);
  assert.deepEqual((await web('/api/matches/'+batch.id+'/replay')).colors,batch.replay.colors);
  let settled;
  for (let i=0;i<120;i++) {
    ({match:settled}=await web('/api/challenges/'+match.id));
    if (settled.status==='completed' || settled.status==='invalid') break;
    await delay(250);
  }
  assert.equal(settled.status,'completed');
  const replay=await web('/api/matches/'+match.id+'/replay');
  assert.equal(replay.players.length,3);
  assert.equal(replay.colors.length,3);
  assert.deepEqual(replay.colors[settled.slot],first);
  const before=(await web('/api/history/stats?type=ranked')).totals;
  assert.equal(before.games,1);
  const practice=(await web('/api/history/stats?type=practice')).totals;
  assert.equal(practice.games,1);
  const snapshots=Array.from({length:30},(_,i)=>({id:randomUUID(),own:i%3,
    place:i%3===0?1:i%3===1?1:2,winner:i%3===0?0:null}));
  // Mix attackers, tied first defenders, and tied second defenders. All thirty
  // settle in October (Shanghai), including the UTC month boundary.
  await postgres.query(`INSERT INTO matches(id,kind,season,engine_version,rule_version,seed,status,completed_at,ranking_mode,winner_slot)
    SELECT id,'challenge','statistics','archived','archived',1,'completed','2020-09-30 16:01Z','trio',winner
    FROM jsonb_to_recordset($1) AS r(id uuid,winner int)`,[JSON.stringify(snapshots)]);
  await postgres.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name,match_place)
    SELECT id,own,$2,$3,$4,'配色验收',place FROM jsonb_to_recordset($1) AS r(id uuid,own int,place int)`,
    [JSON.stringify(snapshots),user,tank,original.version.id]);
  const ranked=await web('/api/history/stats?type=ranked');
  assert.deepEqual(await web('/api/history/stats'),ranked);
  assert.deepEqual(ranked.months[0],{month:'2020-10',games:30,wins:10,draws:10,losses:10});
  for (const key of Object.keys(empty)) {
    assert.equal(ranked.totals[key],before[key]+(key==='games'?30:10));
  }
  assert.equal((await web('/api/history')).matches.length,25);
  const ids=[];
  let cursor;
  do{
    const query=new URLSearchParams({limit:'10'});
    if(cursor){query.set('before',cursor.id);query.set('beforeTime',cursor.cursor_time);}
    const {matches,hasMore}=await web('/api/history?'+query);
    assert.ok(matches.every(m=>m.type==='ranked'));
    assert.equal(matches.length,hasMore?10:ranked.totals.games-ids.length);
    ids.push(...matches.map(match=>match.id));cursor=hasMore?matches.at(-1):null;
  }while(cursor);
  assert.equal(new Set(ids).size,ranked.totals.games);
  assert.deepEqual(ids.filter(id=>snapshots.some(s=>s.id===id)),snapshots.map(s=>s.id).sort().reverse());
  if (process.env.ARENA_BROWSER_TEST==='1') {
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    try {
      const {testPersonalizationBrowser}=await import('./personalization-browser.mjs');
      await testPersonalizationBrowser(browser,origin,{token,ranked,practice});
      const {testHistoryModes}=await import('./history-modes-browser.mjs');
      await testHistoryModes(browser,origin);
    } finally {await browser.close();}
  }
}
