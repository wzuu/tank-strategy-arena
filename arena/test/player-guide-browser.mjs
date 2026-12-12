import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {captureClipboard,copyAiPrompt,createTestKey} from './ai-prompt-browser.mjs';
import {testReplayDisplay} from './replay-display-browser.mjs';
import {navigateTo,settledMatch,signIn} from './arena-navigation-browser.mjs';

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
    await page.locator('#loginPage').waitFor();
    assert.equal(await page.locator('#appShell').isVisible(),false);
    await signIn(page,'c');
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-desktop.png')});
    assert.ok((await page.request.get(origin+'/training-api')).ok());
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

    const manual=JSON.stringify(EXAMPLE,null,2);
    await page.locator('#filesTab').waitFor();
    assert.deepEqual(await page.getByRole('tab').allTextContents(),['策略管理','AI 接入']);
    await copyAiPrompt(page,origin);
    const key=await createTestKey(page,'验收客户端');
    const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'};
    const post=async(path,data)=>{const r=await fetch(origin+'/api/v1/account/collection/'+path,{method:'POST',headers,body:JSON.stringify(data)});assert.ok(r.ok);return r.json();};
    const file=await post('files',{modelVersion:'Test v1',source:manual,name:'守点',style:'防守型'});
    const name='练习车 '+randomUUID().slice(0,5);
    const tank=await post('tanks',{name,fileId:file.id,ranked:true});
    const version={id:tank.versionId};
    const batchId=await page.evaluate(async()=>{
      const response=await fetch('/api/practice/batches',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({requestId:crypto.randomUUID()})});
      if (!response.ok) throw new Error('Could not prepare a saved practice: '+response.status);
      return (await response.json()).id;
    });
    await navigateTo(page,'/history');
    await page.locator('#historyFilters [data-type=practice]').click();
    const historyReplay=responseAt('/api/matches/'+batchId+'/replay','GET');
    await chooseRecord(page,page.locator('#history .record-choice').filter({hasText:'练习'}).first());
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    await historyReplay;
    await page.locator('#batchResults').waitFor();
    assert.equal(batches.length,1);
    assert.deepEqual(Object.keys(batches[0]),['requestId']);
    assert.equal(await page.locator('#round option').count(),10);
    const scoreText=await page.locator('#batchScore').textContent();
    assert.match(scoreText,/\d+ 独得第一 \/ \d+ 并列第一 \/ 比赛分 \d+/);
    await page.locator('#round').selectOption('4');
    await seekEnd();
    await page.locator('#round').selectOption('5');
    assert.equal(await page.locator('#round').inputValue(),'5');
    assert.equal(batches.length,1);
    await page.screenshot({path:join(tmpdir(),'tank-arena-guide-practice-mobile.png')});
    await navigateTo(page,'/workbench');

    await page.locator('#filesTab').click();
    await page.getByRole('button',{name:'【防守型】守点',exact:true}).click();
    const editor=page.locator('#appShell .collection-editor:visible');
    await editor.getByLabel('策略内容').fill(JSON.stringify({...EXAMPLE,rules:[]}));
    await editor.getByRole('button',{name:'保存'}).click();await page.locator('#fileLibrary .collection-feedback').getByText('已保存。').waitFor();
    const newer=(await (await page.request.get(origin+'/api/loadout')).json()).version;
    assert.notEqual(newer.id,version.id);
    await navigateTo(page,'/history');
    await page.locator('#historyFilters [data-type=practice]').click();
    const row=page.locator('#history .record-choice').filter({hasText:name}).filter({hasText:'练习'}).first();
    await chooseRecord(page,row);
    assert.match(await page.locator('#recordReport').textContent(),/不计排位/);
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    assert.equal(new URL(page.url()).pathname,'/history');
    assert.equal(await page.locator('#lockedStrategy').count(),0);
    await page.waitForFunction(()=>document.querySelectorAll('#round option').length===10);
    await page.locator('#round').selectOption('9');
    await seekEnd();
    await page.route('**/api/practice/batches',r=>r.fulfill({status:503,json:{error:'测试练习重试。'}}),{times:1});
    await page.locator('#repeatBatch').click();
    await page.locator('#battleStatus').getByText(/测试练习重试/).waitFor();
    const repeated=responseAt('/api/practice/batches');
    await page.locator('#runSimulation').click();
    assert.ok((await repeated).ok());
    await page.locator('#battleLedger').waitFor();
    assert.equal(batches.length,3);
    assert.equal(batches[2].tank,tank.id);
    assert.equal(batches[2].version,version.id);
    assert.deepEqual(batches[2],batches[1]);
    assert.notEqual(batches[2].requestId,batches[0].requestId);
    await navigateTo(page,'/workbench');
    await navigateTo(page,'/');
    const submitted=responseAt('/api/challenges');
    await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
    const result=await submitted;
    assert.equal(result.status(),202);
    const {match}=await result.json();
    const settled=await settledMatch(page,origin,match.id);
    assert.equal(settled.participants.length,3);
    assert.equal(settled.ranked_role,'active');
    assert.ok([20,30,40,50,60].includes(settled.ranked_coins));
    const own=settled.participants.find(p=>p.slot===settled.slot);
    assert.ok(Number.isInteger(own.pointsBefore) && Number.isInteger(own.pointsAfter));
    await navigateTo(page,'/history');
    await page.locator('#historyFilters [data-type=ranked]').click();
    await chooseRecord(page,page.locator('#history .record-choice').filter({hasText:name}).first());
    await page.locator('#recordReport tr').filter({hasText:name}).getByText(new RegExp('第 '+own.place+' 名')).first().waitFor();
    await page.locator('#recordReport').getByText('本场获得 '+settled.ranked_coins+' 金币、'+settled.xp+' 经验',{exact:true}).waitFor();
    await testReplayDisplay(page);
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
