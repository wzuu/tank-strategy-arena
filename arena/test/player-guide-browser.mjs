import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testPlayerGuide(browser,origin) {
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  const page=await context.newPage();
  const errors=[],batches=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{
    if (new URL(r.url()).pathname==='/api/practice/batches') batches.push(r.postDataJSON());
  });
  const seekEnd=()=>page.locator('#seek').evaluate(input=>{
    input.value=input.max;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const responseAt=(path,method='POST')=>page.waitForResponse(r=>
    new URL(r.url()).pathname===path && r.request().method()===method);
  try {
    await page.goto(origin);
    await page.locator('#guideGuest').waitFor();
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-desktop.png')});
    // Capture only the public prompt and documentation link in this disposable page.
    await page.evaluate(()=>{
      window.guideCopy='';
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.guideCopy=text;}}});
    });
    await page.getByRole('button',{name:'复制策略创建提示词'}).click();
    await page.waitForFunction(()=>window.guideCopy.includes('JSON Schema'));
    await page.getByRole('button',{name:'复制 AI 接口说明地址'}).click();
    assert.equal(await page.evaluate(()=>window.guideCopy),origin+'/training-api');
    assert.ok((await page.request.get(origin+'/training-api')).ok());
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

    const manual=JSON.stringify(EXAMPLE,null,2);
    await page.locator('#guideImport').click();
    await page.locator('#strategy').fill(manual);
    await page.locator('#saveDraft').click();
    await page.locator('#close-account').click();
    await page.locator('#workbench[open]').waitFor();
    assert.equal(await page.locator('#strategy').inputValue(),manual);
    const manualResponse=responseAt('/api/strategy-drafts');
    await page.locator('#saveDraft').click();
    await page.getByRole('button',{name:'测试账号 C',exact:true}).click();
    const manualId=(await (await manualResponse).json()).draft.id;
    await page.waitForFunction(id=>document.getElementById('draftChoice').value===id,manualId);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('arena-pending-strategy-draft')),null);

    await page.locator('#guideAuthorize').click();
    await page.locator('#uploadAccess [data-key=issue]:enabled').click();
    await page.locator('#uploadToken').waitFor();
    const key=await page.locator('#uploadToken').inputValue();
    const trained={...EXAMPLE,rules:[]},source=JSON.stringify(trained);
    const uploaded=await fetch(origin+'/api/v1/strategy-drafts',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({source})});
    assert.equal(uploaded.status,201);
    const {draft}=await uploaded.json();
    await page.locator('#uploadAccess [data-key=revoke]').click();
    await page.locator('#uploadAccess').getByText('密钥已撤销。',{exact:true}).waitFor();
    await page.locator('#close-account').click();
    await page.locator('#refreshDrafts').click();
    await page.locator('#draftChoice').selectOption(draft.id);
    await page.locator('#inspectDraft').click();
    await page.locator('#workbench[open]').waitFor();
    assert.deepEqual(JSON.parse(await page.locator('#strategy').inputValue()),trained);
    await page.locator('#close-workbench').click();

    const name='引导坦克 '+randomUUID().slice(0,8);
    await page.locator('#draftTankName').fill(name);
    const bound=responseAt('/api/strategy-drafts/'+draft.id+'/bind');
    await page.locator('#bindDraft [type=submit]').click();
    const {tank,version}=await (await bound).json();
    await page.waitForFunction(id=>document.getElementById('versions').value===id,version.id);
    await page.route('**/api/practice/batches',r=>r.fulfill({status:503,json:{error:'测试练习重试。'}}),{times:1});
    await page.locator('#guideBatch').click();
    await page.locator('#guideFeedback').getByText(/测试练习重试/).waitFor();
    await page.locator('#guideBatch').click();
    await page.locator('#batchResults').waitFor();
    assert.equal(batches.length,2);
    assert.deepEqual(batches[0],batches[1]);
    assert.equal(batches[1].tank,tank.id);
    assert.equal(batches[1].version,version.id);
    assert.equal(await page.locator('#batchRounds button').count(),10);
    const counts=(await page.locator('#batchScore').textContent()).match(/(\d+) 胜 \/ (\d+) 平 \/ (\d+) 负/);
    assert.equal(counts.slice(1).reduce((sum,value)=>sum+Number(value),0),10);
    await page.locator('#batchRounds button').nth(4).click();
    await seekEnd();
    await page.locator('#nextBatchRound').click();
    assert.equal(await page.locator('#round').inputValue(),'5');
    assert.equal(batches.length,2);
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-practice-mobile.png')});

    await page.locator('#draftChoice').selectOption(manualId);
    await page.locator('#draftTarget').selectOption(tank.id);
    const rebound=responseAt('/api/strategy-drafts/'+manualId+'/bind');
    await page.locator('#bindDraft [type=submit]').click();
    const newer=(await (await rebound).json()).version;
    assert.notEqual(newer.id,version.id);
    await page.waitForFunction(id=>document.getElementById('versions').value===id,newer.id);
    await page.locator('#guideHistory').click();
    const row=page.locator('#history tr').filter({hasText:name}).filter({hasText:'练习完成'}).first();
    assert.match(await row.textContent(),/不计排位/);
    await row.getByRole('button',{name:'回放'}).click();
    await page.locator('#historyPanel').waitFor({state:'hidden'});
    await page.locator('#round').selectOption('9');
    await seekEnd();
    const repeated=responseAt('/api/practice/batches');
    await page.locator('#repeatBatch').click();
    assert.ok((await repeated).ok());
    await page.waitForFunction(()=>document.getElementById('round').value==='0');
    assert.equal(batches.length,3);
    assert.equal(batches[2].tank,tank.id);
    assert.equal(batches[2].version,version.id);
    assert.notEqual(batches[2].requestId,batches[1].requestId);
    await page.locator('#guideRank').click();
    await page.locator('#account[open] #queue').click();
    await page.locator('#queueStatus').getByText(/Elo.*胜场榜/).waitFor();
    await page.locator('#close-account').click();
    await page.locator('#guideHistory').click();
    await page.locator('#history tr').filter({hasText:name}).getByText(/Elo.*胜场榜/).first().waitFor();
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
