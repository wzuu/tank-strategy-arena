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
    await library.getByRole('button',{name:'新建策略',exact:true}).click();
    const editor=library.locator('form');
    await editor.getByLabel('名称',{exact:true}).fill('侧翼协作');
    const initial=await editor.locator('textarea').inputValue();assert.equal(JSON.parse(initial).version,'frontline-v1');
    await editor.locator('textarea').fill('{"version":"polar-v1"}');
    await editor.getByRole('button',{name:'保存',exact:true}).click();await editor.getByText(/模式不符/).waitFor();
    await editor.locator('textarea').fill(initial);await editor.getByRole('button',{name:'保存',exact:true}).click();
    await library.getByText('已保存。',{exact:true}).waitFor();
    await page.goto(origin+'/tanks?mode=frontline');
    const create=garage.getByRole('button',{name:'新建战队',exact:true});
    await create.waitFor();await create.click();await garage.getByLabel('战队名称').fill('霜港守卫');
    for(let i=1;i<=5;i++){
      await garage.getByRole('button',{name:'槽位 '+i,exact:true}).click();await garage.getByLabel('坦克名称',{exact:true}).fill('巡线'+i);
    }
    await garage.getByRole('button',{name:'保存整队'}).click();await garage.getByText('五辆坦克的出战配置已保存。').waitFor();
    const saved=await (await page.request.get(origin+'/api/frontline/state')).json();
    assert.equal(saved.team.tanks.length,5);assert.equal(new Set(saved.team.tanks.map(t=>t.fileId)).size,1);
    for(const viewport of [{width:1440,height:900},{width:1024,height:650}]){
      await page.setViewportSize(viewport);
      await page.goto(origin+'/tanks?mode=frontline');
      await garage.getByRole('button',{name:'编辑战队',exact:true}).click();
      assert.equal(await garage.getByLabel('战队名称').evaluate(input=>input===document.activeElement),true);
      await garage.getByRole('button',{name:'槽位 4',exact:true}).click();
      assert.ok(await garage.getByText('巡线4',{exact:true}).isVisible());
      assert.equal(await garage.locator('[data-skin]').count()>=3,true);
      await snapshot('garage');
      await garage.getByLabel('武器',{exact:true}).selectOption('shotgun');
      await garage.getByText(/攻点 1.5 秒，护送 1 秒/).waitFor();
      await garage.getByLabel('武器',{exact:true}).selectOption(viewport.width===1440?'laser':'homing');
      await garage.getByRole('button',{name:'排位',exact:true}).click();
      const discard=page.getByRole('dialog',{name:'放弃尚未保存的战队配置？'});
      await discard.waitFor();assert.equal(await discard.getByRole('button',{name:'继续编辑'}).evaluate(b=>b===document.activeElement),true);
      await snapshot('confirm');await discard.getByRole('button',{name:'继续编辑'}).click();
      await garage.getByRole('button',{name:'保存整队'}).click();await garage.getByText('五辆坦克的出战配置已保存。').waitFor();
      await page.goto(origin+'/modes');await page.locator('[data-choice=frontline]').click();await page.locator('#confirm').click();
      const app=page.locator('#frontlineApp');
      const matchApi='**/api/frontline/matches/*';
      await page.route(matchApi,route=>route.fulfill({json:{status:'running',progress:{round:2,seconds:0}}}));
      const progressReceived=page.waitForResponse(matchApi);
      await app.getByRole('button',{name:'开始匹配',exact:true}).click();
      await progressReceived;
      await app.getByText('准备完成后将从第 1 局开场',{exact:true}).waitFor();
      assert.doesNotMatch(await app.innerText(),/第 2 局|比赛进行中/);
      await page.unroute(matchApi);
      await app.locator('.match-search').waitFor();await snapshot('matching');
      await app.locator('.frontline-battle').waitFor({timeout:90000});
      await app.getByText(/第 1 局 · /).first().waitFor();
      assert.equal(await app.locator('.frontline-roster li').count(),10);
      const identify=app.locator('.frontline-roster button').first();
      await identify.click();assert.equal(await identify.getAttribute('aria-pressed'),'true');
      await identify.click();assert.equal(await identify.getAttribute('aria-pressed'),'false');
      const field=await app.locator('.frontline-canvas').boundingBox();
      assert.ok(field.height>180 && field.width>300 && field.y>=0 && field.y+field.height<=viewport.height+1,JSON.stringify(field));
      const guide=app.getByRole('button',{name:/范围护盾/});await guide.focus();await guide.getByRole('tooltip').waitFor();
      await snapshot('battle');
      for(let i=0;i<3;i++){await page.clock.fastForward('08:00');await page.clock.fastForward('00:03');}
      await app.locator('.frontline-result').waitFor();assert.equal(await app.locator('.frontline-result button').count(),2);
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
      await page.getByRole('button',{name:'观看第 2 局'}).click();
      const label=app.locator('.frontline-round-label'),details=app.getByRole('button',{name:'本场详情'});
      await label.filter({hasText:/第 2 局 · /}).waitFor();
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
      await details.click();
      await page.waitForURL('**/history');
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
