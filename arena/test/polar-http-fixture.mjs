import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {digest} from '../src/validation.mjs';

export async function testPolarHttp({postgres,request,origin}){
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
  const garage='/api/polar/collection/';
  await expect(web('/api/collection/files','POST',{name:'冰原先遣',source}),422);
  const file=await expect(web(garage+'files','POST',{name:'冰原先遣',source}));
  const tank=await expect(web(garage+'tanks','POST',{name:'冰原座驾',fileId:file.id,skin:'dawn'}));
  const rankedTank=await expect(web('/api/collection/tanks','POST',{name:'排位座驾'}));
  const rankedFiles=await expect(web('/api/collection/files'));
  const rankedTanks=await expect(web('/api/collection/tanks'));
  assert.ok(!rankedFiles.files.some(f=>f.id===file.id)&&!rankedTanks.tanks.some(t=>t.id===tank.id));
  await expect(web('/api/collection/tanks/'+rankedTank.id,'PATCH',{fileId:file.id}),404);
  await expect(web(garage+'tanks/'+tank.id,'PATCH',{skin:null}));
  const listed=await expect(web(garage+'tanks'));
  assert.deepEqual(listed.tanks.map(t=>[t.id,t.file_id,t.valid]),[[tank.id,file.id,true]]);
  assert.equal(listed.tanks[0].skin,'dawn');
  for(const skin of ['frost','forge'])await expect(web(garage+'tanks/'+tank.id,'PATCH',{skin}));
  await expect(web(garage+'tanks/'+tank.id,'PATCH',{skin:'aurora'}),422);
  await expect(web('/api/collection/tanks/'+rankedTank.id,'PATCH',{skin:'aurora'}),422);
  await expect(web('/api/polar/state'));
  await postgres.query('UPDATE polar_accounts SET rename_cards=1 WHERE user_id=$1',[id]);
  await postgres.query('UPDATE polar_accounts SET coin_units=6300*120 WHERE user_id=$1',[id]);
  await expect(web('/api/polar/shop','POST',{kind:'skin',skinId:'aurora',requestId:randomUUID()}));
  await expect(web('/api/collection/tanks/'+rankedTank.id,'PATCH',{skin:'aurora'}));
  assert.deepEqual((await expect(web('/api/account/inventory'))).ownedSkins,['aurora']);
  await expect(web(garage+'tanks/'+tank.id,'PATCH',{name:'冰原座驾改',skin:'aurora'}));
  await expect(web(garage+'files/'+file.id,'DELETE'),409);
  await expect(web('/api/polar/config','POST',{desktopWidth:1440,tankId:rankedTank.id,pageId:1}),422);
  const state=await expect(web('/api/polar/state'));
  assert.deepEqual([state.level,state.xp,state.coins,state.pages.length],[1,0,0,3]);
  await expect(web('/api/polar/config','POST',{desktopWidth:1440,tankId:tank.id,fileId:file.id,pageId:1}),422);
  const selected=await expect(web('/api/polar/config','POST',{desktopWidth:1440,tankId:tank.id,pageId:1,passive:true}));
  assert.deepEqual([selected.fileId,selected.skinId,selected.valid],[file.id,'aurora',true]);
  // Follow the paired polar guide for a combined strategy and talent assignment.
  const pair=await expect(web('/api/ai-connections/pair','POST',{task:'polar'}),201);
  const claimSecret=randomBytes(32).toString('base64url');
  const pending=await expect(request('/api/v1/ai-connections',{method:'POST',body:{code:pair.code,name:'六车配点',scopes:['strategies','polar'],claimSecret}}),202);
  await expect(web('/api/ai-connections/'+pending.id,'POST',{}));
  const grant=await expect(request('/api/v1/ai-connections/'+pending.id+'/claim',{method:'POST',body:{claimSecret}}));
  const paired=(path,method='GET',body)=>request('/api/v1/account/polar/'+path,{method,body,headers:{authorization:'Bearer '+grant.token}});
  const page3=(await expect(paired('state'))).pages.find(p=>p.id===3);
  await expect(paired('collection/files','POST',{name:'抢点协同',source,modelVersion:'test-polar'}));
  assert.equal((await expect(paired('pages/3','PATCH',{version:page3.version,nodes:{body1:1}}))).nodes.body1,1);
  const key=await expect(web('/api/personal-keys','POST',{name:'冰原教练'}),201);
  const {token}=await expect(web('/api/personal-keys/'+key.id+'/copy','POST',{}));
  const headers={authorization:'Bearer '+token};
  const ai=(path,method='GET',body)=>request('/api/v1/account/polar/'+path,{method,body,headers});
  assert.equal((await expect(ai('collection/files/'+file.id+'/versions'))).versions[0].id,file.revision);
  await expect(ai('collection/files/'+file.id,'PATCH',{name:'新名字'}),422);
  await expect(ai('collection/files/'+file.id,'PATCH',{name:'新名字',modelVersion:'polar-test-v1'}));
  assert.equal((await expect(ai('collection/files/'+file.id))).name,'新名字');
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
  const history=await expect(ai('history?sameLoadout=true&limit=30'));
  assert.equal(history.matches.length,1);
  const system=result.participants.filter(p=>p.role==='system');
  assert.ok(system.length>0 && system.every(p=>p.botId && p.level===30));
  assert.deepEqual(history.matches[0].systemTanks,system.map(p=>p.name));
  assert.deepEqual(await snapshot(),after);
  await expect(web(garage+'tanks/'+tank.id,'DELETE'));
  await expect(web(garage+'files/'+file.id,'DELETE'));
  assert.equal((await expect(web('/api/polar/state'))).config.tankId,null);
  assert.equal((await expect(ai('matches/'+match.id))).loadout.skinId,'aurora');
  if(process.env.ARENA_BROWSER_TEST==='1')await inspectSystemTanks(origin,secret,result,tested);
}

async function inspectSystemTanks(origin,secret,result,training){
  const {id:matchId,participants}=result,system=participants.filter(p=>p.role==='system');
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await context.addCookies([{name:'arena_session',value:secret,url:origin}]);
    const page=await context.newPage();
    await page.goto(origin+'/tanks?mode=polar');
    const library=page.locator('#tankLibrary'),outfit=library.getByRole('group',{name:'坦克皮肤'});
    for(const title of ['熔金曙光','霜境前哨','赤炉之心']){
      await library.getByRole('button',{name:'创建坦克',exact:true}).click();
      await outfit.getByRole('button',{name:'熔金曙光',pressed:true}).waitFor();
      await library.getByLabel('名称',{exact:true}).fill('初始'+title);
      await outfit.getByRole('button',{name:title,exact:true}).click();
      await library.getByRole('button',{name:'保存',exact:true}).click();
      await library.getByText('已保存。',{exact:true}).waitFor();
      await outfit.getByRole('button',{name:title,pressed:true}).waitFor();
    }
    for(const title of ['极光织幕','熔金曙光']){
      await outfit.getByRole('button',{name:title}).click();
      await library.getByRole('button',{name:'保存',exact:true}).click();
      await library.getByText('已保存。',{exact:true}).waitFor();
      await page.reload();
      await library.getByRole('button',{name:'初始赤炉之心',exact:true}).click();
      await outfit.getByRole('button',{name:title,pressed:true}).waitFor();
    }
    await page.goto(origin+'/tanks');
    await library.getByRole('button',{name:'排位座驾',exact:true}).click();
    assert.equal(await library.getByRole('button',{name:'极光织幕'}).getAttribute('aria-pressed'),'true');
    await page.goto(origin+'/history');
    await page.getByRole('button',{name:/大乱斗胜率/}).click();
    const row=page.locator('#polarHistory tr').filter({hasText:system.map(p=>p.name).join('、')});
    // Hold the first status read at the queued phase, then load the real settled replay.
    await page.route('**/api/polar/matches/'+matchId,r=>r.fulfill({json:{id:matchId,status:'queued',participants}}),{times:1});
    await row.getByRole('button',{name:'回放'}).click();
    await page.waitForURL('**/polar?match='+matchId);
    const arena=page.locator('#polarApp');
    const lineup=arena.getByRole('list',{name:'本场阵容'});
    await lineup.waitFor();
    const queued=await lineup.locator('li').allTextContents();
    assert.deepEqual(queued,participants.map(p=>p.name+'（'+{active:'主动',passive:'被动',system:'系统'}[p.role]+'）'));
    await arena.getByRole('button',{name:'刷新结果'}).click();
    for(const bot of system){
      await arena.locator('.replay-score b').filter({hasText:bot.name+'（系统）'}).waitFor();
      const standing=arena.getByRole('row').filter({has:page.getByRole('cell',{name:bot.name,exact:true})});
      await standing.getByRole('cell',{name:'系统',exact:true}).waitFor();
    }
    for(const record of [result,training]){
      if(record===training)await page.goto(origin+'/polar?match='+training.id);
      const guide=arena.getByRole('button',{name:'道具图鉴'}),play=arena.getByRole('button',{name:'播放',exact:true});
      const speed=arena.getByLabel('播放速度'),seek=arena.getByLabel('回放进度');
      await guide.click();assert.equal(await guide.getAttribute('aria-expanded'),'true');
      const items=arena.getByRole('complementary',{name:'冰原道具图鉴'});
      assert.deepEqual(await items.locator('strong').allTextContents(),['散弹','激光','导弹','加特林']);
      assert.equal(await items.locator('canvas').count(),4);
      await speed.selectOption('2');
      await seek.evaluate(input=>{input.value='5';input.dispatchEvent(new Event('input',{bubbles:true}));});
      await guide.click();assert.equal(await seek.inputValue(),'5');
      await play.click();await guide.click();await page.waitForFunction(()=>Number(document.querySelector('#polarApp').shadowRoot.querySelector('.replay input').value)>5);
      assert.equal(await speed.inputValue(),'2');await arena.getByRole('button',{name:'暂停',exact:true}).click();
      const map=await arena.locator('.ice-map').boundingBox(),legend=await items.boundingBox();
      assert.ok(legend.x>=map.x+map.width-1 || legend.y>=map.y+map.height-1);
    }
  }finally{await browser.close();}
}
