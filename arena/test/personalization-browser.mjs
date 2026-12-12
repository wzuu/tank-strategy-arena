import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {navigateTo,signIn} from './arena-navigation-browser.mjs';

export async function testPersonalizationBrowser(browser,origin,{token,ranked,practice}) {
  const context=await browser.newContext({viewport:{width:390,height:663}});
  await context.addCookies([{name:'arena_session',value:token,url:origin,httpOnly:true}]);
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.goto(origin+'/workbench');
    await navigateTo(page,'/tanks');
    const tank=page.locator('#tankLibrary .collection-items button').first();
    await tank.click();
    await page.locator('#appShell .collection-editor [data-skin=frost]').click();
    await page.locator('#appShell .collection-editor').getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('#tankLibrary .collection-items').getByAltText('霜境前哨').first().waitFor();
    await page.reload();await tank.click();assert.equal(await page.locator('#tankLibrary .skin-cards [aria-pressed=true]').getAttribute('data-skin'),'frost');
    await page.keyboard.press('Escape');
    await navigateTo(page,'/workbench');
    assert.equal(await page.locator('#versionList').count(),0);
    await navigateTo(page,'/history');
    assert.equal(await page.locator('#historyFilters [data-type=all]').count(),0);
    assert.equal(await page.locator('#historyFilters [aria-pressed=true]').textContent(),'排位');
    await page.locator('#historyOverview').getByText(ranked.totals.games+' 总场',{exact:false}).waitFor();
    await page.locator('#historyStatsTab').click();
    const totals=async(label,data)=>{
      await page.locator('#statsTotals').getByText(label+' · 共 '+data.games+' 场　'+data.wins+' 胜 / '+data.draws+' 平 / '+data.losses+' 负').waitFor();
    };
    await totals('排位',ranked.totals);
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.waitForFunction(()=>{
        const canvas=document.getElementById('trendChart');
        return canvas.clientWidth>240 && canvas.width>=canvas.clientWidth;
      });
    }
    await page.locator('#historyFilters [data-type=practice]').click();
    await totals('练习',practice);
    await page.locator('#historyListTab').click();
    await chooseRecord(page);
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    await page.locator('#historyPlayer #videoEntry').waitFor();
    assert.equal(await page.locator('#battleNames .tk').first().evaluate(icon=>icon.style.color),'rgb(11, 169, 135)');
    assert.equal(await page.locator('#team0').evaluate(name=>name.parentElement.style.borderColor),'rgb(11, 169, 135)');
    await page.locator('#backToRecords').click();
    await page.locator('#historyStatsTab').click();
    const statsFor=type=>url=>url.pathname==='/api/history/stats' && url.searchParams.get('type')===type;
    await page.route(statsFor('ranked'),r=>r.fulfill({status:503,json:{error:'统计暂时不可用'}}),{times:1});
    await page.locator('#historyFilters [data-type=ranked]').click();
    await page.locator('#statsRetry').waitFor();
    assert.equal(await page.locator('#statsData').isVisible(),false);
    await page.locator('#statsRetry').click();
    await totals('排位',ranked.totals);
    assert.deepEqual(await page.locator('#statsMonths tr').first().locator('th,td').allTextContents(),['2020-10','30','10','10','10']);
    await page.route(statsFor('practice'),r=>r.fulfill({json:{totals:{games:0,wins:0,draws:0,losses:0},months:[]}}),{times:1});
    await page.locator('#historyFilters [data-type=practice]').click();
    await page.locator('#statsStatus').getByText('当前筛选没有已完成的对战。').waitFor();
    assert.equal(await page.locator('#statsData').isVisible(),false);
    await context.clearCookies();
    await page.goto(origin+'/workbench');
    // Signed-out visitors see the login screen first; sign in there.
    const login=async()=>{
      await signIn(page,'a');
      await navigateTo(page,'/tanks');
      await page.locator('#tankLibrary .collection-items button').first().click();
    };
    await login();
    await page.locator('#appShell .collection-editor [data-skin=forge]').click();
    await page.locator('#appShell .collection-editor').getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('#tankLibrary .collection-items').getByAltText('赤炉之心').first().waitFor();
    await page.setViewportSize({width:390,height:663});
    await page.locator('#appAvatar').click();
    assert.equal(new URL(page.url()).pathname,'/account');
    assert.deepEqual(await page.locator('#accountTabs button').allTextContents(),['用户设置','修改密码','对战设置']);
    await page.getByRole('tab',{name:'对战设置',exact:true}).click();
    await page.locator('#defaultSpeed').selectOption('2');
    await page.locator('#saveBattleSettings').click();
    await page.reload();await page.locator('#loginMethods').filter({hasText:'登录方式'}).waitFor();
    await page.getByRole('tab',{name:'对战设置',exact:true}).click();
    assert.equal(await page.locator('#defaultSpeed').inputValue(),'2');
    await page.locator('#accountLogout').click();
    await page.locator('#loginPage').waitFor();
    await login();
    assert.equal(await page.locator('#tankLibrary .skin-cards [aria-pressed=true]').getAttribute('data-skin'),'forge');
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
