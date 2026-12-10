import assert from 'node:assert/strict';

// A burst limit can arrive from the reverse proxy as an HTML page, so the arena
// must recognise the status even when the body is not JSON. It then has to stop
// offering launches until the wait expires instead of asking for a confirmation
// of a launch the server never accepted. The whole arena state is stubbed here,
// so this stays a client-only check and does not spend the shared login budget.
const user={id:'11111111-1111-1111-1111-111111111111',nickname:'限流测试'};
const loadout={tank:{id:'tank-1',name:'限流测试'},version:{id:'version-1',digest:'abcdef1234567890'},versions:[]};

export async function testRankedThrottle(browser,origin) {
  for(const body of ['json','html']) {
    const context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try {
      let throttled=false,posts=0;
      await page.route('**/api/**',route=>{
        const path=new URL(route.request().url()).pathname;
        if(path==='/api/announcement')return route.fulfill({json:{open:true,announcement:''}});
        const method=route.request().method();
        if(path==='/api/personal-keys') return route.fulfill({json:{canIssue:true,keys:[{first_used_at:'2026-12-01T00:00:00Z'}]}});
      if(path==='/api/me') return route.fulfill({json:{user,dev:false}});
        if(path==='/api/loadout') return route.fulfill({json:loadout});
        if(path==='/api/history') return route.fulfill({json:{matches:[]}});
        if(path==='/api/history/stats') return route.fulfill({json:{totals:{games:0,wins:0,draws:0,losses:0},months:[]}});
        if(path==='/api/leaderboard') return route.fulfill({json:{rows:[],rankingMode:'trio',rankedRounds:3,activeSeason:'s',seasons:[],standing:null}});
        if(path==='/api/challenges'&&method==='GET') return route.fulfill({json:{match:null,season:'s'}});
        if(path==='/api/challenges'&&method==='POST') {
          posts++;
          if(!throttled) return route.fulfill({status:409,json:{error:'本轮测试暂不创建比赛。'}});
          // Only the last request may be throttled, otherwise the retries below
          // would keep resetting the same state and hide a missing guard.
          return body==='json'
            ? route.fulfill({status:429,headers:{'Retry-After':'2'},json:{error:'请求过于频繁，请稍后重试。'}})
            : route.fulfill({status:429,headers:{'Retry-After':'2','Content-Type':'text/html'},
              body:'<html><body><h1>429 Too Many Requests</h1></body></html>'});
        }
        return route.fulfill({json:{}});
      });
      await page.goto(origin+'/battle');
      await page.waitForFunction(()=>!document.getElementById('queue').disabled);
      await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
      await page.locator('#queueStatus').getByText('本轮测试暂不创建比赛。',{exact:true}).waitFor();
      // A business refusal must not arm a countdown.
      assert.equal(await page.locator('#queue').isDisabled(),false);
      assert.equal((await page.locator('#queue').textContent()).trim(),'重试排位');
      const feedback=await page.locator('#queueStatus').boundingBox();
      assert.ok(feedback.y+feedback.height<=page.viewportSize().height);
      assert.equal(posts,1);
      throttled=true;
      await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
      await page.waitForFunction(()=>/请等 \d+ 秒/.test(document.getElementById('queue').textContent));
      assert.ok(await page.locator('#queue').isDisabled());
      assert.match(await page.locator('#queueStatus').textContent(),/请求过于频繁/);
      // A burst limit rejects before any match exists, so the misleading
      // confirmation prompt must never appear.
      assert.notEqual((await page.locator('#queue').textContent()).trim(),'确认上次排位');
      await page.locator('#queue').evaluate(button=>button.click());
      await page.waitForTimeout(300);
      assert.equal(posts,2,'a throttled click must stop sending requests');
      // The countdown releases the button on its own once the wait expires.
      await page.waitForFunction(()=>!document.getElementById('queue').disabled,{timeout:15000});
      assert.equal((await page.locator('#queue').textContent()).trim(),'开始排位');
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
}
