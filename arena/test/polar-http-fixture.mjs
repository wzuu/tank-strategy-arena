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
  assert.equal(rules.base.slots,6);assert.equal(rules.version,'polar-v3');
  assert.doesNotMatch(JSON.stringify(rules.schema),/objectiveState|occupier|"capture"/);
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
  await expect(ai('matches','POST',{requestId:start.requestId}),403);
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
  const battleView=await expect(web(formal+'/'+match.id+'?view=battle'));
  assert.equal(battleView.map.objective,undefined);
  assert.deepEqual(battleView.effects,result.events.filter(e=>['hit','kill','selfDestruct','dodge'].includes(e.type)));
  assert.equal(battleView.events,undefined);assert.deepEqual(battleView.decisions,[]);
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
  assert.ok(system.every(p=>['新手','入门','一般'].includes(p.difficulty)));
  assert.deepEqual(history.matches[0].systemOpponents,system.map(({slot,botId,name,difficulty})=>({slot,botId,name,difficulty})));
  assert.deepEqual(history.matches[0].systemTanks,system.map(p=>p.name));
  assert.deepEqual(await snapshot(),after);
  const expectedKills=[...result.standings].sort((a,b)=>a.slot-b.slot).map(r=>r.kills);
  const archiveKills=async type=>{
    const {matches}=await expect(web('/api/history?type='+type+'&limit=10'));
    return matches.find(m=>m.id===match.id).participants.map(p=>p.kills);
  };
  assert.deepEqual(await archiveKills('polar'),expectedKills);
  const anchored=await expect(web('/api/history?type=polar&startingAt='+match.id+'&limit=10'));
  assert.equal(anchored.matches[0].id,match.id);
  // A pre-kill-total snapshot must produce the same report from the archived events.
  await postgres.query('UPDATE polar_matches SET standings=$2 WHERE id=$1',
    [match.id,JSON.stringify(result.standings.map(({kills,...row})=>row))]);
  assert.deepEqual(await archiveKills('polar'),expectedKills);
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
      assert.equal(await library.getByText('已保存。',{exact:true}).count(),0);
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
    const polarFilter=page.getByRole('button',{name:'大乱斗',exact:true}),role=page.getByLabel('大乱斗参赛身份');
    await polarFilter.waitFor();
    const before=await polarFilter.boundingBox();
    await polarFilter.click();
    await page.locator('#history .record-choice').first().click();
    const after=await polarFilter.boundingBox(),identity=await role.boundingBox(),modes=await page.locator('#historyFilters').boundingBox();
    assert.ok(Math.abs(after.x-before.x)<=1 && Math.abs(after.y-before.y)<=1);
    assert.ok(Math.abs(modes.x-identity.x-identity.width)<=10);
    await role.selectOption('passive');
    await page.getByText('暂无离线参赛战绩',{exact:true}).waitFor();
    const empty=await page.locator('#historyStatus').boundingBox(),list=await page.locator('#historyListPanel').boundingBox();
    assert.ok(Math.abs(empty.width-list.width)<=4);
    assert.equal(await page.locator('#historyPrev').isVisible(),false);
    await role.selectOption('all');
    await page.locator('#history .record-choice').first().waitFor();
    const blended=await page.request.get(origin+'/api/history?type=all&polar=true&limit=10');
    assert.equal(blended.status(),422);
    await page.getByRole('tab',{name:'战绩统计'}).click();
    await page.locator('#statsTotals').filter({hasText:'大乱斗'}).waitFor();
    await page.getByRole('tab',{name:'历史战绩'}).click();
    const label=p=>p.role==='system'?p.name+' · 人机 · '+p.difficulty:p.name;
    for(const bot of system)await page.locator('#recordReport').getByRole('cell',{name:label(bot),exact:true}).waitFor();
    const report=page.locator('#recordReport .report-table');
    assert.deepEqual((await report.locator('th').allTextContents()).slice(-2),['出局时间','击杀数']);
    const reportRows=await report.locator('tbody tr').evaluateAll(rows=>rows.map(r=>[r.cells[0].textContent,r.cells[5].textContent]));
    assert.deepEqual(reportRows,[...result.standings].sort((a,b)=>a.place-b.place||a.slot-b.slot).map(r=>[
      label(participants[r.slot])+(r.slot===result.slot?' · 我':''),String(r.kills)
    ]));
    await page.clock.install();
    const stream=page.waitForResponse(r=>r.url().includes('/api/polar/matches/'+matchId+'?view=battle'));
    await page.getByRole('button',{name:'观看回放'}).click();
    await page.waitForURL('**/polar?match='+matchId+'&view=history');
    const response=await stream;
    assert.equal(response.headers()['content-encoding'],'gzip');
    assert.equal(response.headers()['cache-control'],'private, no-store');
    const arena=page.locator('#polarApp');
    await arena.locator('canvas.ice-map').waitFor();
    const unrelated=[];
    const track=r=>{
      const path=new URL(r.url()).pathname;
      if(['/api/history','/api/loadout','/api/ai-connections','/api/leaderboard'].includes(path))unrelated.push(path);
    };
    page.on('request',track);
    await page.clock.fastForward(3500);
    await page.evaluate(()=>fetch('/api/me'));
    page.off('request',track);
    assert.deepEqual(unrelated,[]);
    await arena.getByRole('button',{name:'下载',exact:true}).click();
    await page.getByRole('dialog',{name:'下载大乱斗整场回放'}).getByRole('button',{name:'关闭'}).click();
    await arena.getByRole('button',{name:'返回本场详情'}).click();
    await page.locator('#history [aria-pressed=true][data-match-id="'+matchId+'"]').waitFor();
    await page.getByRole('button',{name:'观看回放'}).click();
    async function checkFinalStandings(record){
      await arena.getByLabel('大乱斗结算').waitFor();
      const ordered=[...record.standings].sort((a,b)=>a.place-b.place||a.slot-b.slot);
      const actual=await arena.locator('.result-ledger li').evaluateAll(rows=>rows.map(r=>[
        Number(r.dataset.place),...Array.from(r.querySelectorAll('span'),s=>s.textContent)
      ]));
      assert.deepEqual(actual,ordered.map(row=>{
        const cs=Math.floor(row.eliminatedTick*100/60);
        const stamp=Math.floor(cs/6000)+':'+String(Math.floor(cs/100)%60).padStart(2,'0')+'.'+String(cs%100).padStart(2,'0');
        return [row.place,row.eliminatedTick==null?'剩 '+row.lives+' 命':stamp+' 出局',row.kills+' 击杀'];
      }));
    }
    for(const record of [result,training]){
      if(record===training){
        // Exercise a saved replay from before kill totals were stored in the standings.
        await page.route('**/api/polar/matches/'+training.id+'?view=battle',async route=>{
          const response=await route.fetch(),data=await response.json();
          for(const row of data.standings)delete row.kills;
          await route.fulfill({json:data});
        },{times:1});
        await page.goto(origin+'/polar?match='+training.id);
      }
      await arena.getByLabel('切换对战倍速').click();
      await page.waitForFunction(()=>document.querySelector('#polarApp')?.shadowRoot?.querySelector('.ice-hud .battle-times strong')?.textContent==='0:01');
      assert.equal(await arena.getByText('本人开局配置').count(),0);
      assert.equal(await arena.locator('.ice-result').isVisible(),false);
      const box=await arena.locator('.ice-map').boundingBox();assert.ok(box.width>500 && box.height>350 && box.y+box.height<=901);
      assert.deepEqual(await arena.locator('.ice-guide strong').allTextContents(),['散弹','激光','导弹','加特林','小血包','大血包']);
      const laser=arena.locator('.ice-guide li').filter({hasText:'激光'}),tip=laser.getByRole('tooltip');
      assert.equal(await tip.isVisible(),false);await laser.hover();await tip.waitFor();
      assert.equal(await arena.locator('.ice-hud button:not(.archive-button)').count(),3);
      await arena.getByLabel('对战设置').click();await page.locator('#battleSettings[open]').waitFor();
      await page.locator('#battleSettings').getByRole('button',{name:'关闭'}).click();
      const mute=arena.locator('.ice-hud button[aria-pressed]'),oldMute=await mute.getAttribute('aria-pressed');
      await mute.click();assert.notEqual(await mute.getAttribute('aria-pressed'),oldMute);
      assert.doesNotMatch(await arena.locator('.ice-hud .battle-times').innerText(),/资源点|战术区/);
      assert.equal(await arena.getByText('观战设置').count(),0);
      assert.equal(await arena.getByRole('button',{name:/^(暂停|播放)$/}).count(),0);
      assert.equal(await arena.locator('input[type=range]').count(),0);
      assert.doesNotMatch(await arena.locator('.ice-roster').innerText(),/击杀/);
      if(record===result){
        await page.clock.fastForward(Math.floor(record.durationTicks*1000/60/4));
        const visible=await arena.locator('.ice-battle').evaluate(el=>({
          time:el.querySelector('.battle-times strong').textContent,
          names:[...el.querySelectorAll('.ice-roster li b')].map(n=>n.textContent),
          ranks:[...el.querySelectorAll('.ice-roster li>span')].map(n=>n.textContent)
        }));
        assert.deepEqual(visible.ranks,['1','2','3','4','5','6']);
        const [min,sec]=visible.time.split(':').map(Number),tick=(min*60+sec)*60;
        const out=slot=>record.standings.find(r=>r.slot===slot).eliminatedTick??0;
        assert.ok(record.frames.filter(f=>f.tick>=tick && f.tick<tick+60).some(frame=>{
          const kills=Array(6).fill(0);for(const e of record.events)if(e.type==='kill' && e.tick<=frame.tick)kills[e.killer]++;
          const order=[...frame.tanks].sort((a,b)=>b[11]-a[11]||(a[11]===0?out(b[0])-out(a[0]):0)||kills[b[0]]-kills[a[0]]||b[8]-a[8]||a[0]-b[0]);
          return order.every(([slot],i)=>visible.names[i]===participants[slot].name+(slot===record.slot?' · 我':''));
        }));
        await page.clock.fastForward(600000);
        await arena.getByLabel('大乱斗结算').waitFor();
        const reason={elimination:'仅剩一辆坦克',mutual:'最后的坦克同时出局',timeout:'时间到 · 按生存排名'}[record.outcome];
        assert.equal(await arena.locator('.result-hero small').textContent(),reason);
        assert.equal(await arena.locator('.ice-map').isVisible(),false);
        assert.equal(await arena.locator('.ice-hud').isVisible(),false);
        await arena.getByRole('button',{name:'返回首页'}).waitFor();
        await arena.getByRole('button',{name:'再来一局'}).waitFor();
        assert.equal(await arena.getByText('同条件试跑').count(),0);
        await checkFinalStandings(record);
        let rematch;
        await page.route('**/api/polar/matches',r=>{rematch=r.request().postDataJSON();return r.fulfill({json:{id:record.id}});},{times:1});
        await arena.getByRole('button',{name:'再来一局'}).click();
        await page.waitForFunction(()=>document.querySelector('#polarApp').shadowRoot.querySelector('.match-search[data-phase=locked]'));
        await arena.locator('.search-lineup').waitFor();
        assert.equal(await arena.locator('.search-lineup li').count(),6);
        const names=await arena.locator('.search-lineup li').allTextContents();
        for(const bot of system)assert.ok(names.includes(label(bot)));
        assert.equal(await arena.getByLabel('六车冰原战场').isVisible(),false);
        await arena.getByLabel('六车冰原战场').waitFor();
        assert.equal(await arena.locator('.ice-battle button').count(),3);
        assert.equal(await arena.locator('input[type=range]').count(),0);
        assert.ok(rematch.requestId);assert.equal(rematch.referenceId,undefined);
        assert.equal(new URL(page.url()).searchParams.has('view'),false);
      }
      await page.clock.fastForward(600000);
      await checkFinalStandings(record);
    }
    const {example}=await (await page.request.get(origin+'/api/polar/rules')).json();
    const prepare=async(path,data)=>{
      const response=await page.request.post(origin+'/api/polar/collection/'+path,{headers:{origin},data});
      assert.ok(response.ok(),await response.text());return response.json();
    };
    const strategy=await prepare('files',{name:'生存方案',source:JSON.stringify(example)});
    await prepare('tanks',{name:'十命测试车',fileId:strategy.id});
    await page.goto(origin+'/polar');
    await arena.getByRole('button',{name:'保存配置',exact:true}).click();
    await arena.getByText('出战配置已保存。',{exact:true}).waitFor();
    assert.equal(await arena.getByRole('button',{name:/六人试跑/}).count(),0);
    const launch=arena.getByRole('button',{name:'开始匹配',exact:true});
    await page.route('**/api/polar/matches',r=>r.fulfill({json:{id:matchId}}),{times:1});
    await page.route('**/api/polar/matches/'+matchId+'?view=battle',r=>r.fulfill({json:{id:matchId,status:'queued'}}),{times:1});
    await launch.click();await arena.getByRole('heading',{name:'正在准备战场'}).waitFor();
    await arena.getByText(/已等待 0:0/).waitFor();
    assert.equal(await arena.getByRole('button',{name:'返回首页'}).isVisible(),false);
    await arena.getByLabel('六车冰原战场').waitFor();
    await page.waitForFunction(()=>document.querySelector('#polarApp').shadowRoot.querySelector('output')?.textContent!=='0:00');
    await page.setViewportSize({width:1024,height:650});
    const compact=await arena.locator('.ice-map').boundingBox();assert.ok(compact.y+compact.height<=650);
  }finally{await browser.close();}
}
