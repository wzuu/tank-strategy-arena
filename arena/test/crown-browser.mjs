import assert from 'node:assert/strict';

export async function testCrown(browser,origin){
  const context=await browser.newContext();
  const page=await context.newPage(),posts=[];
  const files=Array.from({length:50},(_,i)=>({id:String(i+1),name:'战术 '+(i+1),style:'均衡型',compatible:true,targeting:'最近存活敌方',strategy:{}}));
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()==='POST')posts.push(path);
    const fixtures={
      '/api/me':{user:{id:'crown-test',nickname:'大厅玩家'}},'/api/collection/files':{files},
      '/api/collection/tanks':{tanks:[]},'/api/historical-strategies':{items:[]},
      '/api/loadout':{tank:null,version:null,versions:[]},'/api/challenges':{match:null},
      '/api/history':{matches:[]},'/api/strategy-drafts':{drafts:[]}
    };
    if(Object.hasOwn(fixtures,path))return route.fulfill({json:fixtures[path]});
    return route.continue();
  });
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
    for(const [width,height] of [[1280,800],[1440,900],[1920,945]]){
      await page.setViewportSize({width,height});await viewportFits();
      await page.locator('#next').click();
      for(const target of ['strategy','tanks','history','leaderboard']){
        await page.locator('[data-nav='+target+']').click();
        assert.equal(await launch.textContent(),'返回大厅');
        if(target==='strategy'){
          const actions=page.locator('#fileLibrary .action-group button');
          await actions.first().hover();
          await page.waitForFunction(()=>getComputedStyle(document.querySelector('#fileLibrary button:hover')).backgroundColor==='rgb(36, 72, 82)');
          const [add,refresh]=await actions.evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect().toJSON()));
          assert.ok(refresh.x-add.right>=8);
          const scroller=await page.locator('#appShell>main').evaluate(el=>[el.scrollHeight>el.clientHeight,getComputedStyle(el).scrollbarWidth]);
          assert.deepEqual(scroller,[true,'thin']);
          await page.locator('#fileLibrary article button').last().focus();
          assert.equal(await page.evaluate(()=>document.activeElement.textContent),'【均衡型】战术 50');
          await page.keyboard.press('Enter');
          await page.locator('#collectionDialog:modal').getByLabel('名称',{exact:true}).waitFor();
          assert.equal(await page.locator('#collectionDialog').getByRole('button',{name:/历史版本|模拟一局|校验策略/}).count(),0);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(()=>document.activeElement.textContent),'【均衡型】战术 50');
        }
        await viewportFits();await launch.click();
        await page.locator('#art').waitFor();assert.equal(await launch.textContent(),'开始游戏');
      }
      await launch.click();await page.locator('[data-choice=sim]').click();await viewportFits();
      await launch.click();await page.locator('#art').waitFor();
    }
    assert.ok(!posts.includes('/api/challenges')&&!posts.includes('/api/practice'));
    await page.locator('#launch').click();await page.locator('[data-choice=sim]').click();await page.locator('#confirm').click();
    await page.locator('#simulationPlayer #round:enabled').waitFor();
    assert.ok(posts.includes('/api/practice')&&!posts.includes('/api/challenges'));
    await launch.click();
    for(const [width,height] of [[390,844],[844,390]]){
      await page.setViewportSize({width,height});
      assert.equal(await page.locator('#arenaPlayer').isVisible(),false);
      await page.locator('#appMenu').click();
      const drawer=page.locator('#siteNav');
      await drawer.locator('a[href="/tanks"]').click();
      await page.locator('#tankPage').waitFor();
      await page.locator('#appMenu').click();
      await drawer.locator('a[href="/"]').click();
    }
  }finally{await context.close();}
}
