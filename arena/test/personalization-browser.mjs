import assert from 'node:assert/strict';
import {navigateTo} from './arena-navigation-browser.mjs';

export async function testPersonalizationBrowser(browser,origin,{token,all,ranked,practice}) {
  const context=await browser.newContext({viewport:{width:390,height:663}});
  await context.addCookies([{name:'arena_session',value:token,url:origin,httpOnly:true}]);
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const select=(kind,color)=>page.locator('#'+kind+'Color').evaluate((input,value)=>{
    input.value=value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  },color);
  try {
    await page.goto(origin+'/workbench');
    await page.locator('#colorPanel').waitFor();
    await page.locator('#colorPanel').evaluate(el=>{el.open=true;});
    assert.equal(await page.locator('#tankColor').inputValue(),'#223344');
    await select('tank','#129a44');await select('bullet','#fd7c32');
    const preview=()=>page.locator('#colorPreview').evaluate(c=>{
      const pixels=c.getContext('2d');
      return [[50,32],[130,32]].map(([x,y])=>Array.from(pixels.getImageData(x,y,1,1).data).slice(0,3));
    });
    assert.deepEqual(await preview(),[[18,154,68],[253,124,50]]);
    await page.locator('#saveColors').click();
    await page.locator('#colorFeedback').getByText(/已保存/).waitFor();
    await page.reload();
    await page.locator('#colorPanel').waitFor();
    await page.locator('#colorPanel').evaluate(el=>{el.open=true;});
    assert.deepEqual(await preview(),[[18,154,68],[253,124,50]]);
    assert.equal(await page.locator('#versionList > details').count(),5);
    assert.equal(await page.locator('#guideBatch,#guideRank').count(),0);
    await navigateTo(page,'/history');
    await page.locator('#historyStats').evaluate(el=>{el.open=true;});
    const totals=async(label,data)=>{
      await page.locator('#statsTotals').getByText(label+' · 共 '+data.games+' 场　'+data.wins+' 胜 / '+data.draws+' 平 / '+data.losses+' 负').waitFor();
    };
    await totals('全部',all.totals);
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
    await page.locator('#history article').first().getByRole('button',{name:'回放'}).click();
    await page.locator('#historyPlayer #replayControls').waitFor();
    assert.equal(await page.locator('#battleNames .tk').first().evaluate(icon=>icon.style.color),'rgb(11, 169, 135)');
    assert.equal(await page.locator('#team0').evaluate(name=>name.parentElement.style.borderColor),'rgb(11, 169, 135)');
    await page.route('**/api/history/stats?type=ranked',r=>r.fulfill({status:503,json:{error:'统计暂时不可用'}}),{times:1});
    await page.locator('#historyFilters [data-type=ranked]').click();
    await page.locator('#statsRetry').waitFor();
    assert.equal(await page.locator('#statsData').isVisible(),false);
    await page.locator('#statsRetry').click();
    await totals('排位',ranked.totals);
    await page.locator('#statsDetails summary').click();
    assert.deepEqual(await page.locator('#statsMonths tr').first().locator('th,td').allTextContents(),['2020-10','30','10','10','10']);
    await page.route('**/api/history/stats?type=practice',r=>r.fulfill({json:{totals:{games:0,wins:0,draws:0,losses:0},months:[]}}),{times:1});
    await page.locator('#historyFilters [data-type=practice]').click();
    await page.locator('#statsStatus').getByText('当前筛选没有已完成的对战。').waitFor();
    assert.equal(await page.locator('#statsData').isVisible(),false);
    await context.clearCookies();
    await page.goto(origin+'/workbench');
    // Signed-out visitors see the login screen first; sign in there.
    const login=async()=>{
      await page.getByRole('button',{name:'测试账号 A',exact:true}).click();
      await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
      await page.locator('#colorPanel').waitFor();
      await page.locator('#colorPanel').evaluate(el=>{el.open=true;});
    };
    await login();
    await select('tank','#185a7e');await select('bullet','#ffba43');
    await page.locator('#saveColors').click();
    await page.locator('#colorFeedback').getByText(/已保存/).waitFor();
    await page.setViewportSize({width:390,height:663});
    await page.locator('#appAvatar').click();
    await page.locator('#accountLogout').click();
    await page.locator('#loginPage').waitFor();
    await login();
    assert.equal(await page.locator('#tankColor').inputValue(),'#185a7e');
    assert.equal(await page.locator('#bulletColor').inputValue(),'#ffba43');
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
