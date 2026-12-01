import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testArenaNavigation(browser,origin) {
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  const page=await context.newPage();
  const posts=[],errors=[];
  page.on('request',request=>{
    if (request.method()==='POST' && new URL(request.url()).pathname==='/api/challenges') posts.push(request.postDataJSON());
  });
  page.on('pageerror',error=>errors.push(error.message));
  const nav=path=>page.locator('#siteNav a[href="'+path+'"]').click();
  const responseAt=path=>page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
  async function holdResponse(path) {
    let release;
    const ready=new Promise(resolve=>{release=resolve;});
    await page.route('**'+path,async route=>{await ready;await route.continue();},{times:1});
    return release;
  }
  const seekTo=frame=>page.locator('#seek').evaluate((input,value)=>{
    input.value=String(value==='nearEnd'?Number(input.max)-1:value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return Number(input.value);
  },frame);
  async function assertFirstScreen() {
    for (const id of ['battle','queue']) {
      const box=await page.locator('#'+id).boundingBox();
      assert.ok(box && box.width>40 && box.y>=0 && box.y+box.height<=page.viewportSize().height,id+' should fit on first screen');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
  }
  async function finishRound(index) {
    await page.waitForFunction(i=>Number(document.getElementById('round').value)===i,index);
    await seekTo('nearEnd');
    await page.locator('#play').click();
  }
  async function waitForSettlement(id) {
    await page.waitForFunction(async matchId=>{
      const response=await fetch('/api/challenges/'+matchId);
      return response.ok && (await response.json()).match.status==='completed';
    },id,{polling:500,timeout:60000});
  }
  try {
    const loadIdentity=await holdResponse('/api/me');
    await page.goto(origin);
    assert.ok(await page.locator('#queue').isDisabled());
    loadIdentity();
    await assertFirstScreen();
    await page.setViewportSize({width:390,height:844});
    await assertFirstScreen();
    await page.locator('#queue').click();
    const loadTanks=await holdResponse('/api/tanks');
    await page.getByRole('button',{name:'测试账号 C',exact:true}).click();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('C'));
    assert.ok(await page.locator('#queue').isDisabled());
    assert.equal(await page.locator('#prepareStrategy').isVisible(),false);
    loadTanks();
    await page.locator('#prepareStrategy').waitFor();
    assert.deepEqual(posts,[]);
    await page.locator('#prepareStrategy').click();
    assert.equal(new URL(page.url()).pathname,'/workbench');
    await page.locator('#manualTools summary').click();
    await page.locator('#guideImport').click();
    await page.locator('#strategy').fill(JSON.stringify(EXAMPLE));
    await page.locator('#saveDraft').click();
    await page.locator('#draftTankName').fill('首页验收 '+randomUUID().slice(0,8));
    const binding=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/bind') && r.request().method()==='POST');
    await page.locator('#bindDraft [type=submit]').click();
    const {tank,version}=await (await binding).json();
    await page.locator('#guideRank').click();
    assert.equal(new URL(page.url()).pathname,'/');
    assert.equal(await page.locator('#arenaTank').textContent(),tank.name);
    assert.match(await page.locator('#arenaVersion').textContent(),new RegExp(version.digest.slice(0,8)));
    assert.deepEqual(posts,[]);
    await assertFirstScreen();
    const created=responseAt('/api/challenges');
    await page.locator('#queue').click();
    const first=(await (await created).json()).match;
    assert.deepEqual(posts,[{tank:tank.id,version:version.id}]);
    await nav('/leaderboard');
    await waitForSettlement(first.id);
    await nav('/');
    await page.locator('#arenaPlayer #replayControls').waitFor({timeout:30000});
    assert.equal(await page.locator('#round option').count(),3);
    assert.equal(await page.locator('#round').inputValue(),'0');
    await finishRound(0);
    await page.waitForFunction(()=>document.getElementById('round').value==='1');
    const middle=await seekTo(2);
    await nav('/history');
    const row=page.locator('#history tr').filter({hasText:tank.name}).first();
    await row.getByRole('button',{name:'回放'}).click();
    await page.locator('#historyPlayer #replayControls').waitFor();
    await page.locator('#round').selectOption('2');
    await nav('/');
    assert.equal(await page.locator('#round').inputValue(),'1');
    assert.equal(Number(await page.locator('#seek').inputValue()),middle);
    await page.reload();
    await page.locator('#arenaPlayer #replayControls').waitFor();
    assert.equal(await page.locator('#round').inputValue(),'1');
    assert.equal(Number(await page.locator('#seek').inputValue()),middle);
    await finishRound(1);
    await finishRound(2);
    await page.locator('#rankResult').waitFor();
    assert.match(await page.locator('#rankScore').textContent(),/[胜负平].*\d.*:\s*\d/);
    assert.match(await page.locator('#rankChange').textContent(),/Elo.*胜场榜/);
    await nav('/workbench');
    await page.goBack();
    await page.locator('#rankResult').waitFor();
    assert.equal(await page.locator('#round').inputValue(),'2');
    await page.locator('#rankReplay').click();
    assert.equal(await page.locator('#round').inputValue(),'0');
    assert.deepEqual(posts,[{tank:tank.id,version:version.id}]);
    await page.locator('#round').selectOption('2');
    await seekTo('nearEnd');
    await page.locator('#play').click();
    const again=responseAt('/api/challenges');
    await page.locator('#rankAgain').click();
    const next=(await (await again).json()).match;
    assert.notEqual(next.id,first.id);
    await waitForSettlement(next.id);
    const other=await context.newPage();
    await other.goto(origin+'/history');
    await other.locator('#historyMember').waitFor();
    await other.locator('#sessionLink').click();
    await other.locator('#logout').click();
    await page.waitForFunction(()=>document.getElementById('arenaTank')?.textContent==='尚未登录');
    assert.equal(await page.locator('#rankResult').isVisible(),false);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    await page.goto(origin+'/training-api');
    await other.locator('#historyLogin').click();
    await other.getByRole('button',{name:'测试账号 B',exact:true}).click();
    await other.locator('#historyMember').waitFor();
    await page.goBack();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('B'));
    assert.notEqual(await page.locator('#arenaTank').textContent(),tank.name);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    assert.equal(posts.length,2);
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
