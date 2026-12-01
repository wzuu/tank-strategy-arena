import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {captureClipboard,copyAiPrompt} from './ai-prompt-browser.mjs';
import {openManualTools} from './next-practice-browser.mjs';
import {testReplayDisplay} from './replay-display-browser.mjs';
import {checkExportFailures,checkVersionExport} from './strategy-export-browser.mjs';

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
    await page.addInitScript(captureClipboard);
    await page.goto(origin+'/workbench');
    await page.locator('#guideGuest').waitFor();
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-desktop.png')});
    assert.ok((await page.request.get(origin+'/training-api')).ok());
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

    const manual=JSON.stringify(EXAMPLE,null,2);
    await openManualTools(page);
    await page.locator('#guideImport').click();
    await page.locator('#strategy').fill(manual);
    await page.locator('#submitStrategy').click();
    await page.locator('#close-account').click();
    await page.locator('#workbench[open]').waitFor();
    assert.equal(await page.locator('#strategy').inputValue(),manual);
    const manualResponse=responseAt('/api/strategies');
    await page.locator('#submitStrategy').click();
    await page.getByRole('button',{name:'测试账号 C',exact:true}).click();
    const baseline=await (await manualResponse).json();
    await page.locator('#guideReady').waitFor();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('arena-pending-strategy-submit')),null);

    const key=await copyAiPrompt(page,origin);
    const trained={...EXAMPLE,rules:[]},source=JSON.stringify(trained);
    const uploaded=await fetch(origin+'/api/v1/strategies',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({source,requestId:randomUUID()})});
    assert.ok(uploaded.ok);
    const {tank,version}=await uploaded.json(),name=tank.name;
    assert.equal(tank.id,baseline.tank.id);
    await page.waitForFunction(digest=>document.getElementById('guideSelection').textContent.includes(digest),version.digest.slice(0,8));
    await page.locator('#currentVersionDetail summary').click();
    assert.deepEqual(JSON.parse(await page.locator('#currentVersionBody pre').textContent()),trained);
    const old=page.locator('#versionList details').filter({hasText:baseline.version.digest.slice(0,8)}).first();
    await old.locator('summary').click();
    await old.locator('pre').waitFor();
    assert.ok((await old.textContent()).includes(baseline.version.id));
    const snapshot=async()=>JSON.stringify(await (await page.request.get(origin+'/api/loadout')).json());
    const beforeExport=await snapshot();
    await page.setViewportSize({width:1280,height:800});
    await checkVersionExport(page,page.locator('#currentVersionActions'),version,trained);
    await page.setViewportSize({width:390,height:663});
    await checkVersionExport(page,old.locator('[role=group]'),baseline.version,EXAMPLE);
    await checkExportFailures(page);
    assert.equal(await snapshot(),beforeExport);
    await page.route('**/api/practice/batches',r=>r.fulfill({status:503,json:{error:'测试练习重试。'}}),{times:1});
    await page.locator('#guideBatch').click();
    await page.locator('#guideFeedback').getByText(/测试练习重试/).waitFor();
    await page.locator('#guideBatch').click();
    await page.locator('#batchResults').waitFor();
    assert.equal(batches.length,2);
    assert.deepEqual(batches[0],batches[1]);
    assert.deepEqual(Object.keys(batches[1]),['requestId']);
    assert.equal(await page.locator('#batchRounds button').count(),10);
    const counts=(await page.locator('#batchScore').textContent()).match(/(\d+) 胜 \/ (\d+) 平 \/ (\d+) 负/);
    assert.equal(counts.slice(1).reduce((sum,value)=>sum+Number(value),0),10);
    await page.locator('#batchRounds button').nth(4).click();
    await seekEnd();
    await page.locator('#nextBatchRound').click();
    assert.equal(await page.locator('#round').inputValue(),'5');
    assert.equal(batches.length,2);
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-practice-mobile.png')});

    const {draft}=await page.evaluate(async source=>{
      const response=await fetch('/api/strategy-drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source})});
      if (!response.ok) throw new Error('Could not create the existing draft fixture: '+response.status);
      return response.json();
    },manual);
    await page.reload();
    await openManualTools(page);
    await page.locator('#draftChoice').selectOption(draft.id);
    const promoted=responseAt('/api/strategy-drafts/'+draft.id+'/submit');
    await page.locator('#submitDraft').click();
    const newer=(await (await promoted).json()).version;
    assert.notEqual(newer.id,version.id);
    await page.locator('#guideFeedback').getByText(/出战策略已更新/).waitFor();
    const archived=await page.evaluate(async ({source,name})=>{
      async function post(path,data) {
        const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
        if (!response.ok) throw new Error('Could not prepare other tank: '+response.status);
        return response.json();
      }
      const {tank}=await post('/api/tanks',{name});
      const {version}=await post('/api/tanks/'+tank.id+'/strategies',{source});
      return {tank,version};
    },{source:manual,name:'旧坦克 '+randomUUID().slice(0,8)});
    await page.locator('#otherGarage > summary').click();
    await page.locator('#otherTank').selectOption(archived.tank.id);
    await page.locator('#otherVersions summary').first().click();
    await page.locator('#otherVersions pre').first().waitFor();
    assert.ok((await page.locator('#otherVersions').textContent()).includes(archived.version.id));
    await checkVersionExport(page,page.locator('#otherVersions [role=group]').first(),archived.version,EXAMPLE);
    assert.ok((await page.locator('#guideSelection').textContent()).includes(newer.digest.slice(0,8)));
    await page.locator('nav a[href="/history"]').click();
    await page.locator('#historyFilters [data-type=practice]').click();
    const row=page.locator('#history article').filter({hasText:name}).filter({hasText:'练习完成'}).first();
    assert.match(await row.textContent(),/不计排位/);
    await row.getByRole('button',{name:'回放'}).click();
    assert.equal(new URL(page.url()).pathname,'/history');
    await page.locator('#lockedStrategy').waitFor();
    assert.equal(await page.locator('#lockedId').textContent(),version.id);
    await page.waitForFunction(()=>document.querySelectorAll('#round option').length===10);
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
    await page.locator('nav a[href="/workbench"]').click();
    await page.locator('#guideRank').click();
    const submitted=responseAt('/api/challenges');
    await page.locator('#queue').click();
    const result=await submitted;
    const {rankingMode}=await (await page.request.get(origin+'/api/rules')).json();
    if (result.status()===409 && rankingMode==='points') {
      assert.match((await result.json()).error,/暂无可挑战的更高积分对手/);
    } else {
      assert.equal(result.status(),202);
      const {match}=await result.json();
      await page.waitForFunction(async id=>{
        const response=await fetch('/api/challenges/'+id);
        return response.ok && (await response.json()).match?.status==='completed';
      },match.id,{polling:250});
    }
    await page.locator('nav a[href="/history"]').click();
    await page.locator('#historyFilters [data-type=ranked]').click();
    await page.locator('#history article').filter({hasText:name}).getByText(rankingMode==='points'?/我方积分.*排名/:/Elo.*胜场榜/).first().waitFor();
    await testReplayDisplay(page);
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
