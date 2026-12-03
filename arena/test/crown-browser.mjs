import assert from 'node:assert/strict';

export async function testCrown(browser,origin){
  const context=await browser.newContext();
  const page=await context.newPage(),posts=[];
  const files=Array.from({length:50},(_,i)=>({id:String(i+1),name:'战术 '+(i+1),style:'均衡型',compatible:true,modified_at:'2026-12-02T06:35:00Z',editor_kind:i?'ai':'player',editor_model:i?'模型 v2':null,targeting:'最近存活敌方',strategy:{}}));
  let nickname=' scorpion Purple With A Long Nickname ';
  const rows=Array.from({length:12},(_,i)=>({rank:i+1,tank_name:'榜单坦克'+(i+1),points:120-i,games:1,wins:0,type:'player',nickname:'参赛者'}));
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()==='POST')posts.push(path);
    const fixtures={
      '/api/me':{user:{id:'crown-test',nickname}},'/api/collection/files':{files},
      '/api/collection/tanks':{tanks:[{id:'one',name:'主坦克',ranked:true},{id:'two',name:'备用坦克',ranked:false}]},'/api/historical-strategies':{items:[]},
      '/api/loadout':{tank:null,version:null,versions:[]},'/api/challenges':{match:null},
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
    nickname='小坦克';await page.goto(origin);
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
          const ranked=page.getByRole('checkbox',{name:'设为出战坦克'});
          await page.getByRole('button',{name:'主坦克',exact:true}).click();
          assert.ok(await ranked.isChecked() && await ranked.isDisabled());
          const muted=await ranked.evaluate(el=>getComputedStyle(el).backgroundColor);
          await page.getByRole('button',{name:'备用坦克',exact:true}).click();
          const name=page.locator('.tank-editor').getByLabel('名称');
          await checkFocus(name);
          await page.keyboard.press('Tab');
          await checkFocus(page.locator('.tank-editor select'));
          await ranked.locator('..').click();
          assert.ok(await ranked.isChecked());
          assert.notEqual(await ranked.evaluate(el=>getComputedStyle(el).backgroundColor),muted);
          await ranked.press('Space');
          assert.ok(!await ranked.isChecked());
          await page.locator('.tank-editor').getByText('取消',{exact:true}).click();
        }
        const fits=await page.locator('#appShell>main').evaluate(el=>el.scrollHeight<=el.clientHeight+1);
        assert.ok(fits,target+' must fit the desktop workspace');
        await viewportFits();await launch.click();
        await page.locator('#art').waitFor();assert.equal(await launch.textContent(),'开始游戏');
      }
      await launch.click();await page.locator('[data-choice=sim]').click();await viewportFits();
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
      await page.locator('#appMenu').click();
      const drawer=page.locator('#siteNav');
      await drawer.locator('a[href="/tanks"]').click();
      await page.locator('#tankPage').waitFor();
      assert.equal(await page.locator('#tankPage .room-icon').isVisible(),false);
      await page.locator('#appMenu').click();
      await drawer.locator('a[href="/"]').click();
    }
  }finally{await context.close();}
}
