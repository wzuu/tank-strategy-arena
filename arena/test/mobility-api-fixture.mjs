import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import {digest} from '../src/validation.mjs';

export async function verifyMobilityApi({origin,account,authorize,admin,work}) {
  const {id,token}=await account();
  const publicRules=await (await fetch(origin+'/api/rules')).json();
  const guide=await (await fetch(origin+'/training-api')).text();
  for (const field of ['mobility','enemyWeapon','powerupExpiresMs']) {
    for (const value of [publicRules.text,publicRules.prompt,guide]) assert.ok(value.includes(field),field);
  }
  const validate=new Ajv2020().compile(publicRules.schema);
  const candidate={version:publicRules.version,mobility:{forward:115,reverse:90,turn:95},rules:[
    {when:[{field:'enemyWeapon',op:'eq',value:'normal'}],do:{move:'cover',shoot:'safe'}},
    {when:[{field:'powerupExpiresMs',powerup:'laser',op:'gte',value:1500}],do:{move:'collect',powerup:'laser',shoot:'safe'}}
  ],fallback:{move:'pursue',shoot:'safe'}};
  function request(path,key,body) {
    const headers={};
    if (key) headers.Authorization='Bearer '+key;
    if (body) headers['Content-Type']='application/json';
    return fetch(origin+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined});
  }
  async function expect(call,status) {
    const response=await call;
    assert.equal(response.status,status);
    return response.json();
  }
  const publish='/api/v1/strategies',trial='/api/v1/simulations',check=publish+'/validate';
  const source={source:JSON.stringify(candidate)};
  assert.equal(validate(publicRules.example),true);
  assert.equal(validate(candidate),true);
  const accepted=await expect(request(check,null,source),200);
  assert.equal(accepted.ruleVersion,candidate.version);
  const alternate={...candidate,mobility:{turn:115,reverse:95,forward:90}};
  assert.equal(validate(alternate),true);
  await expect(request(check,null,{source:JSON.stringify(alternate)}),200);
  const badBudget={...candidate,mobility:{forward:100,reverse:100,turn:101}};
  const invalid={source:JSON.stringify(badBudget)};
  for (const rejected of [badBudget,{...candidate,mobility:{forward:116,reverse:90,turn:94}},
    {...candidate,mobility:{forward:100,reverse:99.5,turn:100.5}},
    {...candidate,version:'tank-ranked-v1'},
    {...candidate,rules:[{...candidate.rules[0],when:[{field:'enemyWeapon',op:'lte',value:'laser'}]}]},
    {...candidate,rules:[{...candidate.rules[1],when:[{field:'powerupExpiresMs',op:'lte',powerup:'normal',value:50}]}]},
    {...candidate,rules:[{...candidate.rules[1],when:[{field:'powerupExpiresMs',op:'eq',value:10001}]}]}]) {
    assert.equal(validate(rejected),false);
    await expect(request(check,null,{source:JSON.stringify(rejected)}),422);
  }
  const readOnly='tsa_hist_'+randomBytes(32).toString('base64url');
  await admin.query('INSERT INTO history_api_keys (user_id,digest) VALUES ($1,$2)',[id,digest(readOnly)]);
  await expect(request('/api/v1/training/matches',readOnly),200);
  for (const credential of [null,readOnly]) {
    await expect(request(trial,credential,source),401);
    await expect(request(publish,credential,source),401);
  }
  await expect(request(publish,token,source),403);
  await authorize(id);
  for (const endpoint of [check,trial,publish]) {
    const error=await expect(request(endpoint,token,invalid),422);
    assert.match(error.error,/mobility.*300/);
  }
  const job=await expect(request(trial,token,{...source,seeds:[27]}),202);
  assert.equal(job.candidateDigest,accepted.digest);
  assert.equal(await work(),true);
  const {replay}=await expect(request(trial+'/'+job.id+'/replay',token),200);
  assert.equal(replay.review.digest,accepted.digest);
  const {version}=await expect(request(publish,token,source),201);
  assert.equal(version.digest,accepted.digest);
  const {rows:[saved]}=await admin.query('SELECT strategy FROM strategies WHERE id=$1',[version.id]);
  assert.deepEqual(saved.strategy,candidate);
}
