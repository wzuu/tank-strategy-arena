import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

const bearer=prefix=>prefix+randomBytes(32).toString('base64url');

export async function testAiKeyUpgrade({postgres,request,origin}) {
  const user=randomUUID();
  await postgres.query("INSERT INTO profiles(id,subject,nickname,tool_mode) VALUES($1,$2,'密钥迁移',false)",[user,'key-upgrade-'+user]);
  async function session() {
    const cookie=bearer('');
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(cookie),user]);
    return 'arena_session='+cookie;
  }
  const cookie=await session();
  const oldReader=bearer('tsa_hist_'),oldWriter=bearer('tsa_upload_');
  await postgres.query('INSERT INTO history_api_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldReader)]);
  await postgres.query('INSERT INTO strategy_upload_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldWriter)]);
  const master=bearer('tsa_ai_'),tool=bearer('tsa_tool_');
  await postgres.query('INSERT INTO ai_api_keys(user_id,nonce,digest,can_submit,legacy_business) VALUES($1,$2,$3,true,true)',[user,randomBytes(32),digest(master)]);
  const {rows:[grant]}=await postgres.query("INSERT INTO tool_grants(user_id,name,digest,scopes,status) VALUES($1,'旧工具',$2,ARRAY['history','strategies'],'active') RETURNING id",[user,digest(tool)]);
  for(const mode of [false,true]){
    await postgres.query('UPDATE profiles SET tool_mode=$2 WHERE id=$1',[user,mode]);
    for(const token of [oldReader,oldWriter,master,tool]){
      const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
      assert.equal((await fetch(origin+'/api/v1/training/matches',{headers})).status,401);
      assert.equal((await fetch(origin+'/api/v1/strategy-drafts',{method:'POST',headers,body:JSON.stringify({source:JSON.stringify(EXAMPLE)})})).status,401);
    }
  }
  for(const path of ['/api/ai-key/prepare','/api/ai-key/rotate','/api/v1/access','/api/v1/access/'+grant.id+'/claim','/api/tools/'+grant.id,'/api/history-key','/api/upload-key']){
    assert.equal((await request(path,{cookie,method:'POST',body:{}})).status,404);
  }
  const status=await (await request('/api/personal-keys',{cookie})).json();
  assert.deepEqual(status,{keys:[],canIssue:true,expiresAt:null});
}
