import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {digest} from '../src/validation.mjs';

export async function testAiMatches({postgres,request,call}){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url'),cookie='arena_session='+secret;
  await postgres.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[user,'委托验收','matches:'+user]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  const web=(path,body,status)=>call(path,{body,cookie,status});
  const route='/api/operator/intake/ai-matches',flags=()=>web('/api/v1/ai-matches');
  const set=(mode,enabled,status)=>call(route,{body:{mode,enabled},status});
  const key=await web('/api/personal-keys',{name:'正式参赛'},201);
  const personal=(await web('/api/personal-keys/'+key.id+'/copy',{})).token;
  async function tool(token,path,body,status=200){
    const response=await request('/api/v1/account/'+path,{headers:{authorization:'Bearer '+token},body,method:body?'POST':'GET'});
    const data=await response.json();
    assert.equal(response.status,status,path+' '+data.error);
    return data;
  }
  assert.deepEqual(await flags(),{polar:false,frontline:false});
  await web(route,{mode:'polar',enabled:true},401);
  await set('ranked',true,422);await set('polar','false',422);
  const legacyPair=await web('/api/ai-connections/pair',{task:'optimize'},201);
  const legacySecret=randomBytes(32).toString('base64url');
  const legacy=await web('/api/v1/ai-connections',{code:legacyPair.code,name:'试跑助手',scopes:['simulate','history'],claimSecret:legacySecret},202);
  await web('/api/ai-connections/'+legacy.id,{});
  const limited=await web('/api/v1/ai-connections/'+legacy.id+'/claim',{claimSecret:legacySecret});
  const files={};
  for(const mode of ['polar','frontline']){
    const rules=await web('/api/'+mode+'/rules');
    assert.equal(rules.aiMatchesEnabled,false);
    files[mode]=await web('/api/'+mode+'/collection/files',{name:'委托策略',source:JSON.stringify(rules.example)});
  }
  const tank=await web('/api/polar/collection/tanks',{name:'委托战车',fileId:files.polar.id});
  await web('/api/polar/config',{desktopWidth:1440,tankId:tank.id,pageId:1,passive:false});
  const tanks=Array.from({length:5},(_,i)=>({slot:i+1,weapon:'laser',name:'委托战车'+i,fileId:files.frontline.id,pageId:1}));
  const {team}=await web('/api/frontline/team',{name:'委托战队',desktopWidth:1440,tanks,passive:false});
  const wallet=async()=> (await postgres.query('SELECT coin_units::int AS coins,xp_units::int AS xp FROM polar_accounts WHERE user_id=$1',[user])).rows[0];
  try{
    for(const mode of ['polar','frontline']){
      const other=mode==='polar'?'frontline':'polar',task=mode+'_match',path=mode+'/matches',body={requestId:randomUUID()};
      const pair=await web('/api/ai-connections/pair',{task},201);
      assert.deepEqual(pair.scopes,[task]);
      const claimSecret=randomBytes(32).toString('base64url');
      const apply=scopes=>({code:pair.code,name:'委托助手',scopes,claimSecret});
      await web('/api/v1/ai-connections',apply([other+'_match']),403);
      const grant=await web('/api/v1/ai-connections',apply([task]),202);
      await web('/api/ai-connections/'+grant.id,{});
      const {token}=await web('/api/v1/ai-connections/'+grant.id+'/claim',{claimSecret});
      assert.equal((await tool(token,path,body,403)).code,'ai_matches_disabled');
      const enabled=await set(mode,true);
      assert.deepEqual(enabled.aiMatches,{[mode]:true,[other]:false});
      assert.deepEqual(await flags(),enabled.aiMatches);
      assert.equal((await web('/api/'+mode+'/rules')).aiMatchesEnabled,true);
      await web('/api/v1/account/'+path,body,401);
      await tool(limited.token,path,body,403);
      await tool(token,other+'/matches',body,403);
      await tool(personal,other+'/matches',body,403);
      await tool(token,path,{...body,seed:1},422);
      await tool(token,path,{...body,mapId:'fixed'},422);
      await tool(token,path,{},422);
      await call('/api/operator/intake',{body:{open:false,announcement:'维护'}});
      await tool(token,path,body,503);
      await call('/api/operator/intake',{body:{open:true,announcement:''}});
      await postgres.query("UPDATE profiles SET restricted_until=now()+interval '1 hour' WHERE id=$1",[user]);
      await tool(token,path,body,401);
      await tool(personal,path,body,401);
      await postgres.query("UPDATE profiles SET restricted_until='-infinity' WHERE id=$1",[user]);
      const before=await wallet();
      const [job,same]=await Promise.all([tool(token,path,body,202),tool(personal,path,body,202)]);
      assert.equal(same.id,job.id);
      await set(mode,false);
      assert.equal((await tool(token,path,body,202)).id,job.id);
      assert.equal((await tool(token,path,{requestId:randomUUID()},403)).code,'ai_matches_disabled');
      const summary=path+'/'+job.id+'/summary';
      await tool(token,path+'/'+job.id,undefined,403);
      await tool(token,path+'/'+randomUUID()+'/summary',undefined,404);
      let result;
      for(let i=0;i<180;i++){
        result=await tool(token,summary);
        if(result.status==='completed')break;
        assert.ok(['queued','running'].includes(result.status));await delay(500);
      }
      assert.equal(result.status,'completed');assert.equal(result.mode,mode);assert.equal(result.role,'active');
      assert.doesNotMatch(JSON.stringify(result),/decisions|frames|checkpoint|strategy|review|commandFile/i);
      assert.ok(result.coins>0&&result.xp>0);
      const after=await wallet();
      assert.equal(after.coins-before.coins,Math.round(result.coins*120));
      assert.equal(after.xp-before.xp,Math.round(result.xp*120));
      if(mode==='polar'){
        assert.equal(result.standings.length,6);
        assert.equal(result.place,result.standings.find(row=>row.slot===result.slot).place);
      }else{
        assert.equal(result.userTeamId,team.id);
        assert.ok(result.result.winnerTeamId && result.result.rounds.length>=2);
      }
      assert.equal((await tool(personal,mode+'/history')).matches[0].id,job.id);
      assert.equal((await tool(personal,path,body,202)).id,job.id);
      assert.deepEqual(await wallet(),after);
      assert.equal((await request('/api/ai-connections/'+grant.id,{cookie,method:'DELETE'})).status,200);
      await tool(token,summary,undefined,401);
    }
  }finally{
    await set('polar',false);await set('frontline',false);
    await call('/api/operator/intake',{body:{open:true,announcement:''}});
  }
}
