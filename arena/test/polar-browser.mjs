import assert from 'node:assert/strict';

// Fixed account snapshots let both the first visit and the approved max-level
// layout run in one Chromium context without modifying a ranked fixture account.
export async function testPolarDesktop(browser,origin,cookie){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}});
  try{
    const [name,value]=cookie.split('=');await ctx.addCookies([{name,value,url:origin}]);
    const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    const pages=[1,2,3].map(id=>({id,name:'天赋页 '+id,nodes:{},version:1}));
    const account={level:1,xp:0,coins:0,ownedSkins:[],tankSkins:{},pages,config:{pageId:1}};
    const inventory=await (await page.request.get(origin+'/api/account/inventory')).json();
    await page.route('**/api/account/inventory',r=>r.fulfill({json:{...inventory,
      coins:account.coins,xp:account.xp,ownedSkins:account.ownedSkins,pageIds:account.pages.map(p=>p.id)}}));
    let saves=0,formal=0,selection;
    await page.route('**/api/polar/collection/tanks',r=>r.fulfill({json:{tanks:[{id:'fixture',name:'冰原巡哨',valid:true,skin:'frost'}]}}));
    await page.route('**/api/polar/config',r=>{selection=r.request().postDataJSON();account.config={...selection,valid:true};return r.fulfill({json:account.config});});
    await page.route('**/api/polar/state',r=>r.fulfill({json:account}));
    await page.route('**/api/polar/pages/1',r=>{
      const body=r.request().postDataJSON();assert.equal(body.version,1);
      Object.assign(pages[0],{name:body.name,nodes:body.nodes,version:2});saves++;
      return r.fulfill({json:pages[0]});
    });
    page.on('request',r=>{if(r.url().endsWith('/api/polar/matches')&&r.method()==='POST')formal++;});
    await page.goto(origin+'/modes');await page.locator('[data-choice=polar]').click();await page.locator('#confirm').click();
    const app=page.locator('#polarApp'),nav=page.locator('#crown .command-nav');
    const tank=app.getByRole('combobox',{name:'大乱斗坦克',exact:true});await tank.waitFor();assert.equal(await tank.inputValue(),'fixture');assert.equal(await app.locator('form select').count(),2);
    await app.getByRole('combobox',{name:'天赋页',exact:true}).selectOption('2');await app.getByRole('button',{name:'保存配置'}).click();
    await app.getByText('出战配置已保存。').waitFor();assert.deepEqual(selection,{tankId:'fixture',pageId:2,passive:true,desktopWidth:1440});
    await nav.getByRole('link',{name:'天赋',exact:true}).click();await app.getByRole('button',{name:'01',exact:true}).click();
    await app.getByRole('img',{name:'等级 1，累计 0 经验，本级 0 / 80 经验，0 金币'}).waitFor();
    assert.equal(await app.locator('.node').count(),39);
    await app.locator('[data-node=fire13]').hover();
    await app.getByRole('tooltip').getByText(/极地战线 · 转火整备/).waitFor();
    await app.getByRole('button',{name:'普通弹速 0/3'}).click();
    const speed=app.locator('[data-node=fire1]');
    await speed.click();
    assert.match(await app.getByRole('status').textContent(),/点数已用完/);
    await speed.click({button:'right'});assert.equal(await speed.getAttribute('aria-label'),'普通弹速 0/3');
    await speed.click({button:'right'});assert.match(await app.getByRole('status').textContent(),/尚未投入/);
    await app.locator('[data-node=fire13]').click();assert.match(await app.getByRole('status').textContent(),/需 20 点/);
    await speed.click();
    const pageName=app.getByLabel('第 01 页名称');
    await pageName.fill('𠮷'.repeat(16));await app.getByRole('button',{name:'保存当前页'}).click();
    assert.equal(saves,0);assert.match(await app.getByRole('status').textContent(),/最多 15/);
    await pageName.fill('𠮷'.repeat(15));
    await app.getByRole('button',{name:'保存当前页'}).click();
    await app.getByText('已保存「'+'𠮷'.repeat(15)+'」。').waitFor();
    assert.deepEqual(pages[0].nodes,{fire1:1});assert.equal(saves,1);
    await nav.getByRole('link',{name:'商城'}).click();
    await app.locator('.product').first().waitFor();assert.equal(await app.locator('.product').count(),13);
    assert.equal(await app.locator('.product h3').first().innerText(),'额外天赋页');
    assert.equal(await app.locator('.product canvas').count(),10);assert.equal(await app.locator('.product button:disabled').count(),13);
    for(const [width,height] of [[1920,945],[1280,720]]){
      await page.setViewportSize({width,height});
      const sizes=await app.locator('.shop-grid').evaluate(list=>{
        const main=document.querySelector('#appShell>main'),doc=document.scrollingElement;
        list.scrollTop=list.scrollHeight;
        return {catalog:list.scrollTop,page:doc.scrollHeight-doc.clientHeight,main:main.scrollHeight-main.clientHeight,nav:main.scrollTop};
      });
      assert.ok(sizes.catalog>0,JSON.stringify(sizes));assert.equal(sizes.page,0);assert.equal(sizes.main,0);assert.equal(sizes.nav,0);
    }
    account.coins=6300;
    await page.route('**/api/polar/shop',r=>{
      const {skinId}=r.request().postDataJSON();
      account.coins-=6300;account.ownedSkins.push(skinId);return r.fulfill({json:account});
    });
    await page.reload();const last=app.locator('.product').last(),item=await last.getAttribute('data-product');
    const purchase=last.getByRole('button',{name:/购买/});await purchase.focus();await purchase.scrollIntoViewIfNeeded();
    assert.equal(await app.locator('.progress-coins strong').innerText(),'6,300');
    const oldTop=await app.locator('.shop-grid').evaluate(e=>e.scrollTop);
    await purchase.click();await page.getByRole('dialog').getByRole('button',{name:'确认购买'}).click();
    await app.getByText('购买成功，余额 0 金币。').waitFor();
    assert.equal(await app.locator('.progress-coins strong').innerText(),'0');
    const position=await app.locator('.shop-grid').evaluate(e=>[e.scrollTop,e.getRootNode().activeElement.closest('[data-product]')?.dataset.product]);
    assert.deepEqual(position,[oldTop,item]);
    await nav.getByRole('link',{name:'策略',exact:true}).click();await page.waitForURL('**/workbench?mode=polar');
    await nav.getByRole('link',{name:'坦克',exact:true}).click();await page.waitForURL('**/tanks?mode=polar');
    account.level=30;account.xp=7192;pages[0].name='冰原突击';pages[0].nodes={};
    for(const [tree,ranks] of [['fire',[2,3,1,2,1,2,1,2,2,1,2,1,1]],['body',[3,1,1,2,1,0,0,1]]]){
      ranks.forEach((rank,i)=>{if(rank)pages[0].nodes[tree+(i+1)]=rank;});
    }
    pages.push(...Array.from({length:7},(_,i)=>({id:i+4,name:'前线编组 '+(i+4),nodes:{},version:1})));
    await nav.getByRole('link',{name:'天赋',exact:true}).click();await app.getByRole('button',{name:'01',exact:true}).click();
    const full=app.locator('.account-progress');
    assert.match(await full.getAttribute('aria-label'),/等级 30.*已满级/);
    assert.equal(await full.locator('.dial-fill').getAttribute('stroke-dasharray'),'100 100');
    assert.deepEqual(await app.locator('.tcount').allTextContents(),['21','9','0']);
    assert.deepEqual(await app.locator('.pages button').allTextContents(),Array.from({length:10},(_,i)=>String(i+1).padStart(2,'0')));
    for(const [width,height] of [[1366,768],[1920,1080]]){
      await page.setViewportSize({width,height});await app.locator('[data-node=tactic13]').hover();
      const tip=app.getByRole('tooltip');await tip.waitFor();assert.match(await tip.innerText(),/战地储备.*当前效果.*下一级.*需 20 点/s);
      const box=await tip.boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height);
      const layout=await app.locator('.talent-actions').evaluate(e=>({bottom:e.getBoundingClientRect().bottom,
        main:document.querySelector('#appShell>main').scrollHeight-document.querySelector('#appShell>main').clientHeight,
        doc:document.scrollingElement.scrollHeight-document.scrollingElement.clientHeight}));
      assert.ok(layout.bottom<=height && layout.main===0 && layout.doc===0,JSON.stringify(layout));
    }
    await app.getByRole('button',{name:'普通弹速 2/3'}).click({button:'right'});
    assert.match(await app.getByRole('status').textContent(),/第 6 层需要/);
    assert.equal(await app.locator('[data-node=fire1]').getAttribute('aria-label'),'普通弹速 2/3');
    await app.getByRole('button',{name:'双联齐射 1/1'}).click({button:'right'});
    assert.equal(await app.locator('[data-node=fire13]').getAttribute('aria-label'),'双联齐射 0/1');
    await page.setViewportSize({width:390,height:844});await page.locator('#polarMobile').waitFor();
    assert.equal(await page.getByRole('button',{name:'开始匹配',exact:true}).count(),0);
    assert.equal(formal,0);
    await page.setViewportSize({width:1440,height:900});
    let unread=true,claims=0;
    await page.route('**/api/polar/offline',r=>{
      if(r.request().method()==='GET')return r.fulfill({json:{unread}});
      claims++;unread=false;return r.fulfill({json:{games:2,coins:95,xp:96}});
    });
    await page.goto(origin+'/');await page.getByText('离线参赛 2 场 · 获得 95 金币、96 经验').waitFor();
    const checked=page.waitForResponse(r=>r.url().endsWith('/api/polar/offline'));
    await page.reload();await checked;assert.equal(claims,1);
    assert.equal(await page.getByText('离线参赛 2 场 · 获得 95 金币、96 经验').count(),0);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
}
