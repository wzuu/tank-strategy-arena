import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {digest} from '../src/validation.mjs';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

export async function testFrontlineAccount(browser,origin,postgres){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url');
  await postgres.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[user,'战队验收','frontline:'+user]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  await testFrontlineBrowser(browser,origin,'arena_session='+secret);
}
export async function testFrontlineBrowser(browser,origin,cookie){
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const [name,value]=cookie.split('=');
  await context.addCookies([{name,value,url:origin}]);
  const page=await context.newPage(),errors=[];
  await page.clock.install();
  page.on('pageerror',e=>errors.push(e.message));
  const output=process.env.FRONTLINE_SCREENSHOTS;
  async function snapshot(label){
    if(!output)return;
    await mkdir(output,{recursive:true});
    await page.screenshot({path:join(output,page.viewportSize().width+'-'+label+'.png')});
  }
  try{
    // Save through the same three-tab strategy library used by ranked and polar.
    const garage=page.locator('#tankLibrary');
    await page.goto(origin+'/workbench?mode=frontline');
    const library=page.locator('#fileLibrary');
    await library.getByRole('button',{name:'新建坦克策略',exact:true}).click();
    const editor=library.locator('form');
    await editor.getByLabel('名称',{exact:true}).fill('侧翼协作');
    const initial=await editor.locator('textarea').inputValue();assert.equal(JSON.parse(initial).version,'frontline-v1');
    await editor.locator('textarea').fill('{"version":"polar-v1"}');
    await editor.getByRole('button',{name:'保存',exact:true}).click();await editor.getByText(/模式不符/).waitFor();
    await editor.locator('textarea').fill(initial);await editor.getByRole('button',{name:'保存',exact:true}).click();
    await library.getByText('已保存。',{exact:true}).waitFor();
    await library.getByRole('button',{name:'新建指挥策略',exact:true}).click();
    await editor.getByLabel('名称',{exact:true}).fill('分路指挥');
    const command=await editor.locator('textarea').inputValue();
    assert.equal(JSON.parse(command).version,'frontline-command-v1');
    await editor.locator('textarea').fill(initial);
    await editor.getByRole('button',{name:'保存',exact:true}).click();await editor.getByText(/模式不符/).waitFor();
    await editor.locator('textarea').fill(command);await editor.getByRole('button',{name:'保存',exact:true}).click();
    await library.getByText('已保存。',{exact:true}).waitFor();
    assert.equal(await library.getByRole('button',{name:/^指挥策略 .*分路指挥/}).count(),1);
    assert.equal(await library.getByRole('button',{name:/^坦克策略 .*侧翼协作/}).count(),1);
    await snapshot('command-file');
    await page.goto(origin+'/tanks?mode=frontline');
    const create=garage.getByRole('button',{name:'新建战队',exact:true});
    await create.waitFor();await create.click();await garage.getByLabel('战队名称').fill('霜港守卫');
    const binding=garage.getByLabel('指挥策略',{exact:true});
    assert.equal(await binding.inputValue(),'');
    assert.doesNotMatch(await binding.textContent(),/侧翼协作/);
    assert.doesNotMatch(await garage.getByLabel('绑定策略',{exact:true}).textContent(),/分路指挥/);
    const [bound]=await binding.selectOption({index:1});
    for(let i=1;i<=5;i++){
      await garage.getByRole('button',{name:'槽位 '+i,exact:true}).click();await garage.getByLabel('坦克名称',{exact:true}).fill('巡线'+i);
    }
    await garage.getByRole('button',{name:'保存整队'}).click();await garage.getByText('五辆坦克的出战配置已保存。').waitFor();
    const saved=await (await page.request.get(origin+'/api/frontline/state')).json();
    assert.equal(saved.team.commandFileId,bound);
    assert.ok(saved.team.commandVersion);
    assert.equal(saved.team.tanks.length,5);assert.equal(new Set(saved.team.tanks.map(t=>t.fileId)).size,1);
    // Preview a mixed page without altering this player's real level or match loadout.
    const rules=await (await page.request.get(origin+'/api/frontline/rules')).json();
    assert.equal(rules.version,'frontline-v8');
    assert.equal(rules.talentVersion,'frontline-talents-v3');
    const preview=structuredClone(saved);
    preview.level=30;
    preview.pages[0].nodes={body1:3,body2:3,body3:3,body4:3,fire3:1,tactic3:3};
    await page.route('**/api/frontline/state',r=>r.fulfill({json:preview}),{times:1});
    await page.goto(origin+'/tanks?mode=frontline');
    const effects=garage.locator('.frontline-talents');
    await effects.locator('summary').click();
    assert.match(await effects.innerText(),/常驻移速 \+7\.5% · 车体转速 \+6% · 炮塔转速 \+2%/);
    assert.match(await effects.innerText(),/中弹机动 × 3/);
    await garage.getByLabel('武器',{exact:true}).selectOption('shield');
    assert.match(await effects.innerText(),/本车不生效。护盾车不使用攻击武器/);
    assert.doesNotMatch(await effects.innerText(),/炮塔转速 \+/);
    await page.goto(origin+'/talents');
    await page.locator('[data-node=tactic13]').hover();
    assert.match(await page.getByRole('tooltip').innerText(),/极地战线 · 补给援护.*8 秒.*7\.2 单位/);
    assert.equal(rules.equipment.shotgun.range,9);
    const range='含反弹总射程 9 单位';
    for(const viewport of [{width:1440,height:900},{width:1024,height:650}]){
      await page.setViewportSize(viewport);
      await page.goto(origin+'/tanks?mode=frontline');
      await garage.getByRole('button',{name:'编辑战队',exact:true}).click();
      assert.equal(await garage.getByLabel('战队名称').evaluate(input=>input===document.activeElement),true);
      await garage.getByRole('button',{name:'槽位 4',exact:true}).click();
      assert.equal(await binding.inputValue(),bound);
      if(viewport.width===1024)await binding.selectOption('');
      assert.ok(await garage.getByText('巡线4',{exact:true}).isVisible());
      assert.equal(await garage.locator('[data-skin]').count()>=3,true);
      await snapshot('garage');
      await garage.getByLabel('武器',{exact:true}).selectOption('shotgun');
      await garage.getByText(/攻点 1.5 秒，护送 1 秒/).waitFor();
      await garage.getByText(/冻港货线 1 秒，其余地图 1.1 秒/).waitFor();
      await garage.getByText(range).waitFor();
      await garage.getByText(/超过 4:00 开启无限火力，攻击装备免装填，开火间隔统一为 0.5 秒/).waitFor();
      await garage.getByText('查看本车天赋效果',{exact:true}).click();
      await garage.getByText(/打空至下一发/).waitFor();
      await garage.getByText('查看本车天赋效果',{exact:true}).click();
      await garage.getByLabel('武器',{exact:true}).selectOption(viewport.width===1440?'laser':'homing');
      await garage.getByRole('button',{name:'排位',exact:true}).click();
      const discard=page.getByRole('dialog',{name:'放弃尚未保存的战队配置？'});
      await discard.waitFor();assert.equal(await discard.getByRole('button',{name:'继续编辑'}).evaluate(b=>b===document.activeElement),true);
      await snapshot('confirm');await discard.getByRole('button',{name:'继续编辑'}).click();
      await garage.getByRole('button',{name:'保存整队'}).click();await garage.getByText('五辆坦克的出战配置已保存。').waitFor();
      assert.equal(await binding.inputValue(),viewport.width===1024?'':bound);
      await page.goto(origin+'/modes');await page.locator('[data-choice=frontline]').click();await page.locator('#confirm').click();
      const app=page.locator('#frontlineApp');
      const times=app.locator('.frontline-map-times');
      await times.waitFor();
      assert.match(await app.locator('.frontline-overtime-rules').innerText(),/常规 2:00[\s\S]*超过 4:00 开启无限火力[\s\S]*到 5:30 仍未完成目标，防守方获胜/);
      assert.deepEqual(await times.locator('dt').evaluateAll(labels=>
        Object.fromEntries(labels.map(dt=>[dt.innerText,dt.nextElementSibling.innerText]))),{
        '盐晶中庭':'独占 14 秒 · 复活 10 秒',
        '铸炉水闸':'独占 12 秒 · 复活 10 秒',
        '冻港货线':'单车护送 70 秒 · 复活 12 秒',
        '苔原矿轨':'单车护送 50 秒 · 复活 10 秒'
      });
      const matchApi='**/api/frontline/matches/*/stream?after=0';
      await page.route(matchApi,route=>route.fulfill({json:{status:'running',cursor:0,result:null,progress:{round:2,seconds:0}}}),{times:1});
      // Hold the second segment through an initial disconnect and a playback stall.
      const continuation='**/api/frontline/matches/*/stream?after=1';
      let attempts=0,release;
      const gate=new Promise(resolve=>{release=resolve;});
      await page.route(continuation,async route=>{
        if(++attempts===1)return route.fulfill({status:503,json:{error:'暂时断开'}});
        await gate;await route.continue();
      });
      const progressReceived=page.waitForResponse(matchApi);
      const started=await page.evaluate(()=>performance.now());
      await app.getByRole('button',{name:'开始匹配',exact:true}).click();
      await progressReceived;
      await app.getByText('准备完成后将从第 1 局开场',{exact:true}).waitFor();
      assert.doesNotMatch(await app.innerText(),/第 2 局|比赛进行中/);
      await app.locator('.match-search').waitFor();await snapshot('matching');
      await app.locator('.frontline-battle').waitFor({timeout:90000});
      assert.ok(await page.evaluate(()=>performance.now())-started>=5000,'5v5 must show matchmaking for at least five seconds');
      await app.getByText(/第 1 局 · /).first().waitFor();
      assert.equal(await app.locator('.frontline-roster li').count(),10);
      const identify=app.locator('.frontline-roster button').first();
      await identify.click();assert.equal(await identify.getAttribute('aria-pressed'),'true');
      await identify.click();assert.equal(await identify.getAttribute('aria-pressed'),'false');
      const field=await app.locator('.frontline-canvas').boundingBox();
      assert.ok(field.height>180 && field.width>300 && field.y>=0 && field.y+field.height<=viewport.height+1,JSON.stringify(field));
      const guide=app.getByRole('button',{name:/范围护盾/});await guide.focus();await guide.getByRole('tooltip').waitFor();
      await snapshot('battle');
      const shotgun=app.getByRole('button',{name:'散弹',exact:true});
      await shotgun.focus();
      assert.ok((await shotgun.getByRole('tooltip').innerText()).includes(range));
      await page.clock.fastForward('00:20');
      await app.getByText('正在等待后续战况…').waitFor();
      assert.equal(await app.locator('.frontline-score strong').textContent(),'0 : 0');
      assert.equal(await app.locator('.frontline-result').count(),0);
      assert.match(await app.locator('.frontline-tools').innerText(),/0:12/);
      await page.clock.fastForward('00:10');
      const nextSegment=page.waitForResponse(async res=>{
        if(!res.url().includes('/stream?after=1') || !res.ok())return false;
        return Boolean((await res.json()).result);
      },{timeout:90000});
      release();
      const finish=await nextSegment;
      assert.equal(finish.headers()['content-encoding'],'gzip');
      assert.ok(attempts>=2);
      await page.unroute(continuation);
      await app.locator('.frontline-transition').waitFor({state:'hidden'});
      assert.match(await app.locator('.frontline-tools').innerText(),/0:1[2-9]/);
      assert.match(await app.locator('.frontline-round-label').innerText(),/第 1 局/);
      async function playToEnd(waiting){
        // The simulation and HTTP requests use real time. Advance the replay
        // clock until the last packet arrives, even on a busy test worker.
        const deadline=Date.now()+90000;
        while(!await app.locator('.frontline-result').count()){
          assert.deepEqual(errors,[]);
          assert.ok(Date.now()<deadline,await app.innerText());
          await page.clock.fastForward('08:00');
          await page.clock.fastForward('00:03');
          await app.getByText(waiting).waitFor({state:'hidden',timeout:30000});
          await new Promise(resolve=>setTimeout(resolve,50));
        }
        await app.locator('.frontline-result').waitFor();
      }
      await playToEnd('正在等待后续战况…');
      assert.equal(await app.locator('.frontline-result button').count(),2);
      const ledger=await app.locator('.frontline-ledger').textContent();
      await snapshot('result');const id=new URL(page.url()).searchParams.get('match');
      if(viewport.width===1440){
        const original=await (await page.request.get(origin+'/api/frontline/matches/'+id)).json();
        const trial=await page.request.post(origin+'/api/frontline/training',{headers:{Origin:origin},
          data:{requestId:randomUUID(),referenceId:id,desktopWidth:viewport.width}});
        assert.ok(trial.ok(),await trial.text());
        const {id:trialId}=await trial.json();
        let comparison;
        for(let i=0;i<120;i++){
          comparison=await (await page.request.get(origin+'/api/frontline/training/'+trialId)).json();
          if(comparison.status==='completed'||comparison.status==='failed')break;
          await new Promise(resolve=>setTimeout(resolve,500));
        }
        assert.equal(comparison.status,'completed');
        assert.deepEqual([comparison.coins,comparison.xp],[0,0]);
        assert.deepEqual(comparison.result,original.result);
      }
      await app.getByRole('button',{name:'返回首页'}).click();await page.goto(origin+'/history');
      await page.locator('#historyFilters [data-type=frontline]').click();
      await page.locator('#history button[data-match-id="'+id+'"]').click();await snapshot('history');
      const panel=page.locator('.frontline-review');
      assert.equal(await panel.locator('tbody tr').count(),0);
      await panel.locator('summary').click();
      await panel.locator('tbody tr').first().waitFor();
      if(viewport.width===1440){
        assert.match(await panel.innerText(),/执行队令|按本车策略行动|未分配任务/);
        assert.match(await panel.innerText(),/去往 /);
      }else assert.match(await panel.innerText(),/自主行动/);
      await panel.getByLabel('复盘局号').selectOption('2');
      await panel.getByLabel('复盘坦克').selectOption('5');
      await panel.locator('tbody tr').first().waitFor();
      await panel.scrollIntoViewIfNeeded();await snapshot('review');
      await panel.locator('summary').click();
      const archivePath='/api/frontline/matches/'+id,reads=[];
      const watch=req=>{const url=new URL(req.url());if([archivePath,archivePath+'/stream'].includes(url.pathname))reads.push(url);};
      const received=[];
      const delivered=res=>{
        const url=new URL(res.url());
        if(res.ok() && url.pathname===archivePath+'/stream')received.push(res);
      };
      // A failed request has no segment to append. Retry that exact cursor,
      // and advance once per complete response, including on a slow network.
      const interrupt=url=>url.pathname===archivePath+'/stream' && url.searchParams.get('round')==='2' && Number(url.searchParams.get('after'))>0;
      let interrupted;
      if(viewport.width===1440)await page.route(interrupt,route=>{
        interrupted=route.request().url();
        return route.fulfill({status:503,json:{error:'暂时断开'}});
      },{times:1});
      page.on('request',watch);
      page.on('response',delivered);
      const archived=page.waitForResponse(res=>res.url()===origin+archivePath+'/stream?after=0&round=2');
      await page.getByRole('button',{name:'观看第 2 局'}).click();
      const response=await archived;
      const packet=await response.json();
      assert.equal(response.headers()['content-encoding'],'gzip');
      assert.equal(packet.result.version,'frontline-v8');
      assert.equal(packet.result.equipment.shotgun.range,rules.equipment.shotgun.range);
      assert.equal(packet.result.rounds[0].frames.length,0);
      assert.equal(packet.result.rounds[0].events.length,0);
      assert.equal(packet.result.rounds[1].frames[0].t,0);
      const label=app.locator('.frontline-round-label'),details=app.getByRole('button',{name:'本场详情'});
      await label.filter({hasText:/第 2 局 · /}).waitFor();
      const scored=packet.result.teams.map(team=>Number(team.id===packet.result.rounds[0].winnerTeamId)).join(' : ');
      assert.equal(await app.locator('.frontline-score strong').textContent(),scored);
      for(const width of [viewport.width,1920,960]){
        await page.setViewportSize({width,height:viewport.height});
        const a=await label.boundingBox(),b=await details.boundingBox();
        assert.ok(a.x+a.width<=b.x || a.y+a.height<=b.y,'round label overlaps history button');
        assert.ok(await details.evaluate(button=>{
          const text=document.createRange();text.selectNodeContents(button);
          const box=button.getBoundingClientRect(),ink=text.getBoundingClientRect();
          return ink.left>=box.left && ink.right<=box.right;
        }),'history button must contain its label');
      }
      if(viewport.width===1440){
        await playToEnd('正在读取后续战况…');
        assert.equal(await app.locator('.frontline-ledger').textContent(),ledger);
        assert.equal(Boolean(interrupted),packet.more);
        const parts=[];
        for(const res of received)if(!await res.finished())parts.push(res);
        assert.equal(parts.length>1,packet.more);
        if(packet.more)assert.equal(parts[1].url(),interrupted);
        let cursor=0,more=true;
        for(const res of parts){
          assert.equal(more,true);
          assert.equal(Number(new URL(res.url()).searchParams.get('after')),cursor);
          const part=await res.json();
          assert.equal(part.cursor,cursor===0?packet.cursor:cursor+1);
          cursor=part.cursor;more=part.more;
        }
        assert.equal(more,false);
        await page.unroute(interrupt);
      }else{
        await details.click();
        await page.waitForURL('**/history');
      }
      page.off('request',watch);
      page.off('response',delivered);
      assert.ok(reads.length>0 && reads.every(u=>u.pathname===archivePath+'/stream'&&u.searchParams.get('round')==='2'));
      if(viewport.width===1440){
        // Split playback exactly at 4:00. A delayed follow-up must not switch
        // phase or run down the clock before the first rapid-fire frame.
        assert.equal(packet.result.overtimePolicy.rapidFireSeconds,240);
        let continueFinale;
        const ready=new Promise(resolve=>{continueFinale=resolve;});
        const finale=url=>url.pathname===archivePath+'/stream';
        await page.route(finale,async route=>{
          const next=new URL(route.request().url()).searchParams.get('after')==='1';
          if(next)await ready;
          const data=structuredClone(packet),part=data.result.rounds[1],base=part.frames[0];
          data.status=data.result.status=next?'completed':'running';
          data.more=!next;data.cursor=next?2:1;
          data.result.rounds.length=2;
          part.duration=next?330:240;
          part.frames=(next?[240.25,329.75,330]:[0,120,240]).map(t=>({...base,t,objective:{...base.objective,overtime:t>=120}}));
          if(!next){
            part.frames[1].tanks=base.tanks.map(t=>t.teamId===part.attackerId?{...t,hp:0,respawnIn:10}:t);
          }
          part.events=next?[{type:'rapidFire',t:240.05}]:[];
          part.reason=next?'overtime-limit':null;
          data.result.winnerTeamId=part.winnerTeamId=next?part.defenderId:null;
          return route.fulfill({json:data});
        });
        await page.goto(origin+'/frontline?match='+id+'&view=history&round=2');
        const phase=app.locator('.frontline-phase');
        await label.waitFor();
        assert.equal(await phase.isVisible(),false);
        await page.clock.fastForward('02:01');
        await phase.getByText('2:00',{exact:true}).waitFor();
        await app.locator('.frontline-respawn').filter({hasText:/进攻方首车复活/}).waitFor();
        await page.clock.fastForward('02:01');
        await app.getByText('正在读取后续战况…').waitFor();
        assert.equal(await app.locator('.frontline-respawn').isVisible(),false);
        await page.clock.fastForward('00:30');
        assert.match(await phase.textContent(),/距无限火力0:00/);
        continueFinale();
        await phase.getByText('无限火力 · 剩余').waitFor();
        assert.equal(await phase.locator('strong').innerText(),'1:30');
        const bounds=await phase.boundingBox(),history=await details.boundingBox();
        assert.ok(history.x+history.width<=bounds.x||history.y+history.height<=bounds.y,'phase overlaps history button');
        await snapshot('finale');
        await page.clock.fastForward('01:31');
        await app.locator('.frontline-ledger').getByText(/决战时间耗尽，防守成功/).waitFor();
        await page.unroute(finale);
        // Drive the real reader/player with a very long, interrupted second
        // round. No position, score, or reward is synthesized by the player.
        for(const [status,message] of [['stalled','僵局无结果'],['paused','技术暂停，进度已保存']]){
          const calls=[];
          const target=url=>url.pathname===archivePath+'/stream';
          await page.route(target,route=>{
            const query=new URL(route.request().url()).searchParams;
            calls.push(query.toString());
            const recovery=query.get('after')==='3429';
            const tail=query.get('tail')==='1'||recovery,data=structuredClone(packet);
            const part=data.result.rounds[1],base=part.frames[0];
            data.result.version='frontline-v4';
            data.result.equipment.shotgun.range=12;
            data.result.overtimePolicy={version:'objective-detour-v1',intervalSeconds:20,confirmations:3,pauseSeconds:600};
            data.status=data.result.status=tail?status:'running';
            if(status==='paused')data.result.recovery={round:2,afterSegment:3429,fromTick:4113841};
            data.more=!tail;data.cursor=tail?(recovery?3430:3429):1;data.coins=data.xp=0;
            data.result.rounds.length=2;data.result.winnerTeamId=null;
            part.winnerTeamId=null;part.canSeekEnd=true;part.duration=tail?(recovery?205752:205692):120;
            part.frames=(tail?[part.duration-60,part.duration]:[0,120]).map(t=>({...base,t,objective:{...base.objective,overtime:tail}}));
            part.events=recovery?[{type:'overtimeRecovery',t:205692}]:[];
            return route.fulfill({json:data});
          });
          await page.goto(origin+'/frontline?match='+id+'&view=history&round=2');
          const recovery=status==='paused';
          await app.getByRole('button',{name:recovery?'跳至加时续算':'跳至本局最后一分钟'}).click();
          const transition=app.locator('.frontline-transition');
          await app.locator('.frontline-tools').getByText(recovery?/加时 3428:/:/加时 3427:/).first().waitFor();
          await shotgun.focus();
          assert.match(await shotgun.getByRole('tooltip').innerText(),/含反弹总射程 12 单位/);
          assert.equal(await app.locator('.frontline-phase').count(),0);
          await page.clock.fastForward('01:02');
          await transition.getByText(message,{exact:true}).waitFor();
          await page.clock.fastForward('00:03');
          assert.deepEqual(calls,['after=0&round=2',recovery?'after=3429&round=2':'after=0&round=2&tail=1']);
          assert.equal(await app.locator('.frontline-result').count(),0);
          await transition.getByRole('button',{name:'返回大厅'}).click();
          await page.waitForURL(origin+'/');
          await page.unroute(target);
        }
      }
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
  const mobile=await browser.newContext({isMobile:true,userAgent:'Mozilla/5.0 (Linux; Android 13; Mobile)',viewport:{width:390,height:844}});
  try{
    await mobile.addCookies([{name,value,url:origin}]);const page=await mobile.newPage(),launches=[];
    page.on('request',r=>{if(r.method()==='POST' && r.url().includes('/api/frontline/'))launches.push(r.url());});
    for(const path of ['/frontline','/frontline?match=direct','/tanks?mode=frontline','/workbench?mode=frontline']){
      await page.goto(origin+path);await page.getByText('该模式暂仅支持电脑版',{exact:true}).filter({visible:true}).waitFor();
      await page.getByRole('link',{name:'返回大厅',exact:true}).filter({visible:true}).first().click();
      await page.waitForURL(origin+'/');
    }
    for(const path of ['/tanks','/workbench','/modes']){
      await page.goto(origin+path);assert.equal(await page.getByRole('button',{name:'极地战线',exact:true}).isVisible(),false);
    }
    assert.deepEqual(launches,[]);
  }finally{await mobile.close();}
}
