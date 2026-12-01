import assert from 'node:assert/strict';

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
    assert.deepEqual(await preview(),[[18,154,68],[253,124,50]]);
    assert.equal(await page.locator('#versionList > details').count(),5);
    assert.equal(await page.locator('#guideBatch,#guideRank').count(),0);
    await page.locator('nav a[href="/history"]').click();
    const totals=async(label,data)=>{
      await page.locator('#statsTotals').getByText(label+' · 共 '+data.games+' 场　'+data.wins+' 胜 / '+data.draws+' 平 / '+data.losses+' 负').waitFor();
    };
    await totals('全部',all.totals);
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.ok(await page.locator('#trendChart').evaluate(c=>c.clientWidth>240 && c.width>=c.clientWidth));
    }
    await page.locator('#historyFilters [data-type=practice]').click();
    await totals('练习',practice);
    await page.route('**/api/history/stats?type=ranked',r=>r.fulfill({status:503,json:{error:'统计暂时不可用'}}),{times:1});
    await page.locator('#historyFilters [data-type=ranked]').click();
    await page.locator('#statsRetry').waitFor();
    assert.equal(await page.locator('#statsData').isVisible(),false);
    await page.locator('#statsRetry').click();
    await totals('排位',ranked.totals);
    await page.locator('#statsDetails summary').click();
    assert.deepEqual(await page.locator('#statsMonths tr').first().locator('th,td').allTextContents(),['2020-10','30','10','10','10']);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
