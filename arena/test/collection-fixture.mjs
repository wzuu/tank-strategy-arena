import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testCollection({postgres,origin,request}){
  const id=randomUUID(),secret=randomBytes(32).toString('base64url'),cookie='arena_session='+secret;
  await postgres.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[id,'验收玩家','collection:'+id]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),id]);
  const web=(url,method='GET',body)=>request(url,{method,body,cookie});
  const machine=(url,key,method='GET',body,headers={})=>fetch(origin+url,{method,headers:{...headers,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  async function ok(response,status=200){const r=await response;const data=await r.json();assert.equal(r.status,status,data.error);return data;}
  const basePath='/api/personal-keys';
  const credentials=[];
  for(const name of ['教练甲','教练乙']){
    const key=await ok(web(basePath,'POST',{name}),201);
    const {token}=await ok(web(basePath+'/'+key.id+'/copy','POST',{}));
    credentials.push({id:key.id,token});
    await ok(machine('/api/v1/account/collection/files',token));
    for(const path of ['/api/challenges','/api/queue'])await ok(machine(path,token,'POST',{}),403);
  }
  await ok(web(basePath+'/'+credentials[0].id,'DELETE'));
  await ok(machine('/api/v1/account/collection/files',credentials[0].token),401);
  await ok(machine('/api/v1/account/collection/files',credentials[1].token));
  const bad={modelVersion:'Test v1',versionName:'U2',source:JSON.stringify(EXAMPLE)};
  for(const endpoint of ['/api/v1/collection/files/validate','/api/v1/account/collection/files']){
    const rejected=await ok(machine(endpoint,endpoint.endsWith('validate')?'':credentials[1].token,'POST',bad),422);
    assert.equal(rejected.field,'versionName');assert.equal(rejected.code,'invalid_field');
  }
  const activeKey=credentials[1].token;
  const tankUrl='/api/v1/account/collection/tanks';
  await ok(machine(tankUrl,activeKey,'POST',{name:'GROK4.7'}),409);
  const tempTank=await ok(machine(tankUrl,activeKey,'POST',{name:'归还测试'}));
  await ok(web('/api/collection/tanks','POST',{name:'归还测试'}),409);
  await ok(machine(tankUrl+'/'+tempTank.id,activeKey,'DELETE'));
  const reused=await ok(web('/api/collection/tanks','POST',{name:'归还测试'}));
  assert.notEqual(reused.id,tempTank.id);
  await ok(web('/api/collection/tanks/'+reused.id,'DELETE'));
  const fieldUrl='/api/v1/account/collection/files';
  for(const endpoint of [fieldUrl,'/api/v1/collection/files/validate','/api/v1/strategy-drafts','/api/v1/strategies']){
    const rejected=await ok(machine(endpoint,activeKey,'POST',{source:JSON.stringify(EXAMPLE)}),422);
    assert.equal(rejected.field,'modelVersion');assert.match(rejected.error,/重新提交/);
  }
  const sourceFile=await ok(machine(fieldUrl,activeKey,'POST',{source:JSON.stringify(EXAMPLE),modelVersion:'Model v1'}));
  const fileUrl='/api/collection/files/'+sourceFile.id;
  const created=await ok(web(fileUrl));
  for(const modelVersion of [undefined,null,'   ',42,'x'.repeat(121),'a\nb']){
    const rejected=await ok(machine(fieldUrl+'/'+sourceFile.id,activeKey,'PATCH',{name:'错误写入',modelVersion}),422);
    assert.equal(rejected.field,'modelVersion');
  }
  assert.deepEqual(await ok(web(fileUrl)),created);
  assert.equal(created.modified_at,created.created_at);
  assert.equal(created.editor_kind,'ai');assert.equal(created.editor_model,'Model v1');
  await ok(web(fileUrl,'PATCH',{name:'手动修改',modelVersion:'忽略'}));
  const savedByPlayer=await ok(web(fileUrl));assert.equal(savedByPlayer.editor_kind,'player');assert.equal(savedByPlayer.editor_model,null);
  await ok(machine(fieldUrl+'/'+sourceFile.id,activeKey,'PATCH',{modelVersion:'Model v2',style:'防守型'}));
  const savedByAI=await ok(web(fileUrl));assert.equal(savedByAI.editor_model,'Model v2');
  await ok(machine(fieldUrl+'/'+sourceFile.id,activeKey,'PATCH',{modelVersion:'Model v3',style:'无效'}),422);
  assert.deepEqual(await ok(web(fileUrl)),savedByAI);
  await ok(web(fileUrl,'DELETE'));
  const a=credentials[1], key=await ok(web(basePath,'POST',{name:'复盘助手'}),201);
  const b=await ok(web(basePath+'/'+key.id+'/copy','POST',{}));
  const base='/api/v1/account/collection/';
  const source=JSON.stringify(EXAMPLE),f=await ok(machine(base+'files',a.token,'POST',{modelVersion:'Test v1',name:'C2',style:'防守型',source}));
  const makeTank=(name,skin)=>ok(machine(base+'tanks',a.token,'POST',{name,skin,fileId:f.id,ranked:true}));
  const left=await makeTank('甲','dawn'),right=await makeTank('乙','forge');
  assert.match((await ok(machine(base+'files/'+f.id,a.token,'DELETE'),409)).error,/甲|乙/);
  await ok(machine(base+'files/'+f.id,a.token,'PATCH',{modelVersion:'Test v2',name:'守点',style:'均衡型',source:JSON.stringify({...EXAMPLE,rules:[]})}));
  const versions=(await ok(machine(base+'files/'+f.id+'/versions',a.token))).versions;
  assert.equal(versions.length,2);assert.equal(versions[1].id,f.revision);
  const challenges='/api/v1/account/challenges',header={'Idempotency-Key':randomUUID()};
  await ok(machine(challenges,credentials[0].token,'POST',{}),401);
  const pair=await ok(web('/api/ai-connections/pair','POST',{task:'ranked'}),201);
  assert.deepEqual(pair.scopes,['ranked']);
  const claimSecret=randomBytes(32).toString('base64url');
  const connection=await ok(machine('/api/v1/ai-connections','','POST',{code:pair.code,claimSecret,name:'排位助手',scopes:['ranked']}),202);
  await ok(web('/api/ai-connections/'+connection.id,'POST',{}));
  const grant=await ok(machine('/api/v1/ai-connections/'+connection.id+'/claim','','POST',{claimSecret}));
  await ok(machine(base+'files',grant.token),403);
  const match=await ok(machine(challenges,grant.token,'POST',{},header),202);
  assert.equal((await postgres.query('SELECT initiator_id FROM matches WHERE id=$1',[match.match.id])).rows[0].initiator_id,id);
  const retry=await ok(machine(challenges,a.token,'POST',{},header),202);
  assert.equal(retry.match.id,match.match.id);
  assert.equal((await ok(machine(challenges+'/'+match.match.id,grant.token))).match.id,match.match.id);
  await ok(web('/api/challenges','POST',{}),409);
  await ok(web('/api/ai-connections/'+connection.id,'DELETE'));
  await ok(machine(challenges,grant.token,'POST',{}),401);
  const locked=(await postgres.query('SELECT file_revision,skin FROM entries WHERE match_id=$1 AND slot=0',[match.match.id])).rows[0];
  assert.deepEqual(locked,{file_revision:versions[0].id,skin:'forge'});
  const batch=await ok(machine('/api/v1/account/practice/batches',a.token,'POST',{requestId:randomUUID()}));
  for(const t of [left,right])await ok(machine(base+'tanks/'+t.id,a.token,'PATCH',{fileId:null,skin:'frost'}));
  await ok(machine(base+'files/'+f.id,a.token,'DELETE'));
  assert.equal((await postgres.query('SELECT skin FROM entries WHERE match_id=$1 AND slot=0',[match.match.id])).rows[0].skin,'forge');
  const training=await ok(machine('/api/v1/training/matches?type=all',b.token));
  const saved=training.matches.find(m=>m.id===batch.id);
  assert.equal(saved.strategyRef.fileId,f.id);assert.equal(saved.strategyRef.revisionId,versions[0].id);
  const downloaded=await ok(machine('/api/v1/training/matches/'+batch.id+'/replay',b.token));
  assert.deepEqual(downloaded.match.strategyRef,saved.strategyRef);
  assert.equal(downloaded.replay.rounds.length,10);
  const unnamed=await Promise.all([
    ok(machine(base+'files',a.token,'POST',{modelVersion:'Test v1',source})),
    ok(web('/api/collection/files','POST',{source}))
  ]);
  assert.deepEqual(unnamed.map(f=>f.name).sort(),['策略1','策略2']);
  const legacyId=randomUUID();
  await postgres.query("INSERT INTO legacy_strategy_imports(id,owner_id,name,digest,rule_version,strategy,created_at) VALUES($1,$2,'历史战术 18','old','old',$3,now())",[legacyId,id,EXAMPLE]);
  const imported=await ok(web('/api/collection/files','POST',{importId:legacyId}));
  assert.equal((await ok(web('/api/collection/files'))).files.find(f=>f.id===imported.id).name,'策略3');
  for(const file of [...unnamed,imported])await ok(web('/api/collection/files/'+file.id,'DELETE'));
  // Seed 9 files so the two real endpoint requests race for the final slot.
  await postgres.query("INSERT INTO strategy_files(owner_id,name,style) SELECT $1,'文件'||n,'均衡型' FROM generate_series(1,9) n",[id]);
  const finalFile={name:'最后一份',source};
  assert.deepEqual((await Promise.all([machine(base+'files',a.token,'POST',{...finalFile,modelVersion:'Test v1'}),web('/api/collection/files','POST',finalFile)])).map(r=>r.status).sort(),[200,409]);
  const extraArchive=randomUUID();
  await postgres.query("INSERT INTO legacy_strategy_imports(id,owner_id,name,digest,rule_version,strategy,created_at) VALUES($1,$2,'旧策略','old','old',$3,now())",[extraArchive,id,EXAMPLE]);
  await ok(web('/api/collection/files','POST',{importId:extraArchive}),409);
  for(const name of ['丙','丁'])await ok(web('/api/collection/tanks','POST',{name}));
  const finalTank={name:'最后一辆'};
  assert.deepEqual((await Promise.all([web('/api/collection/tanks','POST',finalTank),machine(base+'tanks',a.token,'POST',finalTank)])).map(r=>r.status).sort(),[200,409]);
  await ok(web('/api/account/redeem','POST',{code:'ARENA-DEV-COINS-2'}));
  await ok(web('/api/shop/rename-cards','POST',{requestId:randomUUID()}));
  await ok(web('/api/collection/tanks/'+left.id,'PATCH',{name:'满额仍可编辑'}));
  await ok(web('/api/collection/tanks/'+left.id,'DELETE'));
  await ok(machine(base+'tanks',a.token,'POST',{name:'替补'}));

  await ok(web(basePath+'/'+a.id,'DELETE'));
  await ok(machine(base+'tanks',a.token),401);
  await ok(machine('/api/v1/training/matches',b.token));
}
