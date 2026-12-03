import assert from 'node:assert/strict';

export async function testRankedReadRecovery(browser,origin,cookie) {
  for(const path of ['/api/me','/api/loadout','/api/challenges']) {
    const context=await browser.newContext({viewport:{width:390,height:663}});
    const [name,value]=cookie.split('=');
    await context.addCookies([{name,value,url:origin}]);
    const page=await context.newPage();
    await page.route('**/api/personal-keys',route=>route.fulfill({json:{canIssue:true,keys:[{first_used_at:'2026-12-01T00:00:00Z'}]}}));
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try {
      let failed=true,posts=0;
      if(path!=='/api/challenges') await page.route('**/api/challenges',route=>route.fulfill({json:{match:null}}));
      await page.route('**'+path,route=>{
        if(route.request().method()==='POST') {
          posts++;
          return route.fulfill({status:409,json:{error:'本轮测试暂不创建比赛。'}});
        }
        if(failed) return route.fulfill({status:503,json:{error:'测试读取失败'}});
        if(path==='/api/challenges') return route.fulfill({json:{match:null}});
        return route.continue();
      });
      await page.goto(origin+'/battle');
      const retry=page.locator(path==='/api/me'?'#retryLogin':'#retryArena');
      await retry.waitFor();
      const feedback=path==='/api/me'?'#accountFeedback':'#queueStatus';
      assert.match(await page.locator(feedback).textContent(),/读取.*失败|测试读取失败/);
      assert.ok(await page.locator('#queue').isDisabled());
      failed=false;
      await retry.click();
      await page.waitForFunction(()=>!document.getElementById('queue').disabled);
      await page.locator('#retryArena').waitFor({state:'hidden'});
      if(path==='/api/challenges') {
        await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
        await page.locator('#queueStatus').getByText('本轮测试暂不创建比赛。',{exact:true}).waitFor();
        assert.equal(posts,1);
      }
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
}
