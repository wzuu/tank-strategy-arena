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
    let saves=0,formal=0;
    await page.route('**/api/polar/state',r=>r.fulfill({json:account}));
    await page.route('**/api/polar/pages/1',r=>{
      const body=r.request().postDataJSON();assert.equal(body.version,1);
      Object.assign(pages[0],{name:body.name,nodes:body.nodes,version:2});saves++;
      return r.fulfill({json:pages[0]});
    });
    page.on('request',r=>{if(r.url().endsWith('/api/polar/matches')&&r.method()==='POST')formal++;});
    await page.goto(origin+'/modes');await page.locator('[data-choice=polar]').click();await page.locator('#confirm').click();
    const app=page.locator('#polarApp');await app.getByRole('button',{name:'天赋页',exact:true}).click();
    assert.equal(await app.locator('.node').count(),39);
    await app.getByRole('button',{name:'普通弹速 0/3'}).click();
    await app.getByLabel('增加一点').click();
    assert.ok(await app.getByLabel('增加一点').isDisabled());
    assert.match(await app.locator('.side .rule').textContent(),/点数已用完/);
    await app.getByRole('button',{name:'保存当前页'}).click();
    await app.getByText('已保存「天赋页 1」。').waitFor();
    assert.deepEqual(pages[0].nodes,{fire1:1});assert.equal(saves,1);
    await app.getByRole('button',{name:'商城',exact:true}).click();
    assert.equal(await app.locator('.product canvas').count(),10);assert.equal(await app.locator('.product button:disabled').count(),10);
    account.level=30;account.xp=7192;pages[0].name='冰原突击';pages[0].nodes={};
    for(const [tree,ranks] of [['fire',[2,3,1,2,1,2,1,2,2,1,2,1,1]],['body',[3,1,1,2,1,0,0,1]]]){
      ranks.forEach((rank,i)=>{if(rank)pages[0].nodes[tree+(i+1)]=rank;});
    }
    await page.reload();await app.getByRole('button',{name:'天赋页',exact:true}).click();
    assert.deepEqual(await app.locator('.tcount').allTextContents(),['21','9','0']);
    await app.getByRole('button',{name:'双联齐射 1/1'}).click();
    assert.ok(await app.getByLabel('减少一点').isEnabled());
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
