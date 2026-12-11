import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testCrown(browser,origin){
  const context=await browser.newContext();
  const page=await context.newPage(),posts=[];
  const files=Array.from({length:50},(_,i)=>({id:String(i+1),name:'战术 '+(i+1),style:'均衡型',compatible:true,modified_at:'2026-12-02T06:35:00Z',editor_kind:i?'ai':'player',editor_model:i?'模型 v2':null,targeting:'最近存活敌方',strategy:{}}));
  let holdLibraryRead;
  const deleted=[];
  const tanks=[{id:'one',name:'主坦克',ranked:true},{id:'two',name:'备用坦克',ranked:false}];
  let nickname=' scorpion Purple With A Long Nickname ';
  let loadout={tank:{id:'one',name:'主坦克'},version:{id:'v1',file_name:'【防守型】苟道流',style:'防守型'},versions:[]};
  const rows=Array.from({length:12},(_,i)=>({rank:i+1,tank_name:'榜单坦克'+(i+1),points:120-i,games:1,wins:0,type:'player',nickname:'参赛者'}));
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()==='POST')posts.push(path);
    if(path==='/api/collection/files' && holdLibraryRead)await holdLibraryRead;
    if(path.startsWith('/api/collection/files/') && route.request().method()==='DELETE'){
      const id=path.split('/').pop();deleted.push(id);
      if(id==='1')return route.fulfill({status:409,json:{error:'主坦克正在使用这份策略。'}});
      files.splice(files.findIndex(file=>file.id===id),1);
      return route.fulfill({json:{}});
    }
    if(path==='/api/account/nickname' && route.request().method()==='PATCH'){
      nickname=route.request().postDataJSON().nickname;return route.fulfill({json:{nickname}});
    }
    if(path.startsWith('/api/collection/tanks/') && route.request().method()==='PATCH'){
      assert.deepEqual(route.request().postDataJSON(),{ranked:true});
      for(const tank of tanks)tank.ranked=path.endsWith('/'+tank.id);
      return route.fulfill({json:{id:path.split('/').pop()}});
    }
    const fixtures={
      '/api/me':{user:{id:'crown-test',nickname}},'/api/collection/files':{files},
      '/api/account/inventory':{xp:152,coins:7058,renameCards:0,downloadCredits:0},
      '/api/collection/tanks':{tanks},'/api/historical-strategies':{items:[]},
      '/api/account/settings':{nickname,google:true},'/api/loadout':loadout,'/api/challenges':{match:null},
      '/api/leaderboard':{rows,rankingMode:'trio',rankedRounds:3},'/api/history':{matches:[]},'/api/strategy-drafts':{drafts:[]}
    };
    if(Object.hasOwn(fixtures,path))return route.fulfill({json:fixtures[path]});
    return route.continue();
  });
  async function checkFocus(field){
    const before=await field.boundingBox();await field.focus();
    const css=await field.evaluate(el=>({outline:getComputedStyle(el).outlineStyle,shadow:getComputedStyle(el).boxShadow}));
    assert.equal(css.outline,'none');assert.match(css.shadow,/inset/);
    const after=await field.boundingBox();
    assert.equal(after.width,before.width);assert.equal(after.height,before.height);
  }
  async function viewportFits(){
    const dimensions=await page.evaluate(()=>{
      const el=document.scrollingElement;
      return [el.scrollWidth,el.clientWidth,el.scrollHeight,el.clientHeight];
    });
    assert.equal(dimensions[0],dimensions[1]);assert.equal(dimensions[2],dimensions[3]);
  }
  try{
    await page.goto(origin);
    await page.locator('body.signed-in').waitFor();
    const gauge=page.locator('#crown').getByRole('img',{name:'等级 2，累计 152 经验，本级 72 / 92 经验，7,058 金币'});
    await gauge.waitFor();
    const fill=parseFloat(await gauge.locator('.dial-fill').getAttribute('stroke-dasharray'));
    assert.ok(Math.abs(fill-100*72/92)<0.001);
    await page.goto(origin+'/modes');await gauge.waitFor();
    await page.locator('#launch').click();await page.locator('#art').waitFor();
    const current=page.locator('#crown .load-strategy');
    await current.locator('strong').waitFor();
    assert.equal(await current.locator('strong').innerText(),'苟道流');
    assert.equal(await current.locator('.strategy-style').innerText(),'防守型');
    assert.equal(await current.locator('strong').evaluate(el=>getComputedStyle(el).fontSize),'16px');
    loadout={tank:null,version:null,versions:[]};
    const launch=page.locator('#launch');
    const avatar=page.locator('#profileButton'),tooltip=page.locator('#profileName');
    await page.setViewportSize({width:960,height:650});
    await page.locator('[data-nav=history]').click();
    await avatar.hover();await tooltip.waitFor();
    assert.equal(await avatar.textContent(),'S');
    assert.equal(await tooltip.textContent(),nickname.trim());
    const avatarBox=await avatar.boundingBox(),navBox=await page.locator('[data-nav=history]').boundingBox();
    assert.equal(avatarBox.width,avatarBox.height);
    assert.ok(avatarBox.x-navBox.x-navBox.width>=16 && avatarBox.x+avatarBox.width<=960);
    await page.mouse.move(0,0);
    await page.locator('[data-nav=history]').focus();
    await page.keyboard.press('Tab');await tooltip.waitFor();
    assert.equal(await avatar.getAttribute('aria-label'),'账号设置 · '+nickname.trim());
    await page.keyboard.press('Enter');await page.waitForURL('**/account');
    await page.waitForFunction(()=>document.querySelector('#editNickname input').value.trim().startsWith('scorpion'));
    await page.getByLabel('玩家昵称').fill('小坦克');
    await page.getByRole('button',{name:'保存昵称'}).click();
    await page.getByText('昵称已保存。').waitFor();
    await page.waitForFunction(()=>document.getElementById('crown').shadowRoot.querySelector('#profileButton')?.textContent==='小');
    await page.goto(origin);
    await page.waitForFunction(()=>document.getElementById('crown').shadowRoot?.querySelector('#profileButton')?.textContent==='小');
    assert.equal((await avatar.boundingBox()).width,avatarBox.width);
    for(const [width,height] of [[1024,650],[1280,720],[1440,900],[1920,945]]){
      await page.setViewportSize({width,height});await viewportFits();
      const home=page.locator('#crown #home');
      assert.equal(await home.getByRole('button',{name:/排位|模拟对战/}).count(),0);
      assert.doesNotMatch(await home.innerText(),/王冠大厅|对战模式/);
      const board=page.locator('#crown .board');
      await board.getByText('榜单坦克7',{exact:true}).waitFor();
      const bounds=await board.evaluate(el=>({
        seventh:el.children[5].getBoundingClientRect().bottom,list:el.getBoundingClientRect().bottom,
        personal:el.closest('.standings').querySelector('.personal').getBoundingClientRect().bottom
      }));
      assert.ok(bounds.seventh<=bounds.list+1 && bounds.personal<=height,JSON.stringify(bounds));
      await board.evaluate(el=>{el.scrollTop=el.scrollHeight;});
      assert.ok(await board.evaluate(el=>el.lastElementChild.getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1));
      await board.evaluate(el=>{el.scrollTop=0;});
      await page.locator('#next').click();
      for(const target of ['strategy','tanks','history','leaderboard','setup']){
        await page.locator(target==='setup'?'.setup-link':'[data-nav='+target+']').click();
        const room=page.locator('.room-page:visible');
        assert.match(await room.locator('.room-banner').evaluate(el=>getComputedStyle(el).backgroundImage),/art-(frost|forge|dawn)/);
        const art=await room.locator('.room-banner').boundingBox();
        const content=await room.locator('.room-content').boundingBox();
        assert.ok(art.width<art.height && art.x+art.width<=content.x,target+' needs a portrait panel left of the content');
        assert.ok(Math.abs(art.y-content.y)<=1 && Math.abs(art.height-content.height)<=1,target+' panels must span the same height');
        assert.equal(await launch.textContent(),'返回大厅');
        if(target==='strategy'){
          await page.locator('#fileLibrary .collection-items button').last().waitFor();
          assert.ok(await page.getByRole('button',{name:'新建策略'}).isDisabled());
          const last=page.locator('#fileLibrary .collection-items button').last();
          await last.click();
          assert.equal(await last.getAttribute('aria-pressed'),'true');
          assert.equal(await page.locator('#fileLibrary .collection-editor').getByLabel('名称',{exact:true}).inputValue(),'战术 50');
          for(const input of await page.locator('#fileLibrary form :is(input,select,textarea)').all())await checkFocus(input);
          const editorInfo=page.locator('#fileLibrary .editor-heading small');
          assert.match(await editorInfo.innerText(),/修改者 AI · 模型 v2/);
          await page.locator('#fileLibrary .collection-items button').first().click();
          assert.match(await editorInfo.innerText(),/修改者 本人/);
          await page.locator('#accessTab').click();
          await page.locator('#refreshTools').waitFor();
          assert.equal(await page.locator('#aiHome summary').count(),0);
          await page.locator('#filesTab').click();

        }
        if(target==='tanks'){
          const active=tanks.find(t=>t.ranked),other=tanks.find(t=>!t.ranked);
          await page.getByRole('button',{name:active.name,exact:true}).click();
          assert.ok(await page.getByRole('button',{name:'当前出战坦克'}).isDisabled());
          await page.getByRole('button',{name:other.name,exact:true}).click();
          const editTank=page.locator('.tank-editor'),rename=page.getByRole('dialog',{name:'修改坦克名称'});
          await editTank.getByRole('button',{name:'修改坦克名称'}).click();
          await rename.getByText('持有改名卡 0 张 · 首次命名免费').waitFor();
          const name=rename.getByLabel('新名称');await checkFocus(name);await name.fill('尚未保存的名称');
          await page.keyboard.press('Escape');
          assert.ok(await editTank.getByRole('button',{name:'修改坦克名称'}).evaluate(el=>el===document.activeElement));
          const skin=editTank.getByRole('button',{name:'赤炉之心'});await skin.click();
          await page.getByRole('button',{name:'设为出战坦克'}).click();
          await page.getByRole('button',{name:'当前出战坦克'}).waitFor();
          assert.equal(await skin.getAttribute('aria-pressed'),'true');
          assert.equal(tanks.find(t=>t.ranked).id,other.id);
          await page.locator('#tankLibrary .collection-heading').getByText('刷新').click();
          await page.getByRole('button',{name:'放弃修改并离开'}).click();
        }
        const fits=await page.locator('#appShell>main').evaluate(el=>el.scrollHeight<=el.clientHeight+1);
        assert.ok(fits,target+' must fit the desktop workspace');
        await viewportFits();await launch.click();
        await page.locator('#art').waitFor();assert.equal(await launch.textContent(),'开始游戏');
      }
      await launch.click();await gauge.waitFor();await page.locator('[data-choice=sim]').click();await viewportFits();
      await launch.click();await page.locator('#art').waitFor();
    }
    assert.ok(!posts.includes('/api/challenges')&&!posts.includes('/api/practice'));
    await page.locator('#launch').click();await page.locator('[data-choice=sim]').click();await page.locator('#confirm').click();
    await page.locator('#simulationPlayer #battleLedger').waitFor();
    assert.ok(posts.includes('/api/practice')&&!posts.includes('/api/challenges'));
    await launch.click();
    for(const [width,height] of [[390,844],[844,390]]){
      await page.setViewportSize({width,height});
      assert.equal(await page.locator('#arenaPlayer').isVisible(),false);
      await page.locator('#mobileArenaNav').getByText('坦克',{exact:true}).click();
      const drawer=page.locator('#siteNav');
      await page.locator('#tankPage').waitFor();
      assert.equal(await page.locator('#tankPage .room-icon').isVisible(),false);
      await page.locator('#appMenu').click();
      await drawer.locator('a[href="/"]').click();
    }
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:844});
      await page.goto(origin+'/workbench');
      const list=page.locator('#fileLibrary .collection-items button'),form=page.locator('.file-editor');
      const name=form.getByLabel('名称',{exact:true}),remove=form.getByRole('button',{name:'删除',exact:true});
      const confirm=page.getByRole('dialog'),safe=confirm.getByRole('button',{name:'取消',exact:true});
      async function navigateToSection(key){
        if(width>959)return page.locator('[data-nav='+key+']').click();
        await page.locator('#appMenu').click();
        await page.locator('#siteNav a[href="'+(key==='strategy'?'/workbench':'/tanks')+'"]').click();
      }
      await list.first().waitFor();
      const item=files[0];
      await remove.click();assert.equal(await confirm.locator('h2').innerText(),'删除「'+item.name+'」？');
      assert.ok(await safe.evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Escape');await confirm.waitFor({state:'hidden'});
      assert.ok(await remove.evaluate(el=>el===document.activeElement));
      const count=deleted.length;
      await remove.click();await safe.click();assert.equal(deleted.length,count);
      await remove.click();await confirm.getByText('删除策略').click();
      await form.getByRole('alert').getByText('主坦克正在使用这份策略。').waitFor();
      assert.equal(deleted.length,count+1);
      await list.last().click();await remove.click();
      let release;
      holdLibraryRead=new Promise(resolve=>{release=resolve;});
      try{
        const refreshing=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/collection/files' && req.method()==='GET');
        await confirm.getByText('删除策略').click();await refreshing;
        assert.ok(await form.isVisible());assert.ok(await list.first().isVisible());
      }finally{holdLibraryRead=null;release();}
      await page.locator('#fileLibrary .collection-feedback').getByText('已删除。').waitFor();
      assert.equal(deleted.length,count+2);
      const picker=form.getByLabel('选择 JSON 文件'),content=form.getByLabel('策略内容');
      const valid=JSON.stringify(EXAMPLE);
      await picker.setInputFiles({name:'ok.json',mimeType:'application/json',buffer:Buffer.from(valid)});
      await form.getByText('ok.json',{exact:true}).waitFor();assert.equal(await content.inputValue(),valid);
      await picker.setInputFiles([]);assert.equal(await content.inputValue(),valid);
      await picker.setInputFiles({name:'large.json',mimeType:'application/json',buffer:Buffer.alloc(32769)});
      await form.getByRole('alert').getByText(/32 KiB/).waitFor();assert.equal(await content.inputValue(),valid);
      await picker.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{')});
      await form.getByRole('alert').getByText(/有效的 JSON/).waitFor();
      await form.getByRole('button',{name:'保存'}).click();
      await form.getByRole('alert').getByText(/有效的 JSON/).waitFor();
      await name.fill('临时名称');await navigateToSection('tanks');
      const keep=confirm.getByRole('button',{name:'继续编辑'}),discard=confirm.getByRole('button',{name:'放弃修改并离开'});
      assert.ok(await keep.evaluate(el=>el===document.activeElement));
      const fill=el=>getComputedStyle(el).backgroundColor;
      const before=await discard.evaluate(fill);
      await discard.hover();
      await discard.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
      assert.equal(await discard.evaluate(fill),before);
      assert.notEqual(await keep.evaluate(fill),before);
      await keep.click();assert.equal(await name.inputValue(),'临时名称');
      if(width<=959)await page.keyboard.press('Escape');
      await navigateToSection('tanks');await confirm.getByText('放弃修改并离开').click();
      await page.locator('.tank-editor').waitFor();item.name='其他会话更新 '+width;
      await navigateToSection('strategy');await page.waitForFunction(expected=>document.querySelector('.file-editor input')?.value===expected,item.name);
      await list.last().click();await page.locator('#accessTab').click();
      await navigateToSection('tanks');await navigateToSection('strategy');
      await page.waitForFunction(expected=>document.querySelector('.file-editor input')?.value===expected,item.name);
      assert.equal(await name.inputValue(),item.name);assert.equal(await page.locator('#filesTab').getAttribute('aria-selected'),'true');
    }
    await page.route('**/api/personal-keys',route=>route.fulfill({json:{canIssue:true,keys:[]}}));
    await page.locator('#accessTab').click();
    await page.getByText('暂无个人 API 密钥。').waitFor();
    assert.equal(await page.locator('#toolList button').count(),0);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await context.close();
  }
}
